const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { ensureDir, readJsonSafe, writeJson } = require('../../shared/fsUtils');

const TELEMETRY_DIR = path.join(BASE_DIR, 'automation');
const TELEMETRY_FILE = path.join(TELEMETRY_DIR, 'factory-cost-telemetry.json');
const MAX_ENTRIES = 1000;

const MODEL_PRICING = {
  'claude-sonnet-4-6': { inputPerMillion: 3, outputPerMillion: 15 },
  'claude-sonnet-4': { inputPerMillion: 3, outputPerMillion: 15 },
  'claude-haiku-4-5': { inputPerMillion: 0.8, outputPerMillion: 4 },
  'claude-haiku-3-5': { inputPerMillion: 0.8, outputPerMillion: 4 }
};

function loadTelemetry() {
  ensureDir(TELEMETRY_DIR);
  const data = readJsonSafe(TELEMETRY_FILE, { agentRuns: [], externalRequests: [] });
  return {
    agentRuns: Array.isArray(data.agentRuns) ? data.agentRuns : [],
    externalRequests: Array.isArray(data.externalRequests) ? data.externalRequests : []
  };
}

function saveTelemetry(data) {
  ensureDir(TELEMETRY_DIR);
  writeJson(TELEMETRY_FILE, data);
}

function clampEntries(items) {
  return items.length > MAX_ENTRIES ? items.slice(-MAX_ENTRIES) : items;
}

function roundMoney(value) {
  return Math.round(Number(value || 0) * 10000) / 10000;
}

function approximateTokensFromText(text) {
  return Math.max(0, Math.round(String(text || '').length / 4));
}

function estimateAgentOutputTokens(timeoutSeconds, thinking) {
  const base = Math.max(800, Math.round(Number(timeoutSeconds || 0) * 4));
  const thinkingMultiplier = thinking === 'low' ? 0.75 : thinking === 'high' ? 1.2 : 1;
  return Math.round(base * thinkingMultiplier);
}

function estimateAgentCost(model, inputTokens, outputTokens) {
  const pricing = MODEL_PRICING[model];
  if (!pricing) return 0;
  const inputCost = (Number(inputTokens || 0) / 1000000) * pricing.inputPerMillion;
  const outputCost = (Number(outputTokens || 0) / 1000000) * pricing.outputPerMillion;
  return roundMoney(inputCost + outputCost);
}

function recordAgentRunCost(entry = {}) {
  const data = loadTelemetry();
  const inputTokens = Number(entry.inputTokens || 0);
  const outputTokens = Number(entry.outputTokens || 0);
  const costUsd = roundMoney(entry.costUsd || estimateAgentCost(entry.model, inputTokens, outputTokens));
  data.agentRuns.push({
    id: entry.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: entry.at || new Date().toISOString(),
    label: entry.label || '',
    model: entry.model || 'unknown',
    agentType: entry.agentType || null,
    thinking: entry.thinking || 'medium',
    timeoutSeconds: Number(entry.timeoutSeconds || 0),
    inputTokens,
    outputTokens,
    costUsd,
    estimated: entry.estimated !== false
  });
  data.agentRuns = clampEntries(data.agentRuns);
  saveTelemetry(data);
}

function recordExternalRequest(entry = {}) {
  const data = loadTelemetry();
  data.externalRequests.push({
    id: entry.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: entry.at || new Date().toISOString(),
    service: entry.service || 'unknown',
    category: entry.category || 'api',
    units: Number(entry.units || 1),
    metadata: entry.metadata || {}
  });
  data.externalRequests = clampEntries(data.externalRequests);
  saveTelemetry(data);
}

function getMonthlyFactoryCostSnapshot() {
  const data = loadTelemetry();
  const cutoff = Date.now() - (30 * 24 * 60 * 60 * 1000);
  const agentRuns = data.agentRuns.filter((entry) => Date.parse(entry.at || 0) >= cutoff);
  const externalRequests = data.externalRequests.filter((entry) => Date.parse(entry.at || 0) >= cutoff);

  const byModel = {};
  let totalAgentCostUsd = 0;
  let totalAgentRuns = 0;

  agentRuns.forEach((entry) => {
    totalAgentCostUsd += Number(entry.costUsd || 0);
    totalAgentRuns += 1;
    const key = entry.model || 'unknown';
    if (!byModel[key]) {
      byModel[key] = { runs: 0, costUsd: 0, inputTokens: 0, outputTokens: 0 };
    }
    byModel[key].runs += 1;
    byModel[key].costUsd = roundMoney(byModel[key].costUsd + Number(entry.costUsd || 0));
    byModel[key].inputTokens += Number(entry.inputTokens || 0);
    byModel[key].outputTokens += Number(entry.outputTokens || 0);
  });

  const externalByService = {};
  externalRequests.forEach((entry) => {
    const key = entry.service || 'unknown';
    externalByService[key] = (externalByService[key] || 0) + Number(entry.units || 0);
  });

  return {
    agentRuns: {
      totalRuns: totalAgentRuns,
      totalCostUsd: roundMoney(totalAgentCostUsd),
      byModel
    },
    externalRequests: {
      total: externalRequests.reduce((sum, entry) => sum + Number(entry.units || 0), 0),
      byService: externalByService
    }
  };
}

module.exports = {
  approximateTokensFromText,
  estimateAgentOutputTokens,
  estimateAgentCost,
  recordAgentRunCost,
  recordExternalRequest,
  getMonthlyFactoryCostSnapshot
};
