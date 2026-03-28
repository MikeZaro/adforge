const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { ensureDir, readJsonSafe, writeJson } = require('../../shared/fsUtils');
const { buildRetryAfter } = require('./retryBackoff');

const AUTOMATION_DIR = path.join(BASE_DIR, 'automation');
const QUEUE_FILE = process.env.MAMBA_GROWTH_QUEUE_FILE || path.join(AUTOMATION_DIR, 'growth-queue.json');
const MAX_RETRIES = Number(process.env.MAMBA_GROWTH_MAX_RETRIES || 2);

function buildGrowthActionId(action) {
  return [action.date, action.slug, action.action, action.topChannel && action.topChannel.platform].filter(Boolean).join(':');
}

function loadGrowthQueueState() {
  ensureDir(AUTOMATION_DIR);
  return readJsonSafe(QUEUE_FILE, { actions: {}, history: {} });
}

function saveGrowthQueueState(state) {
  ensureDir(AUTOMATION_DIR);
  writeJson(QUEUE_FILE, state);
}

function getGrowthActionStatus(action) {
  const state = loadGrowthQueueState();
  const id = buildGrowthActionId(action);
  return state.actions[id] || { id, status: 'ready' };
}

function setGrowthActionStatus(action, patch) {
  const state = loadGrowthQueueState();
  const id = buildGrowthActionId(action);
  const slug = action && action.slug ? action.slug : null;
  state.actions[id] = {
    id,
    ...(state.actions[id] || {}),
    ...patch,
    updatedAt: new Date().toISOString()
  };
  if (slug && patch && patch.status === 'queued') {
    if (!state.history[slug]) state.history[slug] = [];
    const history = state.history[slug];
    const nextEntry = {
      at: new Date().toISOString(),
      action: action.action || null,
      switchedFrom: action.switchedFrom || null,
      strategyNote: action.strategyNote || '',
      recommendation: action.recommendation || ''
    };
    const latest = history[history.length - 1];
    if (!latest || latest.action !== nextEntry.action || latest.switchedFrom !== nextEntry.switchedFrom) {
      history.push(nextEntry);
      if (history.length > 10) state.history[slug] = history.slice(-10);
    } else {
      latest.at = nextEntry.at;
      latest.strategyNote = nextEntry.strategyNote;
      latest.recommendation = nextEntry.recommendation;
    }
  }
  saveGrowthQueueState(state);
  return state.actions[id];
}

function enrichGrowthQueueActions(actions = []) {
  const state = loadGrowthQueueState();
  return actions.map((action) => ({
    ...action,
    task: state.actions[buildGrowthActionId(action)] || { id: buildGrowthActionId(action), status: 'ready' },
    history: state.history && action.slug ? (state.history[action.slug] || []).slice(-5) : []
  }));
}

function retryGrowthAction(action) {
  const state = loadGrowthQueueState();
  const id = buildGrowthActionId(action);
  const existing = state.actions[id];
  if (!existing) {
    return null;
  }
  state.actions[id] = {
    ...existing,
    status: 'queued',
    queuedAt: new Date().toISOString(),
    retryCount: (existing.retryCount || 0) + 1,
    retryAfter: buildRetryAfter((existing.retryCount || 0) + 1),
    failedAt: null,
    startedAt: null,
    error: null,
    updatedAt: new Date().toISOString()
  };
  saveGrowthQueueState(state);
  return state.actions[id];
}

function retryGrowthLane(statuses = ['failed', 'dead_letter']) {
  const state = loadGrowthQueueState();
  const allowed = new Set(statuses);
  let retried = 0;
  Object.keys(state.actions || {}).forEach((id) => {
    const existing = state.actions[id];
    if (!existing || !allowed.has(existing.status)) return;
    state.actions[id] = {
      ...existing,
      status: 'queued',
      queuedAt: new Date().toISOString(),
      retryCount: (existing.retryCount || 0) + 1,
      retryAfter: buildRetryAfter((existing.retryCount || 0) + 1),
      failedAt: null,
      startedAt: null,
      error: null,
      updatedAt: new Date().toISOString()
    };
    retried += 1;
  });
  saveGrowthQueueState(state);
  return retried;
}

function getGrowthReliabilityConfig() {
  return { maxRetries: MAX_RETRIES };
}

module.exports = {
  buildGrowthActionId,
  enrichGrowthQueueActions,
  getGrowthReliabilityConfig,
  getGrowthActionStatus,
  loadGrowthQueueState,
  retryGrowthLane,
  retryGrowthAction,
  saveGrowthQueueState,
  setGrowthActionStatus
};
