const { wiql, getWorkItems, getSprintMap, extractTeam, extractSquad, extractSprint } = require('../azureApi');

// Throughput: cards movidos para "Pronto para produção" ou "Concluído"
// Filtros: sprints (array), team (string|null), dateFrom, dateTo
async function getThroughput({ sprints, team, dateFrom, dateTo }) {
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
  } else if (!sprints || !sprints.length) {
    // Default: últimos 90 dias quando sem filtro de sprint/período
    const d90 = new Date();
    d90.setDate(d90.getDate() - 90);
    dateClause = `AND [Microsoft.VSTS.Common.ResolvedDate] >= '${d90.toISOString().split('T')[0]}'`;
  }

  // Query para "Pronto para produção"
  const queryPronto = `
    SELECT [System.Id]
    FROM workitems
    WHERE [System.WorkItemType] IN ('Issue', 'Bug', 'Ticket')
    AND [System.State] IN ('Pronto para produção', 'Concluído')
    AND [System.TeamProject] = '${project}'
    ${sprintClause}
    ${teamClause}
    ${dateClause}
    ORDER BY [System.AreaPath]
  `;

  const ids = await wiql(queryPronto);
  if (!ids.length) return { total: 0, porTipo: {}, porDev: [], porSprint: [] };

  const fields = [
    'System.Id',
    'System.Title',
    'System.WorkItemType',
    'System.State',
    'System.AssignedTo',
    'System.AreaPath',
    'System.IterationPath'
  ];

  const items = await getWorkItems(ids, fields);

  // Agrupa por tipo
  const porTipo = { Issue: { pronto: 0, concluido: 0 }, Bug: { pronto: 0, concluido: 0 }, Ticket: { pronto: 0, concluido: 0 } };
  // Agrupa por dev
  const devMap = {};
  // Agrupa por sprint
  const sprintMap = {};

  for (const item of items) {
    const f = item.fields;
    const tipo = f['System.WorkItemType'];
    const state = f['System.State'];
    const assignedTo = f['System.AssignedTo']?.displayName || 'Não atribuído';
    const sprint = extractSprint(f['System.IterationPath'] || '');
    const isConcluido = state === 'Concluído';
    const isPronto = state === 'Pronto para produção';

    // Por tipo
    if (porTipo[tipo]) {
      if (isConcluido) porTipo[tipo].concluido++;
      if (isPronto) porTipo[tipo].pronto++;
    }

    // Por dev
    if (!devMap[assignedTo]) devMap[assignedTo] = { dev: assignedTo, pronto: 0, concluido: 0, team: extractTeam(f['System.AreaPath'] || ''), squad: extractSquad(f['System.AreaPath'] || '') };
    if (isConcluido) devMap[assignedTo].concluido++;
    if (isPronto) devMap[assignedTo].pronto++;

    // Por sprint
    if (!sprintMap[sprint]) sprintMap[sprint] = { sprint, pronto: 0, concluido: 0 };
    if (isConcluido) sprintMap[sprint].concluido++;
    if (isPronto) sprintMap[sprint].pronto++;
  }

  const total = items.length;
  const porDev = Object.values(devMap).sort((a, b) => (b.pronto + b.concluido) - (a.pronto + a.concluido));
  const porSprintArr = Object.values(sprintMap).sort((a, b) => a.sprint.localeCompare(b.sprint));

  return { total, porTipo, porDev, porSprint: porSprintArr };
}

module.exports = { getThroughput };
