const fetch = require('node-fetch');

const ORG = process.env.AZURE_ORG;
const PROJECT = process.env.AZURE_PROJECT;
const PAT = process.env.AZURE_PAT;

const BASE = `https://dev.azure.com/${ORG}/${PROJECT}/_apis`;
const AUTH = Buffer.from(`:${PAT}`).toString('base64');
const HEADERS = {
  'Authorization': `Basic ${AUTH}`,
  'Content-Type': 'application/json'
};

// WIQL — busca IDs por query
async function wiql(query) {
  const res = await fetch(`${BASE}/wit/wiql?api-version=7.0`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ query })
  });
  if (!res.ok) throw new Error(`WIQL error: ${res.status} ${await res.text()}`);
  const data = await res.json();
  return data.workItems.map(w => w.id);
}

// Busca detalhes de work items em batch (max 200 por request)
async function getWorkItems(ids, fields) {
  if (!ids.length) return [];
  const results = [];
  const BATCH = 200;
  const fieldStr = fields.join(',');

  for (let i = 0; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH).join(',');
    const res = await fetch(
      `${BASE}/wit/workitems?ids=${chunk}&fields=${fieldStr}&api-version=7.0`,
      { headers: HEADERS }
    );
    if (!res.ok) throw new Error(`WorkItems error: ${res.status}`);
    const data = await res.json();
    results.push(...data.value);
  }
  return results;
}

// Busca updates de um work item (para cycle time via transições de estado)
async function getWorkItemUpdates(id) {
  const res = await fetch(
    `${BASE}/wit/workitems/${id}/updates?api-version=7.0`,
    { headers: HEADERS }
  );
  if (!res.ok) throw new Error(`Updates error: ${res.status}`);
  const data = await res.json();
  return data.value;
}

// Busca sprints (iterations) do projeto
async function getIterations(team = 'Sieg Team') {
  const res = await fetch(
    `https://dev.azure.com/${ORG}/${PROJECT}/${encodeURIComponent(team)}/_apis/work/teamsettings/iterations?api-version=7.0`,
    { headers: HEADERS }
  );
  if (!res.ok) throw new Error(`Iterations error: ${res.status}`);
  const data = await res.json();
  return data.value;
}

// Busca campos custom disponíveis (útil para validar nome do Estimate Effort)
async function getFields() {
  const res = await fetch(
    `${BASE}/wit/fields?api-version=7.0`,
    { headers: HEADERS }
  );
  if (!res.ok) throw new Error(`Fields error: ${res.status}`);
  const data = await res.json();
  return data.value;
}

// Cache compartilhado para sprints e teams
let _sprintsCache = null;
let _sprintsCacheTime = 0;
let _teamsCache = null;
let _teamsCacheTime = 0;
const CACHE_TTL = 300000; // 5 min

async function getSprintsInfo() {
  const now = Date.now();
  if (_sprintsCache && (now - _sprintsCacheTime) < CACHE_TTL) return _sprintsCache;

  const res = await fetch(
    `https://dev.azure.com/${ORG}/${PROJECT}/_apis/wit/classificationnodes/iterations?api-version=7.0&$depth=5`,
    { headers: HEADERS }
  );
  if (!res.ok) throw new Error(`SprintsInfo error: ${res.status}`);
  const data = await res.json();

  const today = new Date();
  const sprints = [];

  function traverse(node, parentPath) {
    const path = parentPath ? `${parentPath}\\${node.name}` : node.name;
    const m = node.name.match(/(S\d+)$/);
    if (m) {
      const startDate = node.attributes?.startDate ? new Date(node.attributes.startDate) : null;
      const endDate = node.attributes?.finishDate ? new Date(node.attributes.finishDate) : null;
      sprints.push({
        id: m[1],
        name: node.name,
        path,
        startDate: startDate ? startDate.toISOString().split('T')[0] : null,
        endDate: endDate ? endDate.toISOString().split('T')[0] : null,
        isCurrent: !!(startDate && endDate && today >= startDate && today <= endDate)
      });
    }
    (node.children || []).forEach(c => traverse(c, path));
  }
  traverse(data, '');
  sprints.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));

  _sprintsCache = sprints;
  _sprintsCacheTime = now;
  return sprints;
}

async function getSprintMap() {
  const sprints = await getSprintsInfo();
  return Object.fromEntries(sprints.map(s => [s.id, s.path]));
}

async function getTeams() {
  const now = Date.now();
  if (_teamsCache && (now - _teamsCacheTime) < CACHE_TTL) return _teamsCache;

  const res = await fetch(
    `https://dev.azure.com/${ORG}/${PROJECT}/_apis/wit/classificationnodes/areas?api-version=7.0&$depth=3`,
    { headers: HEADERS }
  );
  if (!res.ok) return [];
  const data = await res.json();

  const teams = [];
  // Sieg (root) > child1 (ex: Desenvolvimento) > child2 (times)
  (data.children || []).forEach(child1 => {
    (child1.children || []).forEach(child2 => {
      teams.push(child2.name);
    });
  });
  teams.sort();

  _teamsCache = teams;
  _teamsCacheTime = now;
  return teams;
}

// Helpers de área/sprint
function extractTeam(areaPath) {
  const parts = areaPath.split('\\');
  return parts[2] || areaPath;
}

function extractSquad(areaPath) {
  const parts = areaPath.split('\\');
  return parts[3] || null;
}

function extractSprint(iterationPath) {
  // "Sieg\2026-MAR-S07" → "S07"
  const parts = iterationPath.split('\\');
  const last = parts[parts.length - 1];
  const m = last.match(/(S\d+)$/);
  return m ? m[1] : last;
}

module.exports = {
  wiql,
  getWorkItems,
  getWorkItemUpdates,
  getIterations,
  getSprintsInfo,
  getSprintMap,
  getTeams,
  getFields,
  extractTeam,
  extractSquad,
  extractSprint,
  BASE,
  HEADERS
};
