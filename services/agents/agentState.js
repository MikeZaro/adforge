const fs = require('fs');
const { spawn } = require('child_process');
const { AGENT_STATE_FILE } = require('../../shared/paths');

const AGENT_TYPES = ['debugger', 'coder', 'researcher', 'writer', 'marketing', 'content'];

function createEmptySummary() {
  return {
    debugger: null,
    coder: null,
    researcher: null,
    writer: null,
    marketing: null,
    content: null
  };
}

const activeAgents = createEmptySummary();
const runsByType = AGENT_TYPES.reduce((acc, type) => {
  acc[type] = [];
  return acc;
}, {});

function normalizeLoadedState(data = {}) {
  const summary = createEmptySummary();
  for (const type of AGENT_TYPES) {
    if (Object.prototype.hasOwnProperty.call(data, type)) {
      summary[type] = data[type];
    }
  }

  const loadedRuns = {};
  for (const type of AGENT_TYPES) {
    const value = data.runsByType && Array.isArray(data.runsByType[type])
      ? data.runsByType[type]
      : (summary[type] ? [summary[type]] : []);
    loadedRuns[type] = value
      .filter(Boolean)
      .map(run => ({ ...run }));
  }

  return { summary, loadedRuns };
}

function syncSummaryFromRuns(type) {
  const runs = runsByType[type] || [];
  const running = runs
    .filter(run => run && run.status === 'running')
    .sort((a, b) => new Date(b.startTime || 0).getTime() - new Date(a.startTime || 0).getTime());
  if (running.length > 0) {
    activeAgents[type] = { ...running[0] };
    return;
  }

  const latest = runs
    .filter(Boolean)
    .sort((a, b) => new Date(b.startTime || b.endTime || 0).getTime() - new Date(a.startTime || a.endTime || 0).getTime());
  activeAgents[type] = latest[0] ? { ...latest[0] } : null;
}

function persistableState() {
  return {
    ...activeAgents,
    runsByType
  };
}

function loadAgentState() {
  try {
    if (fs.existsSync(AGENT_STATE_FILE)) {
      const data = JSON.parse(fs.readFileSync(AGENT_STATE_FILE, 'utf8'));
      const normalized = normalizeLoadedState(data);
      for (const type of AGENT_TYPES) {
        activeAgents[type] = normalized.summary[type];
        runsByType[type] = normalized.loadedRuns[type];
        syncSummaryFromRuns(type);
      }
    }
  } catch (error) {
    console.error('Failed to load agent state:', error);
  }
}

function saveAgentState() {
  try {
    fs.writeFileSync(AGENT_STATE_FILE, JSON.stringify(persistableState(), null, 2), 'utf8');
  } catch (error) {
    console.error('Failed to save agent state:', error);
  }
}

function ensureType(type) {
  if (!runsByType[type]) {
    runsByType[type] = [];
    activeAgents[type] = null;
  }
}

function updateAgentStatus(type, agentData) {
  ensureType(type);

  if (!agentData) {
    runsByType[type] = [];
    activeAgents[type] = null;
    saveAgentState();
    return;
  }

  const normalized = { ...agentData, type };
  if (!normalized.runId) {
    normalized.runId = `${type}-${Date.now()}`;
  }

  const idx = runsByType[type].findIndex(run => run && run.runId === normalized.runId);
  if (idx >= 0) {
    runsByType[type][idx] = { ...runsByType[type][idx], ...normalized };
  } else {
    runsByType[type].push(normalized);
  }

  const cutoff = Date.now() - (7 * 24 * 60 * 60 * 1000);
  runsByType[type] = runsByType[type]
    .filter(run => run && ((run.status === 'running') || new Date(run.endTime || run.startTime || 0).getTime() >= cutoff))
    .sort((a, b) => new Date(b.startTime || 0).getTime() - new Date(a.startTime || 0).getTime())
    .slice(0, 25);

  syncSummaryFromRuns(type);
  saveAgentState();
}

function getRunsForType(type, options = {}) {
  ensureType(type);
  const includeFinished = options.includeFinished !== false;
  const runs = includeFinished ? runsByType[type] : runsByType[type].filter(run => run.status === 'running');
  return runs.map(run => ({ ...run }));
}

function getAllAgentRuns(options = {}) {
  const result = {};
  for (const type of AGENT_TYPES) {
    result[type] = getRunsForType(type, options);
  }
  return result;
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

module.exports = {
  AGENT_TYPES,
  activeAgents,
  runsByType,
  loadAgentState,
  saveAgentState,
  updateAgentStatus,
  getRunsForType,
  getAllAgentRuns,
  executeOpenClaw
};
