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
  return readJsonSafe(QUEUE_FILE, { actions: {} });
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
  state.actions[id] = {
    id,
    ...(state.actions[id] || {}),
    ...patch,
    updatedAt: new Date().toISOString()
  };
  saveCustomerOpsState(state);
  return state.actions[id];
}

function enrichCustomerOpsActions(actions = []) {
  return actions.map((action) => ({
    ...action,
    task: getCustomerOpsStatus(action)
  }));
}

module.exports = {
  buildActionId,
  enrichCustomerOpsActions,
  getCustomerOpsStatus,
  loadCustomerOpsState,
  saveCustomerOpsState,
  setCustomerOpsStatus
};
