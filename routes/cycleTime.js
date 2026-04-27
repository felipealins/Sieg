const { wiql, getWorkItems, getWorkItemUpdates, getSprintMap, extractTeam, extractSquad } = require('../azureApi');

// Calcula cycle time via transições de estado (/updates)
// Início: "Para fazer" | Fim: "Pronto para produção"
async function calcCycleTime(itemId) {
  try {
    const updates = await getWorkItemUpdates(itemId);
    let startDate = null;
    let endDate = null;

    for (const update of updates) {
      const stateChange = update.fields?.['System.State'];
      if (!stateChange) continue;

      const newVal = stateChange.newValue;
      const changedDate = update.revisedDate || update.fields?.['System.ChangedDate']?.newValue;

      if (newVal === 'Para fazer' && !startDate) {
        startDate = new Date(changedDate);
      }
      if (newVal === 'Pronto para produção') {
        endDate = new Date(changedDate);
      }
    }

    if (!startDate || !endDate) return null;
    const days = (endDate - startDate) / (1000 * 60 * 60 * 24);
    return Math.round(days * 10) / 10;
  } catch {
    return null;
  }
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

function median(arr) {
  return percentile(arr, 50);
}

function mean(arr) {
  if (!arr.length) return 0;
  return Math.round((arr.reduce((s, v) => s + v, 0) / arr.length) * 10) / 10;
}

async function getCycleTime({ sprints, team, dateFrom, dateTo }) {
  const project = process.env.AZURE_PROJECT;

  let sprintClause = '';
  if (sprints && sprints.length) {
    const sprintMap = await getSprintMap();
    const paths = sprints.filter(s => sprintMap[s]).map(s => `[System.IterationPath] = '${sprintMap[s]}'`);
    if (paths.length) sprintClause = `AND (${paths.join(' OR ')})`;
  }

  let teamClause = '';
  if (team && team !== 'all') {
    teamClause = `AND [System.AreaPath] UNDER 'Sieg\\Desenvolvimento\\${team}'`;
  }

  let dateClause = '';
  if (dateFrom && dateTo) {
    dateClause = `AND [Microsoft.VSTS.Common.ResolvedDate] >= '${dateFrom}' AND [Microsoft.VSTS.Common.ResolvedDate] <= '${dateTo}'`;
  } else {
    // Default: últimos 90 dias
    const d90 = new Date();
    d90.setDate(d90.getDate() - 90);
    dateClause = `AND [Microsoft.VSTS.Common.ResolvedDate] >= '${d90.toISOString().split('T')[0]}'`;
  }

  const query = `
    SELECT [System.Id]
    FROM workitems
    WHERE [System.WorkItemType] IN ('Issue', 'Bug', 'Ticket')
    AND [System.State] IN ('Pronto para produção', 'Concluído')
    AND [System.TeamProject] = '${project}'
    ${sprintClause}
    ${teamClause}
    ${dateClause}
    ORDER BY [System.Id]
  `;

  let ids = await wiql(query);
  if (!ids.length) return { Issue: null, Bug: null, Ticket: null, scatter: [] };

  // Cap para evitar timeout: máximo 150 itens (cada um faz uma chamada extra à API)
  if (ids.length > 150) ids = ids.slice(0, 150);

  const fields = [
    'System.Id',
    'System.WorkItemType',
    'System.AssignedTo',
    'System.AreaPath',
    'System.IterationPath',
    'Microsoft.VSTS.Common.ResolvedDate'
  ];

  const items = await getWorkItems(ids, fields);

  // Calcula cycle time para cada item em paralelo (batch de 10 para não sobrecarregar)
  const tipoMap = { Issue: [], Bug: [], Ticket: [] };
  const scatter = [];

  const PARALLEL = 10;
  for (let i = 0; i < items.length; i += PARALLEL) {
    const chunk = items.slice(i, i + PARALLEL);
    const ctValues = await Promise.all(chunk.map(item => calcCycleTime(item.fields['System.Id'])));

    chunk.forEach((item, idx) => {
      const ct = ctValues[idx];
      if (ct === null || ct < 0) return;

      const tipo = item.fields['System.WorkItemType'];
      const resolvedDate = item.fields['Microsoft.VSTS.Common.ResolvedDate'];

      if (tipoMap[tipo]) tipoMap[tipo].push(ct);

      scatter.push({
        id: item.fields['System.Id'],
        tipo,
        cycleTime: ct,
        date: resolvedDate ? resolvedDate.split('T')[0] : null,
        team: extractTeam(item.fields['System.AreaPath'] || ''),
        squad: extractSquad(item.fields['System.AreaPath'] || ''),
        dev: item.fields['System.AssignedTo']?.displayName || 'N/A'
      });
    });
  }

  // Agrega métricas por tipo
  const result = {};
  for (const [tipo, values] of Object.entries(tipoMap)) {
    if (!values.length) {
      result[tipo] = null;
      continue;
    }
    result[tipo] = {
      media: mean(values),
      mediana: median(values),
      p85: percentile(values, 85),
      p95: percentile(values, 95),
      count: values.length
    };
  }

  return { ...result, scatter };
}

module.exports = { getCycleTime };
