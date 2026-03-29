const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

function clearModule(modulePath) {
  delete require.cache[require.resolve(modulePath)];
}

function runAgentStateConcurrencyTest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adforge-agent-state-'));
  process.env.MAMBA_DASHBOARD_DIR = tmpDir;

  clearModule('../shared/paths');
  clearModule('../services/agents/agentState');

  const {
    activeAgents,
    getRunsForType,
    updateAgentStatus
  } = require('../services/agents/agentState');

  updateAgentStatus('coder', {
    runId: 'coder-a',
    status: 'running',
    label: 'coder-2026-03-28-a',
    startTime: '2026-03-28T10:00:00.000Z'
  });
  updateAgentStatus('coder', {
    runId: 'coder-b',
    status: 'running',
    label: 'coder-2026-03-28-b',
    startTime: '2026-03-28T10:05:00.000Z'
  });

  let runs = getRunsForType('coder');
  assert.equal(runs.length, 2);
  assert.equal(activeAgents.coder.runId, 'coder-b');

  updateAgentStatus('coder', {
    runId: 'coder-b',
    status: 'completed',
    label: 'coder-2026-03-28-b',
    startTime: '2026-03-28T10:05:00.000Z',
    endTime: '2026-03-28T10:20:00.000Z'
  });

  runs = getRunsForType('coder');
  assert.equal(runs.length, 2);
  assert.equal(activeAgents.coder.runId, 'coder-a');

  delete process.env.MAMBA_DASHBOARD_DIR;
}

module.exports = {
  runAgentStateConcurrencyTest
};
