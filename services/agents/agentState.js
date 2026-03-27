const fs = require('fs');
const { exec } = require('child_process');
const util = require('util');
const { AGENT_STATE_FILE } = require('../../shared/paths');

const execPromise = util.promisify(exec);

const activeAgents = {
  debugger: null,
  coder: null,
  researcher: null,
  writer: null,
  marketing: null,
  content: null
};

function loadAgentState() {
  try {
    if (fs.existsSync(AGENT_STATE_FILE)) {
      const data = JSON.parse(fs.readFileSync(AGENT_STATE_FILE, 'utf8'));
      Object.assign(activeAgents, data);
    }
  } catch (error) {
    console.error('Failed to load agent state:', error);
  }
}

function saveAgentState() {
  try {
    fs.writeFileSync(AGENT_STATE_FILE, JSON.stringify(activeAgents, null, 2), 'utf8');
  } catch (error) {
    console.error('Failed to save agent state:', error);
  }
}

function updateAgentStatus(type, agentData) {
  activeAgents[type] = agentData;
  saveAgentState();
}

async function executeOpenClaw(command) {
  try {
    const { stdout, stderr } = await execPromise(`openclaw ${command}`);
    return { success: true, output: stdout, stderr };
  } catch (error) {
    return { success: false, error: error.message, stderr: error.stderr };
  }
}

module.exports = { activeAgents, loadAgentState, saveAgentState, updateAgentStatus, executeOpenClaw };
