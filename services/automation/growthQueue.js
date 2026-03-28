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
  return readJsonSafe(QUEUE_FILE, { actions: {} });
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
  state.actions[id] = {
    id,
    ...(state.actions[id] || {}),
    ...patch,
    updatedAt: new Date().toISOString()
  };
  saveGrowthQueueState(state);
  return state.actions[id];
}

function enrichGrowthQueueActions(actions = []) {
  return actions.map((action) => ({
    ...action,
    task: getGrowthActionStatus(action)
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
