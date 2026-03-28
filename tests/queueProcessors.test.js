const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

function clearModule(modulePath) {
  delete require.cache[require.resolve(modulePath)];
}

async function runCustomerOpsProcessorTest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mamba-customer-ops-'));
  process.env.MAMBA_CUSTOMER_OPS_QUEUE_FILE = path.join(tmpDir, 'customer-ops-queue.json');
  process.env.MAMBA_CUSTOMER_OPS_RUNS_DIR = path.join(tmpDir, 'runs');
  process.env.MAMBA_CUSTOMER_OPS_OUTBOX_DIR = path.join(tmpDir, 'outbox');
  process.env.MAMBA_FACTORY_EVENTS_FILE = path.join(tmpDir, 'events.json');
  process.env.MAMBA_LIFECYCLE_CONFIG_FILE = path.join(tmpDir, 'lifecycle-config.json');
  fs.writeFileSync(process.env.MAMBA_LIFECYCLE_CONFIG_FILE, JSON.stringify({ emailEnabled: false, mode: 'outbox', testRecipient: '' }, null, 2));

  clearModule('../services/automation/customerOpsQueue');
  clearModule('../services/automation/customerOpsDelivery');
  clearModule('../services/automation/customerOpsProcessor');
  clearModule('../services/observability/factoryEvents');

  const { setCustomerOpsStatus, loadCustomerOpsState } = require('../services/automation/customerOpsQueue');
  const { processQueuedCustomerOpsTasks } = require('../services/automation/customerOpsProcessor');

  const action = {
    date: '2026-03-27',
    slug: 'alpha',
    type: 'pilot_followup',
    audience: 'pilot_interest',
    title: 'Follow up pilot leads',
    productName: 'Alpha',
    reason: 'Pilot intent exists',
    recommendation: 'Send a pilot follow-up',
    draft: { subject: 'Pilot next steps', body: 'Body' },
    recipients: ['pilot@example.com']
  };

  setCustomerOpsStatus(action, {
    status: 'queued',
    queuedAt: new Date().toISOString(),
    slug: action.slug,
    type: action.type,
    action
  });

  const processed = await processQueuedCustomerOpsTasks(1);
  assert.equal(processed.length, 1);
  assert.equal(processed[0].status, 'completed');
  assert.equal(fs.existsSync(processed[0].outputPath), true);

  const state = loadCustomerOpsState();
  const entry = Object.values(state.actions)[0];
  assert.equal(entry.status, 'completed');
  assert.equal(entry.delivery.mode, 'outbox');
  assert.equal(typeof entry.resultSummary, 'string');
  assert.equal(fs.existsSync(path.join(tmpDir, 'outbox')), true);

  delete process.env.MAMBA_CUSTOMER_OPS_QUEUE_FILE;
  delete process.env.MAMBA_CUSTOMER_OPS_RUNS_DIR;
  delete process.env.MAMBA_CUSTOMER_OPS_OUTBOX_DIR;
  delete process.env.MAMBA_FACTORY_EVENTS_FILE;
  delete process.env.MAMBA_LIFECYCLE_CONFIG_FILE;
}

async function runGrowthQueueProcessorTest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mamba-growth-'));
  process.env.MAMBA_GROWTH_QUEUE_FILE = path.join(tmpDir, 'growth-queue.json');
  process.env.MAMBA_GROWTH_RUNS_DIR = path.join(tmpDir, 'runs');
  process.env.MAMBA_GROWTH_DRAFTS_DIR = path.join(tmpDir, 'drafts');
  process.env.MAMBA_GROWTH_CONFIG_FILE = path.join(tmpDir, 'growth-config.json');
  process.env.MAMBA_FACTORY_EVENTS_FILE = path.join(tmpDir, 'events.json');
  fs.writeFileSync(process.env.MAMBA_GROWTH_CONFIG_FILE, JSON.stringify({ mode: 'brief_only', autopublishEnabled: false }, null, 2));

  clearModule('../services/automation/growthQueue');
  clearModule('../services/automation/growthExecution');
  clearModule('../services/automation/growthQueueProcessor');
  clearModule('../services/observability/factoryEvents');

  const { setGrowthActionStatus, loadGrowthQueueState } = require('../services/automation/growthQueue');
  const { processQueuedGrowthTasks } = require('../services/automation/growthQueueProcessor');

  const action = {
    date: '2026-03-27',
    slug: 'beta',
    productName: 'Beta',
    action: 'scale',
    priority: 90,
    recommendation: 'Scale twitter threads',
    reasons: ['twitter is strongest'],
    topChannel: { platform: 'twitter', contentType: 'thread', score: 22, conversionRate: 3.2, engagementRate: 6.1 },
    suggestedHooks: ['Pain-first hook'],
    suggestedAngles: ['problem-focused'],
    metrics: { activationRate: 45, repeatRate: 32 }
  };

  setGrowthActionStatus(action, {
    status: 'queued',
    queuedAt: new Date().toISOString(),
    slug: action.slug,
    actionType: action.action,
    action
  });

  const processed = await processQueuedGrowthTasks(1);
  assert.equal(processed.length, 1);
  assert.equal(processed[0].status, 'completed');
  assert.equal(fs.existsSync(processed[0].outputPath), true);

  const state = loadGrowthQueueState();
  const entry = Object.values(state.actions)[0];
  assert.equal(entry.status, 'completed');
  assert.equal(entry.executionResult.mode, 'brief_only');
  assert.equal(typeof entry.nextStep, 'string');

  delete process.env.MAMBA_GROWTH_QUEUE_FILE;
  delete process.env.MAMBA_GROWTH_RUNS_DIR;
  delete process.env.MAMBA_GROWTH_DRAFTS_DIR;
  delete process.env.MAMBA_GROWTH_CONFIG_FILE;
  delete process.env.MAMBA_FACTORY_EVENTS_FILE;
}

module.exports = {
  runCustomerOpsProcessorTest,
  runGrowthQueueProcessorTest
};
