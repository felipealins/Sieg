require('dotenv').config();
const express = require('express');
const path = require('path');
const { getFields, getSprintsInfo, getTeams } = require('./azureApi');
const { getThroughput } = require('./routes/throughput');
const { getCycleTime } = require('./routes/cycleTime');
const { getEsforco } = require('./routes/esforco');
const { getEpicos } = require('./routes/epicos');
const { getSprintCompletion } = require('./routes/sprintCompletion');
const { getAuditoria } = require('./routes/auditoria');
const { getIniciativas } = require('./routes/iniciativas');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Helper para extrair filtros comuns da query string
function parseFilters(query) {
  return {
    sprints: query.sprints ? query.sprints.split(',') : [],
    team: query.team || 'all',
    dateFrom: query.dateFrom || null,
    dateTo: query.dateTo || null
  };
}

// Handler de erros async
const wrap = fn => (req, res) => {
  fn(req, res).catch(err => {
    console.error(`[ERROR] ${req.path}:`, err.message);
    res.status(500).json({ error: err.message });
  });
};

// ─── Rotas de API ───────────────────────────────────────────────

// GET /api/throughput?sprints=S07,S08&team=all&dateFrom=2026-03-01&dateTo=2026-04-17
app.get('/api/throughput', wrap(async (req, res) => {
  const data = await getThroughput(parseFilters(req.query));
  res.json(data);
}));

// GET /api/cycletime?sprints=S07,S08&team=all
app.get('/api/cycletime', wrap(async (req, res) => {
  const data = await getCycleTime(parseFilters(req.query));
  res.json(data);
}));

// GET /api/esforco?sprints=S07,S08&team=all&dateFrom=...&dateTo=...
app.get('/api/esforco', wrap(async (req, res) => {
  const data = await getEsforco(parseFilters(req.query));
  res.json(data);
}));

// GET /api/epicos?team=all
app.get('/api/epicos', wrap(async (req, res) => {
  const data = await getEpicos(parseFilters(req.query));
  res.json(data);
}));

// GET /api/sprintcompletion?sprints=S07,S08&team=all
app.get('/api/sprintcompletion', wrap(async (req, res) => {
  const data = await getSprintCompletion(parseFilters(req.query));
  res.json(data);
}));

// GET /api/auditoria?team=all
app.get('/api/auditoria', wrap(async (req, res) => {
  const data = await getAuditoria(parseFilters(req.query));
  res.json(data);
}));

// GET /api/iniciativas?team=all&type=delivery|discovery|all&quarter=26Q2
app.get('/api/iniciativas', wrap(async (req, res) => {
  const filters = parseFilters(req.query);
  filters.type = req.query.type || 'all';
  filters.quarter = req.query.quarter || null;
  const data = await getIniciativas(filters);
  res.json(data);
}));

// GET /api/config — retorna configuração do quarter atual
app.get('/api/config', wrap(async (req, res) => {
  const deliveryTag = process.env.QUARTER_TAG_DELIVERY || '26Q2-Delivery';
  const currentQuarter = deliveryTag.replace(/-(?:Delivery|Discovery)$/i, '');
  const m = currentQuarter.match(/^(\d{2})Q(\d)$/);
  const quarters = [];
  if (m) {
    const yy = parseInt(m[1]);
    for (let y = yy; y <= yy + 1; y++) {
      for (let q = 1; q <= 4; q++) quarters.push(`${y}Q${q}`);
    }
  } else {
    quarters.push(currentQuarter);
  }
  res.json({ currentQuarter, quarters });
}));

// GET /api/sprints — lista sprints com datas e flag isCurrent
app.get('/api/sprints', wrap(async (req, res) => {
  const sprints = await getSprintsInfo();
  res.json(sprints);
}));

// GET /api/teams — lista times (area paths nível 2)
app.get('/api/teams', wrap(async (req, res) => {
  const teams = await getTeams();
  res.json(teams);
}));

// GET /api/fields — lista campos disponíveis (útil para validar Estimate Effort)
app.get('/api/fields', wrap(async (req, res) => {
  const fields = await getFields();
  const custom = fields.filter(f => f.referenceName.startsWith('Custom.'));
  res.json(custom.map(f => ({ name: f.name, ref: f.referenceName, type: f.type })));
}));

// GET /api/health — verifica conexão com Azure DevOps
app.get('/api/health', wrap(async (req, res) => {
  const fields = await getFields();
  res.json({
    status: 'ok',
    org: process.env.AZURE_ORG,
    project: process.env.AZURE_PROJECT,
    fieldsCount: fields.length,
    timestamp: new Date().toISOString()
  });
}));

// Fallback → serve index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`\n🚀 Dashboard SIEG rodando em http://localhost:${PORT}`);
  console.log(`   Org: ${process.env.AZURE_ORG}`);
  console.log(`   Project: ${process.env.AZURE_PROJECT}`);
  console.log(`\n   Rotas disponíveis:`);
  console.log(`   GET /api/health          → verifica conexão`);
  console.log(`   GET /api/fields          → lista campos custom`);
  console.log(`   GET /api/throughput      → throughput por tipo/dev/sprint`);
  console.log(`   GET /api/cycletime       → cycle time por tipo`);
  console.log(`   GET /api/esforco         → esforço por dev`);
  console.log(`   GET /api/epicos          → épicos do quarter`);
  console.log(`   GET /api/sprintcompletion → sprint completion`);
  console.log(`   GET /api/auditoria       → cards sem hierarquia e fora de sprint\n`);
});
