const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { ensureDir, readJsonSafe, writeJson } = require('../../shared/fsUtils');

const AUTOMATION_DIR = path.join(BASE_DIR, 'automation');
const QUEUE_FILE = process.env.MAMBA_CUSTOMER_OPS_QUEUE_FILE || path.join(AUTOMATION_DIR, 'customer-ops-queue.json');

function buildActionId(action) {
  return [action.date, action.slug, action.type, action.audience].filter(Boolean).join(':');
}

function loadCustomerOpsState() {
  ensureDir(AUTOMATION_DIR);
  return readJsonSafe(QUEUE_FILE, { actions: {}, history: {} });
}

function saveCustomerOpsState(state) {
  ensureDir(AUTOMATION_DIR);
  writeJson(QUEUE_FILE, state);
}

function getCustomerOpsStatus(action) {
  const state = loadCustomerOpsState();
  const id = buildActionId(action);
  return state.actions[id] || { id, status: 'ready' };
}

function setCustomerOpsStatus(action, patch) {
  const state = loadCustomerOpsState();
  const id = buildActionId(action);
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
      type: action.type || null,
      switchedFrom: action.themeSwitchedFrom || null,
      strategyNote: action.strategyNote || '',
      recommendation: action.recommendation || ''
    };
    const latest = history[history.length - 1];
    if (!latest || latest.type !== nextEntry.type || latest.switchedFrom !== nextEntry.switchedFrom) {
      history.push(nextEntry);
      if (history.length > 10) state.history[slug] = history.slice(-10);
    } else {
      latest.at = nextEntry.at;
      latest.strategyNote = nextEntry.strategyNote;
      latest.recommendation = nextEntry.recommendation;
    }
  }
  saveCustomerOpsState(state);
  return state.actions[id];
}

function enrichCustomerOpsActions(actions = []) {
  const state = loadCustomerOpsState();
  return actions.map((action) => ({
    ...action,
    task: state.actions[buildActionId(action)] || { id: buildActionId(action), status: 'ready' },
    history: state.history && action.slug ? (state.history[action.slug] || []).slice(-5) : []
  }));
}

function markCustomerOpsPublicPosted(action, patch = {}) {
  const state = loadCustomerOpsState();
  const id = buildActionId(action);
  if (!state.actions[id]) {
    state.actions[id] = { id, action, status: 'completed' };
  }
  state.actions[id] = {
    ...state.actions[id],
    publicReplyPosted: true,
    publicReplyPostedAt: patch.publicReplyPostedAt || new Date().toISOString(),
    publicReplyUrl: patch.publicReplyUrl || state.actions[id].publicReplyUrl || null,
    updatedAt: new Date().toISOString()
  };
  saveCustomerOpsState(state);
  return state.actions[id];
}

module.exports = {
  buildActionId,
  enrichCustomerOpsActions,
  getCustomerOpsStatus,
  loadCustomerOpsState,
  markCustomerOpsPublicPosted,
  saveCustomerOpsState,
  setCustomerOpsStatus
};
