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
const { processQueuedCustomerOpsTasks } = require('../services/automation/customerOpsProcessor');
const { processQueuedGrowthTasks } = require('../services/automation/growthQueueProcessor');
const { processQueuedPricingTasks } = require('../services/automation/pricingProcessor');
const { recordFactoryEvent } = require('../services/observability/factoryEvents');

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
  recordFactoryEvent('worker.starting', { pid: process.pid, mode: 'automation-only' });

  initEmail();
  initSheets();
  initStripe();
  loadAgentState();

  try { checkPostRestart(); } catch (e) {}

  // Clean up orphaned proposal implementations from crash
  try {
    const { cleanupOrphans } = require('../services/selfmod/proposalImplementer');
    cleanupOrphans();
  } catch (e) { /* non-critical */ }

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
    recordFactoryEvent('worker.pipeline_check_completed', { stage: 'initial' });
  } catch (err) {
    console.error('[worker] Initial pipeline check failed:', err.message);
    recordFactoryEvent('worker.pipeline_check_failed', { stage: 'initial', error: err.message }, 'error');
  }

  try {
    const processed = await processQueuedCustomerOpsTasks();
    if (processed.length) {
      console.log(`[worker] Processed ${processed.length} customer ops task(s)`);
    }
  } catch (err) {
    console.error('[worker] Initial customer ops processing failed:', err.message);
  }

  try {
    const processed = await processQueuedGrowthTasks();
    if (processed.length) {
      console.log(`[worker] Processed ${processed.length} growth task(s)`);
    }
  } catch (err) {
    console.error('[worker] Initial growth processing failed:', err.message);
  }

  try {
    const processed = await processQueuedPricingTasks();
    if (processed.length) {
      console.log(`[worker] Processed ${processed.length} pricing task(s)`);
    }
  } catch (err) {
    console.error('[worker] Initial pricing processing failed:', err.message);
  }

  const { startScheduler } = require('../scheduler/index');
  startScheduler(services);
  writeWorkerStatus('running', { mode: 'automation-only' });
  recordFactoryEvent('worker.running', { pid: process.pid, mode: 'automation-only' });
  setInterval(() => writeWorkerStatus('running', { mode: 'automation-only' }), 30000);
  setInterval(() => {
    processQueuedCustomerOpsTasks().then((processed) => {
      if (processed.length) {
        console.log(`[worker] Processed ${processed.length} customer ops task(s)`);
      }
    }).catch((err) => {
      console.error('[worker] Customer ops processing failed:', err.message);
    });
  }, 60000);
  setInterval(() => {
    processQueuedGrowthTasks().then((processed) => {
      if (processed.length) {
        console.log(`[worker] Processed ${processed.length} growth task(s)`);
      }
    }).catch((err) => {
      console.error('[worker] Growth processing failed:', err.message);
    });
  }, 90000);
  setInterval(() => {
    processQueuedPricingTasks().then((processed) => {
      if (processed.length) {
        console.log(`[worker] Processed ${processed.length} pricing task(s)`);
      }
    }).catch((err) => {
      console.error('[worker] Pricing processing failed:', err.message);
    });
  }, 120000);
}

async function gracefulShutdown(signal) {
  console.log(`[worker] ${signal} received, saving state...`);
  writeWorkerStatus('stopping', { signal });
  recordFactoryEvent('worker.stopping', { signal, pid: process.pid });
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
  recordFactoryEvent('worker.failed', { error: err.message, pid: process.pid }, 'error');
  console.error('[worker] Failed to start:', err);
  process.exit(1);
});
