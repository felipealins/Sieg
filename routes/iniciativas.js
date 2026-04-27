const { wiql, getWorkItems, extractTeam } = require('../azureApi');

function sortByState(items) {
  return items.slice().sort((a, b) => {
    if (a.concluido !== b.concluido) return a.concluido ? 1 : -1;
    return a.state.localeCompare(b.state);
  });
}

async function getIniciativas({ team, type = 'all', quarter }) {
  const project = process.env.AZURE_PROJECT;
  const defaultDeliveryTag = process.env.QUARTER_TAG_DELIVERY || '26Q2-Delivery';
  const currentQuarter = quarter || defaultDeliveryTag.replace(/-(?:Delivery|Discovery)$/i, '');

  const qTagDelivery = `${currentQuarter}-Delivery`;
  const qTagDiscovery = `${currentQuarter}-Discovery`;

  let teamClause = '';
  if (team && team !== 'all') {
    teamClause = `AND [System.AreaPath] UNDER 'Sieg\\Desenvolvimento\\${team}'`;
  }

  let tagClause;
  if (type === 'delivery') {
    tagClause = `AND [System.Tags] CONTAINS '${qTagDelivery}'`;
  } else if (type === 'discovery') {
    tagClause = `AND [System.Tags] CONTAINS '${qTagDiscovery}'`;
  } else {
    tagClause = `AND ([System.Tags] CONTAINS '${qTagDelivery}' OR [System.Tags] CONTAINS '${qTagDiscovery}')`;
  }

  // 1. Épicos (AzDev: Epic) com tag do quarter
  const epicQuery = `
    SELECT [System.Id]
    FROM workitems
    WHERE [System.WorkItemType] = 'Epic'
    AND [System.TeamProject] = '${project}'
    ${tagClause}
    ${teamClause}
    ORDER BY [System.AreaPath]
  `;

  const epicIds = await wiql(epicQuery).catch(err => {
    console.error('[iniciativas] WIQL epics:', err.message);
    return [];
  });

  if (!epicIds.length) {
    return { iniciativas: [], byTeam: [], total: 0, concluido: 0, pct: 0, quarter: currentQuarter };
  }

  // 2. Detalhes dos Épicos incluindo campo Parent (= Iniciativa)
  const epicFields = [
    'System.Id', 'System.Title', 'System.State', 'System.Tags',
    'System.AreaPath', 'System.Parent'
  ];
  const epicItems = await getWorkItems(epicIds, epicFields);

  // 3. IDs únicos das Iniciativas (pais dos Épicos)
  const initiativeIds = [...new Set(
    epicItems.map(e => e.fields['System.Parent']).filter(id => id > 0)
  )];

  // 4. Detalhes das Iniciativas (AzDev: Initiative)
  const iniFields = [
    'System.Id', 'System.Title', 'System.State', 'System.AreaPath',
    'Microsoft.VSTS.Scheduling.StartDate',
    'Microsoft.VSTS.Scheduling.TargetDate'
  ];
  const iniItems = initiativeIds.length ? await getWorkItems(initiativeIds, iniFields) : [];

  const iniMap = {};
  for (const ini of iniItems) {
    const f = ini.fields;
    const sd = f['Microsoft.VSTS.Scheduling.StartDate'];
    const td = f['Microsoft.VSTS.Scheduling.TargetDate'];
    iniMap[f['System.Id']] = {
      id: f['System.Id'],
      title: f['System.Title'],
      state: f['System.State'],
      team: extractTeam(f['System.AreaPath'] || ''),
      startDate: sd ? sd.split('T')[0] : null,
      targetDate: td ? td.split('T')[0] : null,
      epicos: [],
      totalEpicos: 0,
      epicosConcluidos: 0
    };
  }

  // 5. Agrupar Épicos sob suas Iniciativas
  const orphanEpicos = []; // épicos sem Iniciativa pai
  for (const item of epicItems) {
    const f = item.fields;
    const tags = (f['System.Tags'] || '').toLowerCase();
    const parentId = f['System.Parent'];
    const isDelivery = tags.includes(qTagDelivery.toLowerCase());
    const state = f['System.State'];
    const isConcluido = state === 'Concluído';

    const epico = {
      id: f['System.Id'],
      title: f['System.Title'],
      state,
      concluido: isConcluido,
      tipo: isDelivery ? 'delivery' : 'discovery',
      team: extractTeam(f['System.AreaPath'] || '')
    };

    if (parentId && iniMap[parentId]) {
      iniMap[parentId].epicos.push(epico);
      iniMap[parentId].totalEpicos++;
      if (isConcluido) iniMap[parentId].epicosConcluidos++;
    } else {
      orphanEpicos.push(epico);
    }
  }

  // 6. Montar lista de Iniciativas ordenada (concluídas por último)
  const iniciativas = Object.values(iniMap)
    .map(ini => {
      const allConcluido = ini.totalEpicos > 0 && ini.epicosConcluidos === ini.totalEpicos;
      return {
        ...ini,
        epicos: sortByState(ini.epicos),
        pct: ini.totalEpicos ? Math.round((ini.epicosConcluidos / ini.totalEpicos) * 100) : null,
        allConcluido
      };
    })
    .sort((a, b) => {
      if (a.allConcluido !== b.allConcluido) return a.allConcluido ? 1 : -1;
      return a.team.localeCompare(b.team) || a.title.localeCompare(b.title);
    });

  // Adicionar órfãos como iniciativa virtual se existirem
  if (orphanEpicos.length) {
    iniciativas.push({
      id: null,
      title: 'Sem Iniciativa',
      state: '–',
      team: '–',
      epicos: sortByState(orphanEpicos),
      totalEpicos: orphanEpicos.length,
      epicosConcluidos: orphanEpicos.filter(e => e.concluido).length,
      pct: null,
      allConcluido: false
    });
  }

  // 7. Resumo por time (baseado nas Iniciativas)
  const teamMap = {};
  for (const ini of iniciativas) {
    if (!ini.id) continue; // pula órfãos no resumo por time
    const t = ini.team;
    if (!teamMap[t]) teamMap[t] = { team: t, total: 0, concluido: 0 };
    teamMap[t].total++;
    if (ini.allConcluido) teamMap[t].concluido++;
  }

  const byTeam = Object.values(teamMap)
    .map(t => ({ ...t, pct: t.total ? Math.round((t.concluido / t.total) * 100) : 0 }))
    .sort((a, b) => a.team.localeCompare(b.team));

  const totalConcluido = iniciativas.filter(i => i.allConcluido).length;
  const totalReal = iniciativas.filter(i => i.id).length;

  return {
    iniciativas,
    byTeam,
    total: totalReal,
    concluido: totalConcluido,
    pct: totalReal ? Math.round((totalConcluido / totalReal) * 100) : 0,
    quarter: currentQuarter
  };
}

module.exports = { getIniciativas };
