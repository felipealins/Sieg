const { wiql, getWorkItems, extractTeam, extractSquad } = require('../azureApi');

async function getAuditoria({ team }) {
  const project = process.env.AZURE_PROJECT;

  let teamClause = '';
  if (team && team !== 'all') {
    teamClause = `AND [System.AreaPath] UNDER 'Sieg\\Desenvolvimento\\${team}'`;
  }

  // 1. Cards sem hierarquia — Issues/Bugs sem Feature parent
  const queryOrfaos = `
    SELECT [System.Id]
    FROM workitems
    WHERE [System.WorkItemType] IN ('Issue', 'Bug', 'Ticket')
    AND [System.State] NOT IN ('Removed', 'Concluído')
    AND [System.TeamProject] = '${project}'
    AND [System.Parent] = 0
    ${teamClause}
    ORDER BY [System.WorkItemType]
  `;

  // 2. Cards ativos fora da sprint — em andamento sem sprint válida
  const estadosAtivos = ['Fazendo', 'Commit realizado', 'Testes', 'Validação', 'Requer design', 'Regra de negócio', 'Refinado', 'Para fazer'];
  const estadosStr = estadosAtivos.map(e => `'${e}'`).join(', ');

  const queryForaSprint = `
    SELECT [System.Id]
    FROM workitems
    WHERE [System.WorkItemType] IN ('Issue', 'Bug', 'Ticket')
    AND [System.State] IN (${estadosStr})
    AND [System.TeamProject] = '${project}'
    AND [System.IterationPath] = '${project}'
    ${teamClause}
    ORDER BY [System.State]
  `;

  const fields = [
    'System.Id',
    'System.Title',
    'System.WorkItemType',
    'System.State',
    'System.AssignedTo',
    'System.AreaPath',
    'System.IterationPath',
    'System.Parent',
    'System.Tags'
  ];

  // Executa queries em paralelo
  const [orfaosIds, foraSprintIds] = await Promise.all([
    wiql(queryOrfaos).catch(err => { console.error('[auditoria] semHierarquia WIQL:', err.message); return []; }),
    wiql(queryForaSprint).catch(err => { console.error('[auditoria] foraSprint WIQL:', err.message); return []; })
  ]);

  const [orfaosItems, foraSprintItems] = await Promise.all([
    orfaosIds.length ? getWorkItems(orfaosIds, fields) : Promise.resolve([]),
    foraSprintIds.length ? getWorkItems(foraSprintIds, fields) : Promise.resolve([])
  ]);

  // Monta lista de órfãos com nível faltante
  const semHierarquia = orfaosItems.map(item => {
    const f = item.fields;
    const tipo = f['System.WorkItemType'];
    // Issue/Bug sem Feature → "sem Feature"
    // Se tiver parent mas Feature sem épico, precisaria checar — por ora marcamos sem Feature
    return {
      id: f['System.Id'],
      title: f['System.Title'],
      tipo,
      state: f['System.State'],
      team: extractTeam(f['System.AreaPath'] || ''),
      squad: extractSquad(f['System.AreaPath'] || ''),
      nivelFaltante: 'sem Feature',
      tags: f['System.Tags'] || ''
    };
  });

  // Monta lista de cards fora da sprint
  const foraSprintList = foraSprintItems.map(item => {
    const f = item.fields;
    return {
      id: f['System.Id'],
      title: f['System.Title'],
      tipo: f['System.WorkItemType'],
      state: f['System.State'],
      team: extractTeam(f['System.AreaPath'] || ''),
      squad: extractSquad(f['System.AreaPath'] || ''),
      assignedTo: f['System.AssignedTo']?.displayName || 'Não atribuído'
    };
  });

  return {
    semHierarquia: {
      total: semHierarquia.length,
      items: semHierarquia
    },
    foraSprint: {
      total: foraSprintList.length,
      items: foraSprintList
    }
  };
}

module.exports = { getAuditoria };
