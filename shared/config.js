const path = require('path');

const PORT = 3000;
const BASE_DIR = path.resolve(__dirname, '..');
const CONFIG_DIR = path.join(BASE_DIR, 'config');
const DASHBOARD_DIR = path.join(BASE_DIR, 'dashboard');
const TASKS_DIR = path.join(DASHBOARD_DIR, 'tasks');
const KNOWLEDGE_DIR = path.join(BASE_DIR, 'knowledge');

module.exports = { PORT, BASE_DIR, CONFIG_DIR, DASHBOARD_DIR, TASKS_DIR, KNOWLEDGE_DIR };
