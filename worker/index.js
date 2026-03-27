const path = require('path');
const fs = require('fs');

const { initEmail } = require('../services/integrations/emailService');
const { initSheets } = require('../services/integrations/sheetsService');
const { initStripe } = require('../services/integrations/stripeService');
const { loadAgentState, activeAgents, executeOpenClaw, updateAgentStatus, saveAgentState } = require('../services/agents/agentState');
const { spawnAgent } = require('../services/agents/agentService');
const { checkPipeline, runSelfImprovement } = require('../services/pipeline/pipelineService');
const { recordError } = require('../services/selfmod/errorTracker');
const { checkPostRestart } = require('../services/selfmod/selfPatcher');
const { loadPipelineState, savePipelineState } = require('../services/pipeline/pipelineState');
const { logRuntimeDiagnostics } = require('../services/integrations/runtimeDiagnostics');
const { WORKER_STATUS_FILE } = require('../shared/paths');

const _origError = console.error;
console.error = (...args) => {
  _origError(...args);
  try {
    recordError('console', args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' '));
  } catch (e) {}
};

function writeWorkerStatus(status, extra = {}) {
  fs.writeFileSync(WORKER_STATUS_FILE, JSON.stringify({
    status,
    pid: process.pid,
    updatedAt: new Date().toISOString(),
    ...extra
  }, null, 2));
}

async function startWorker() {
  console.log('\n=== MAMBA WORKER ===');
  console.log('  Mode: automation-only');
  writeWorkerStatus('starting');

  initEmail();
  initSheets();
  initStripe();
  loadAgentState();

  try { checkPostRestart(); } catch (e) {}

  logRuntimeDiagnostics(console);

  const services = {
    activeAgents,
    executeOpenClaw,
    updateAgentStatus,
    spawnAgent,
    sendConfirmationEmail: require('../services/integrations/emailService').sendConfirmationEmail,
    appendToSheet: require('../services/integrations/sheetsService').appendToSheet,
    runSelfImprovement,
    checkPipeline
  };

  try {
    await checkPipeline();
  } catch (err) {
    console.error('[worker] Initial pipeline check failed:', err.message);
  }

  const { startScheduler } = require('../scheduler/index');
  startScheduler(services);
  writeWorkerStatus('running', { mode: 'automation-only' });
  setInterval(() => writeWorkerStatus('running', { mode: 'automation-only' }), 30000);
}

async function gracefulShutdown(signal) {
  console.log(`[worker] ${signal} received, saving state...`);
  writeWorkerStatus('stopping', { signal });
  try {
    savePipelineState(loadPipelineState());
    saveAgentState();
    fs.writeFileSync(
      path.join(__dirname, 'last-shutdown.json'),
      JSON.stringify({ signal, time: new Date().toISOString(), clean: true })
    );
  } catch (e) {
    console.error('[worker] State save failed:', e.message);
  }
  console.log('[worker] State saved. Exiting.');
  process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

startWorker().catch((err) => {
  writeWorkerStatus('failed', { error: err.message });
  console.error('[worker] Failed to start:', err);
  process.exit(1);
});
