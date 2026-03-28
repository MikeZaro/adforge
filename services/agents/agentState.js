const fs = require('fs');
const { spawn } = require('child_process');
const { AGENT_STATE_FILE } = require('../../shared/paths');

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

async function executeOpenClaw(args = []) {
  return new Promise((resolve) => {
    const child = spawn('openclaw', args, {
      shell: false,
      windowsHide: true
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (error) => {
      resolve({ success: false, error: error.message, stderr });
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve({ success: true, output: stdout, stderr });
      } else {
        resolve({
          success: false,
          error: stderr || `openclaw exited with code ${code}`,
          output: stdout,
          stderr
        });
      }
    });
  });
}

module.exports = { activeAgents, loadAgentState, saveAgentState, updateAgentStatus, executeOpenClaw };
