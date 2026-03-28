const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { ensureDir, readJsonSafe, writeJson } = require('../../shared/fsUtils');

const AUTOMATION_DIR = path.join(BASE_DIR, 'automation');
const QUEUE_FILE = process.env.MAMBA_GROWTH_QUEUE_FILE || path.join(AUTOMATION_DIR, 'growth-queue.json');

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

module.exports = {
  buildGrowthActionId,
  enrichGrowthQueueActions,
  getGrowthActionStatus,
  loadGrowthQueueState,
  saveGrowthQueueState,
  setGrowthActionStatus
};
