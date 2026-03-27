const path = require('path');
const { DASHBOARD_DIR, BASE_DIR } = require('./config');

const PIPELINE_STATE_FILE = path.join(DASHBOARD_DIR, 'pipeline-state.json');
const AGENT_STATE_FILE = path.join(DASHBOARD_DIR, 'agent-state.json');
const WORKER_STATUS_FILE = path.join(DASHBOARD_DIR, 'worker-status.json');
const WAITLIST_DIR = path.join(BASE_DIR, 'products', 'waitlists');
const SKILLS_DIR = path.join(process.env.HOME || process.env.USERPROFILE, '.openclaw', 'skills');
const FEEDBACK_DIR = path.join(BASE_DIR, 'products', 'feedback');

module.exports = { PIPELINE_STATE_FILE, AGENT_STATE_FILE, WORKER_STATUS_FILE, WAITLIST_DIR, SKILLS_DIR, FEEDBACK_DIR };
