# Dashboard SIEG — Setup e Execução

## Pré-requisitos
- Node.js 18+
- PAT do Azure DevOps com permissão de leitura em Work Items

## Instalação

```bash
# 1. Clone ou copie a pasta dashboard-sieg
cd dashboard-sieg

# 2. Instale as dependências
npm install

# 3. Configure o .env
cp .env.example .env
# Edite o .env com seu PAT e dados da organização
```

## Configuração (.env)

```env
AZURE_ORG=sieg-solucoes
AZURE_PROJECT=SIEG
AZURE_PAT=SEU_PAT_AQUI        # PAT com leitura de Work Items
PORT=3000

META_ESFORCO_DEV=80
QUARTER_TAG_DELIVERY=26Q2-Delivery
QUARTER_TAG_DISCOVERY=26Q2-Discovery
QUARTER_TAG_OUTOFSCOPE=OUTOFSCOPE

# IMPORTANTE: validar o nome interno via GET /api/fields
EFFORT_FIELD=Custom.EstimateEffort
```

## Executar

```bash
# Produção
npm start

# Desenvolvimento (com auto-reload)
npm run dev
```

Acesse: http://localhost:3000

## Validação pós-instalação

Antes de usar o dashboard, valide a conexão e os campos:

```bash
# 1. Verifica conexão com Azure DevOps
curl http://localhost:3000/api/health

# 2. Lista campos custom disponíveis (confirmar nome do Estimate Effort)
curl http://localhost:3000/api/fields

# 3. Testa throughput (sprints S07, S08, todos os times)
curl "http://localhost:3000/api/throughput?sprints=S07,S08&team=all"
```

## Confirmar campo Estimate Effort

O campo `Estimate Effort` tem um nome interno diferente do display.
Após rodar, acesse `/api/fields` e procure pelo campo correto:

```json
{ "name": "Estimate Effort", "ref": "Custom.EstimateEffort", "type": "double" }
```

Se o `ref` for diferente, atualize `EFFORT_FIELD` no `.env`.

## Estrutura do projeto

```
dashboard-sieg/
├── server.js              ← Express + rotas API
├── azureApi.js            ← Módulo de conexão Azure DevOps
├── routes/
│   ├── throughput.js      ← Throughput por tipo/dev/sprint
│   ├── cycleTime.js       ← Cycle time via /updates
│   ├── esforco.js         ← Esforço por dev (Estimate Effort)
│   ├── epicos.js          ← Épicos do quarter por tag
│   ├── sprintCompletion.js ← Planning vs mid-sprint
│   └── auditoria.js       ← Órfãos e cards fora de sprint
├── public/
│   └── index.html         ← Frontend (mock → dados reais)
├── .env                   ← Configuração (não commitar)
├── .env.example           ← Template de configuração
└── package.json
```

## Próximos passos após validar a API

1. Confirmar `EFFORT_FIELD` via `/api/fields`
2. Testar cada endpoint com sprints reais
3. Conectar o `public/index.html` aos endpoints (substituir mock data por `fetch()`)
4. Validar cycle time em 2-3 cards reais (conferir manualmente)
