const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { ensureDir, readJsonSafe, writeJson } = require('../../shared/fsUtils');

const EVENTS_DIR = path.join(BASE_DIR, 'automation');
const EVENTS_FILE = process.env.MAMBA_FACTORY_EVENTS_FILE || path.join(EVENTS_DIR, 'factory-events.json');
const MAX_EVENTS = 500;

function loadFactoryEvents() {
  ensureDir(EVENTS_DIR);
  const data = readJsonSafe(EVENTS_FILE, { events: [] });
  if (!data || !Array.isArray(data.events)) {
    return { events: [] };
  }
  return data;
}

function saveFactoryEvents(data) {
  ensureDir(EVENTS_DIR);
  writeJson(EVENTS_FILE, data);
}

function recordFactoryEvent(type, payload = {}, level = 'info') {
  const data = loadFactoryEvents();
  const event = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type,
    level,
    at: new Date().toISOString(),
    payload
  };
  data.events.push(event);
  if (data.events.length > MAX_EVENTS) {
    data.events = data.events.slice(-MAX_EVENTS);
  }
  saveFactoryEvents(data);
  return event;
}

function getRecentFactoryEvents(limit = 50) {
  const data = loadFactoryEvents();
  return [...data.events].sort((a, b) => (b.at || '').localeCompare(a.at || '')).slice(0, limit);
}

module.exports = {
  recordFactoryEvent,
  getRecentFactoryEvents,
  loadFactoryEvents
};
