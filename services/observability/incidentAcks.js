const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { ensureDir, readJsonSafe, writeJson } = require('../../shared/fsUtils');

const ACKS_DIR = path.join(BASE_DIR, 'automation');
const ACKS_FILE = path.join(ACKS_DIR, 'incident-acks.json');

function normalizeScope(scope) {
  return String(scope || 'general').toLowerCase().replace(/[^a-z0-9]+/g, '_');
}

function loadIncidentAcks() {
  ensureDir(ACKS_DIR);
  const data = readJsonSafe(ACKS_FILE, { acknowledgements: {} });
  if (!data || typeof data !== 'object' || !data.acknowledgements || typeof data.acknowledgements !== 'object') {
    return { acknowledgements: {} };
  }
  return data;
}

function saveIncidentAcks(data) {
  ensureDir(ACKS_DIR);
  writeJson(ACKS_FILE, data);
}

function acknowledgeIncident(scope, payload = {}) {
  const data = loadIncidentAcks();
  const key = normalizeScope(scope);
  data.acknowledgements[key] = {
    scope: key,
    acknowledged: true,
    acknowledgedAt: new Date().toISOString(),
    note: payload.note || '',
    owner: payload.owner || 'dashboard'
  };
  saveIncidentAcks(data);
  return data.acknowledgements[key];
}

function clearIncidentAcknowledgement(scope) {
  const data = loadIncidentAcks();
  const key = normalizeScope(scope);
  delete data.acknowledgements[key];
  saveIncidentAcks(data);
  return true;
}

module.exports = {
  normalizeScope,
  loadIncidentAcks,
  acknowledgeIncident,
  clearIncidentAcknowledgement
};
