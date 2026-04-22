const { wiql, getWorkItems } = require('../azureApi');

async function getEpicos({ team }) {
  const project = process.env.AZURE_PROJECT;
  const tagDelivery = process.env.QUARTER_TAG_DELIVERY || '26Q2-Delivery';
  const tagDiscovery = process.env.QUARTER_TAG_DISCOVERY || '26Q2-Discovery';
  const tagOutOfScope = process.env.QUARTER_TAG_OUTOFSCOPE || 'OUTOFSCOPE';

  let teamClause = '';
  if (team && team !== 'all') {
    teamClause = `AND [System.AreaPath] UNDER 'Sieg\\Desenvolvimento\\${team}'`;
  }

  // Busca épicos com tags do quarter
  const queryEpicos = `
    SELECT [System.Id]
    FROM workitems
    WHERE [System.WorkItemType] = 'Epic'
    AND (
      [System.Tags] CONTAINS '${tagDelivery}'
      OR [System.Tags] CONTAINS '${tagDiscovery}'
      OR [System.Tags] CONTAINS '${tagOutOfScope}'
    )
    AND [System.TeamProject] = '${project}'
    ${teamClause}
    ORDER BY [System.Id]
  `;

  const ids = await wiql(queryEpicos);
  if (!ids.length) return { delivery: null, discovery: null, outOfScope: 0, planejado: 0 };

  const fields = [
    'System.Id',
    'System.Title',
    'System.State',
    'System.Tags',
    'System.AreaPath'
  ];

  const items = await getWorkItems(ids, fields);

  const delivery = { total: 0, concluido: 0, items: [] };
  const discovery = { total: 0, concluido: 0, items: [] };
  let outOfScope = 0;

  for (const item of items) {
    const f = item.fields;
    const tags = (f['System.Tags'] || '').toLowerCase();
    const state = f['System.State'];
    const isConcluido = state === 'Concluído';

    const epicInfo = {
      id: f['System.Id'],
      title: f['System.Title'],
      state,
      concluido: isConcluido
    };

    if (tags.includes(tagOutOfScope.toLowerCase())) {
      outOfScope++;
    } else if (tags.includes(tagDelivery.toLowerCase())) {
      delivery.total++;
      if (isConcluido) delivery.concluido++;
      delivery.items.push(epicInfo);
    } else if (tags.includes(tagDiscovery.toLowerCase())) {
      discovery.total++;
      if (isConcluido) discovery.concluido++;
      discovery.items.push(epicInfo);
    }
  }

  const planejado = delivery.total + discovery.total;

  return {
    delivery: {
      total: delivery.total,
      concluido: delivery.concluido,
      pct: delivery.total ? Math.round((delivery.concluido / delivery.total) * 100) : 0,
      items: delivery.items
    },
    discovery: {
      total: discovery.total,
      concluido: discovery.concluido,
      pct: discovery.total ? Math.round((discovery.concluido / discovery.total) * 100) : 0,
      items: discovery.items
    },
    outOfScope,
    planejado,
    pctOutOfScope: planejado ? Math.round((outOfScope / (planejado + outOfScope)) * 100) : 0
  };
}

module.exports = { getEpicos };
