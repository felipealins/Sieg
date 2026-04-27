const { wiql, getWorkItems, getSprintMap, extractTeam, extractSquad } = require('../azureApi');

// ATENÇÃO: confirmar o nome interno do campo via /api/fields antes de usar
// Provável: "Custom.EstimateEffort" — ajustar se diferente
const EFFORT_FIELD = process.env.EFFORT_FIELD || 'Custom.EstimateEffort';
const META = parseInt(process.env.META_ESFORCO_DEV || '80');

async function getEsforco({ sprints, team, dateFrom, dateTo }) {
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
    dateClause = `AND [System.ChangedDate] >= '${dateFrom}' AND [System.ChangedDate] <= '${dateTo}'`;
  } else if (!sprints || !sprints.length) {
    // Default: últimos 90 dias quando sem filtro de sprint/período
    const d90 = new Date();
    d90.setDate(d90.getDate() - 90);
    dateClause = `AND [System.ChangedDate] >= '${d90.toISOString().split('T')[0]}'`;
  }

  const query = `
    SELECT [System.Id]
    FROM workitems
    WHERE [System.WorkItemType] IN ('Issue', 'Bug', 'Ticket')
    AND [System.State] NOT IN ('Removed')
    AND [System.TeamProject] = '${project}'
    ${sprintClause}
    ${teamClause}
    ${dateClause}
    ORDER BY [System.AssignedTo]
  `;

  const ids = await wiql(query);
  if (!ids.length) return { devs: [], totalTime: 0, meta: META };

  const fields = [
    'System.Id',
    'System.WorkItemType',
    'System.State',
    'System.AssignedTo',
    'System.AreaPath',
    'System.IterationPath',
    EFFORT_FIELD
  ];

  const items = await getWorkItems(ids, fields);

  const devMap = {};

  for (const item of items) {
    const f = item.fields;
    const dev = f['System.AssignedTo']?.displayName || 'Não atribuído';
    const tipo = f['System.WorkItemType'];
    const effort = parseFloat(f[EFFORT_FIELD] || 0);

    if (!devMap[dev]) {
      devMap[dev] = {
        dev,
        team: extractTeam(f['System.AreaPath'] || ''),
        squad: extractSquad(f['System.AreaPath'] || ''),
        Issue: 0,
        Bug: 0,
        Ticket: 0,
        total: 0
      };
    }

    devMap[dev][tipo] = (devMap[dev][tipo] || 0) + effort;
    devMap[dev].total += effort;
  }

  const devs = Object.values(devMap)
    .map(d => ({
      ...d,
      Issue: Math.round(d.Issue),
      Bug: Math.round(d.Bug),
      Ticket: Math.round(d.Ticket),
      total: Math.round(d.total),
      vsMeta: Math.round(((d.total - META) / META) * 100)
    }))
    .sort((a, b) => b.total - a.total);

  const totalTime = devs.reduce((s, d) => s + d.total, 0);

  // Insight automático
  const insights = [];
  for (const d of devs) {
    if (d.vsMeta < -15) {
      insights.push(`${d.dev} está ${Math.abs(d.vsMeta)}% abaixo da meta.${d.Bug > d.total * 0.5 ? ` ${Math.round((d.Bug / d.total) * 100)}% do esforço concentrado em Bugs — possível tech debt.` : ''}`);
    }
    if (d.Bug > d.total * 0.5) {
      if (d.vsMeta >= -15) insights.push(`${d.dev}: ${Math.round((d.Bug / d.total) * 100)}% do esforço em Bugs — possível indicador de tech debt ou escopo desproporcional.`);
    }
  }

  return { devs, totalTime, meta: META, insights };
}

module.exports = { getEsforco };
