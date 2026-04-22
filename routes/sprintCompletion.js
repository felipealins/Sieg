const { wiql, getWorkItems, getWorkItemUpdates, getSprintMap, extractSprint } = require('../azureApi');

async function getSprintDates() {
  try {
    const pat = process.env.AZURE_PAT;
    const org = process.env.AZURE_ORG;
    const project = process.env.AZURE_PROJECT;
    const b64 = Buffer.from(`:${pat}`).toString('base64');
    const headers = { 'Authorization': `Basic ${b64}` };
    const res = await require('node-fetch')(`https://dev.azure.com/${org}/${project}/_apis/wit/classificationnodes/iterations?api-version=7.0&$depth=5`, { headers });
    if (!res.ok) return {};
    const data = await res.json();
    const map = {};
    function traverse(node, parentPath) {
      const path = parentPath ? `${parentPath}\\${node.name}` : node.name;
      const m = node.name.match(/(S\d+)$/);
      if (m) {
        map[m[1]] = {
          startDate: node.attributes?.startDate ? new Date(node.attributes.startDate) : null,
          endDate: node.attributes?.finishDate ? new Date(node.attributes.finishDate) : null,
          path
        };
      }
      (node.children || []).forEach(c => traverse(c, path));
    }
    traverse(data, '');
    return map;
  } catch {
    return {};
  }
}

// Verifica se card foi adicionado à sprint no D0 (planning) ou D+1 (mid-sprint)
async function getAddedDate(itemId, sprintPath) {
  try {
    const updates = await getWorkItemUpdates(itemId);
    for (const update of updates) {
      const iterChange = update.fields?.['System.IterationPath'];
      if (iterChange && iterChange.newValue === sprintPath) {
        return new Date(update.revisedDate || update.fields?.['System.ChangedDate']?.newValue);
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function getSprintCompletion({ sprints, team }) {
  const project = process.env.AZURE_PROJECT;
  if (!sprints || !sprints.length) return { sprints: [] };

  const sprintDates = await getSprintDates();

  let teamClause = '';
  if (team && team !== 'all') {
    teamClause = `AND [System.AreaPath] UNDER 'Sieg\\Desenvolvimento\\${team}'`;
  }

  const sprintMap = await getSprintMap();
  const resolvedPaths = sprints.filter(s => sprintMap[s]).map(s => sprintMap[s]);
  if (!resolvedPaths.length) return { sprints: [] };
  const sprintPaths = resolvedPaths.map(p => `[System.IterationPath] = '${p}'`).join(' OR ');

  const query = `
    SELECT [System.Id]
    FROM workitems
    WHERE [System.WorkItemType] IN ('Issue', 'Bug', 'Ticket')
    AND (${sprintPaths})
    AND [System.State] NOT IN ('Removed')
    AND [System.TeamProject] = '${project}'
    ${teamClause}
    ORDER BY [System.Id]
  `;

  const ids = await wiql(query);
  if (!ids.length) return { sprints: [] };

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

  // Agrupa por sprint
  const sprintTrackMap = {};
  for (const sprint of sprints) {
    sprintTrackMap[sprint] = {
      sprint,
      planejado: 0,
      concluido: 0,
      midSprint: 0,
      midSprintItems: [],
      startDate: sprintDates[sprint]?.startDate || null,
      sprintPath: sprintTrackMap[sprint] || null
    };
  }

  // Categoriza cada item
  const PARALLEL = 5;
  for (let i = 0; i < items.length; i += PARALLEL) {
    const chunk = items.slice(i, i + PARALLEL);

    await Promise.all(chunk.map(async (item) => {
      const f = item.fields;
      const sprint = extractSprint(f['System.IterationPath'] || '');
      const state = f['System.State'];

      if (!sprintTrackMap[sprint]) return;

      const sd = sprintTrackMap[sprint];
      const sprintStart = sd.startDate;
      const sprintPath = f['System.IterationPath'];

      // Verifica se foi adicionado na planning (D0) ou mid-sprint (D+1+)
      const addedDate = await getAddedDate(f['System.Id'], sprintPath);

      let isMidSprint = false;
      if (addedDate && sprintStart) {
        const diffDays = (addedDate - sprintStart) / (1000 * 60 * 60 * 24);
        isMidSprint = diffDays >= 1;
      }

      sd.planejado++;

      if (['Pronto para produção', 'Concluído'].includes(state)) {
        sd.concluido++;
      }

      if (isMidSprint) {
        sd.midSprint++;
        sd.midSprintItems.push({
          id: f['System.Id'],
          title: f['System.Title'],
          tipo: f['System.WorkItemType'],
          state,
          sprint,
          addedDate: addedDate?.toISOString().split('T')[0]
        });
      }
    }));
  }

  const result = Object.values(sprintTrackMap).map(sd => ({
    ...sd,
    pctConcluido: sd.planejado ? Math.round((sd.concluido / sd.planejado) * 100) : 0,
    pctMidSprint: sd.planejado ? Math.round((sd.midSprint / sd.planejado) * 100) : 0
  }));

  return { sprints: result };
}

module.exports = { getSprintCompletion };
