const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

function clearModule(modulePath) {
  delete require.cache[require.resolve(modulePath)];
}

function runBuildAutocloseActionsTest() {
  const { buildAutocloseActions } = require('../services/automation/factoryAutoclose');

  const dayState = {
    slug: 'alpha',
    topProduct: 'Alpha',
    marketingPlan: { status: 'complete' },
    landingPage: { status: 'pending', liveUrl: null },
    content: { status: 'complete' },
    monitor: { signups: 0, qualifiedLeads: 0 },
    deploy: { status: 'complete', liveUrl: 'https://alpha.example.com' },
    billing: {},
    monetization: { status: 'pending', billingReady: false },
    retention: { status: 'active', churnRiskUsers: 2, dormantUsers: 0 },
    optimization: { status: 'pending' },
    iterate: { status: 'pending' }
  };

  const actions = buildAutocloseActions('2099-01-16', dayState);
  const lanes = actions.map((item) => item.lane);

  assert.ok(lanes.includes('growth'));
  assert.ok(lanes.includes('pricing'));
  assert.ok(lanes.includes('customer_ops'));
  assert.ok(lanes.includes('optimization'));
}

function runDeployVerificationAutocloseTest() {
  const { buildAutocloseActions } = require('../services/automation/factoryAutoclose');

  const dayState = {
    slug: 'gamma',
    topProduct: 'Gamma',
    marketingPlan: { status: 'complete' },
    landingPage: { status: 'complete', liveUrl: '/products/gamma' },
    content: { status: 'complete' },
    monitor: { signups: 3, qualifiedLeads: 1 },
    deploy: {
      status: 'complete',
      liveUrl: 'https://gamma.example.com',
      verificationHistory: [
        { type: 'result', outcome: 'failed' }
      ],
      verificationResultFile: 'builds/gamma/DEPLOY-VERIFY-RESULT.json'
    },
    monetization: { status: 'pending', billingReady: false },
    billing: {},
    retention: { status: 'monitoring', churnRiskUsers: 0, dormantUsers: 0 },
    optimization: { status: 'pending' },
    iterate: { status: 'pending' }
  };

  const actions = buildAutocloseActions('2099-01-16', dayState);
  const optimizationActions = actions.filter((item) => item.lane === 'optimization');

  assert.ok(optimizationActions.length >= 1);
  assert.match(optimizationActions[0].action.recommendation || '', /deploy verification is failed/i);
}

function runApplyAutocloseActionsQueuesTest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mamba-autoclose-'));
  process.env.MAMBA_GROWTH_QUEUE_FILE = path.join(tmpDir, 'growth-queue.json');
  process.env.MAMBA_PRICING_QUEUE_FILE = path.join(tmpDir, 'pricing-queue.json');
  process.env.MAMBA_CUSTOMER_OPS_QUEUE_FILE = path.join(tmpDir, 'customer-ops-queue.json');

  clearModule('../services/automation/growthQueue');
  clearModule('../services/automation/pricingQueue');
  clearModule('../services/automation/customerOpsQueue');
  clearModule('../services/automation/factoryAutoclose');

  const { loadGrowthQueueState } = require('../services/automation/growthQueue');
  const { loadPricingQueueState } = require('../services/automation/pricingQueue');
  const { loadCustomerOpsState } = require('../services/automation/customerOpsQueue');
  const { applyAutocloseActions } = require('../services/automation/factoryAutoclose');

  const dayState = {
    slug: 'beta',
    topProduct: 'Beta',
    marketingPlan: { status: 'complete' },
    landingPage: { status: 'pending', liveUrl: null },
    content: { status: 'complete' },
    monitor: { signups: 0, qualifiedLeads: 0 },
    deploy: { status: 'complete', liveUrl: 'https://beta.example.com' },
    monetization: { status: 'pending', billingReady: false },
    billing: {},
    retention: { status: 'active', churnRiskUsers: 1, dormantUsers: 0 },
    optimization: { status: 'pending', lastReviewedAt: null },
    iterate: { status: 'pending' }
  };

  const queued = applyAutocloseActions('2099-01-17', dayState);

  const growthState = loadGrowthQueueState();
  const pricingState = loadPricingQueueState();
  const customerOpsState = loadCustomerOpsState();

  assert.ok(Object.keys(growthState.actions).length >= 1);
  assert.ok(Object.keys(pricingState.actions).length >= 1);
  assert.ok(Object.keys(customerOpsState.actions).length >= 1);
  assert.ok(queued.some((item) => item.lane === 'optimization'));
  assert.equal(dayState.iterate.status, 'review_next');
  assert.equal(dayState.optimization.status, 'scheduled');

  delete process.env.MAMBA_GROWTH_QUEUE_FILE;
  delete process.env.MAMBA_PRICING_QUEUE_FILE;
  delete process.env.MAMBA_CUSTOMER_OPS_QUEUE_FILE;
}

function runAutocloseDedupeAndEscalationTest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mamba-autoclose-dedupe-'));
  process.env.MAMBA_GROWTH_QUEUE_FILE = path.join(tmpDir, 'growth-queue.json');
  process.env.MAMBA_PRICING_QUEUE_FILE = path.join(tmpDir, 'pricing-queue.json');
  process.env.MAMBA_CUSTOMER_OPS_QUEUE_FILE = path.join(tmpDir, 'customer-ops-queue.json');

  clearModule('../services/automation/growthQueue');
  clearModule('../services/automation/pricingQueue');
  clearModule('../services/automation/customerOpsQueue');
  clearModule('../services/automation/factoryAutoclose');

  const { setGrowthActionStatus, loadGrowthQueueState } = require('../services/automation/growthQueue');
  const { setPricingActionStatus, loadPricingQueueState } = require('../services/automation/pricingQueue');
  const { setCustomerOpsStatus, loadCustomerOpsState } = require('../services/automation/customerOpsQueue');
  const { applyAutocloseActions } = require('../services/automation/factoryAutoclose');

  setGrowthActionStatus({ date: '2099-01-18', slug: 'dup', action: 'fix_funnel_first' }, {
    status: 'queued',
    slug: 'dup',
    actionType: 'fix_funnel_first',
    action: { date: '2099-01-18', slug: 'dup', action: 'fix_funnel_first' }
  });
  const pricingSeedA = { date: '2099-01-18', slug: 'dup', band: 'set_initial', targetPrice: 99 };
  const pricingSeedB = { date: '2099-01-19', slug: 'dup', band: 'set_initial', targetPrice: 99 };
  setPricingActionStatus(pricingSeedA, { status: 'queued', slug: 'dup', action: pricingSeedA });
  setPricingActionStatus(pricingSeedA, { status: 'completed', slug: 'dup', action: pricingSeedA });
  setPricingActionStatus(pricingSeedB, { status: 'queued', slug: 'dup', action: pricingSeedB });
  setPricingActionStatus(pricingSeedB, { status: 'completed', slug: 'dup', action: pricingSeedB });

  const opsSeedA = { date: '2099-01-18', slug: 'dup', type: 'churn_rescue', audience: 'paid_at_risk' };
  const opsSeedB = { date: '2099-01-19', slug: 'dup', type: 'churn_rescue', audience: 'paid_at_risk' };
  setCustomerOpsStatus(opsSeedA, { status: 'queued', slug: 'dup', type: 'churn_rescue', action: opsSeedA });
  setCustomerOpsStatus(opsSeedA, { status: 'completed', slug: 'dup', type: 'churn_rescue', action: opsSeedA });
  setCustomerOpsStatus(opsSeedB, { status: 'queued', slug: 'dup', type: 'churn_rescue', action: opsSeedB });
  setCustomerOpsStatus(opsSeedB, { status: 'completed', slug: 'dup', type: 'churn_rescue', action: opsSeedB });

  const dayState = {
    slug: 'dup',
    topProduct: 'Dup',
    marketingPlan: { status: 'complete' },
    landingPage: { status: 'pending', liveUrl: null },
    content: { status: 'complete' },
    monitor: { signups: 0, qualifiedLeads: 0 },
    deploy: { status: 'complete', liveUrl: 'https://dup.example.com' },
    monetization: { status: 'pending', billingReady: false },
    billing: {},
    retention: { status: 'active', churnRiskUsers: 1, dormantUsers: 0 },
    optimization: { status: 'pending', lastReviewedAt: null },
    iterate: { status: 'pending' }
  };

  const queued = applyAutocloseActions('2099-01-20', dayState);

  const growthState = loadGrowthQueueState();
  const pricingState = loadPricingQueueState();
  const customerOpsState = loadCustomerOpsState();

  assert.equal(queued.some((item) => item.lane === 'growth'), false);
  assert.ok(queued.some((item) => item.lane === 'pricing' && item.type === 'hold'));
  assert.ok(queued.some((item) => item.lane === 'customer_ops' && item.type === 'support_followup'));
  assert.ok((pricingState.history.dup || []).some((entry) => entry.band === 'hold'));
  assert.ok((customerOpsState.history.dup || []).some((entry) => entry.type === 'support_followup'));
  assert.ok(Object.values(growthState.actions).some((task) => task.actionType === 'fix_funnel_first'));

  delete process.env.MAMBA_GROWTH_QUEUE_FILE;
  delete process.env.MAMBA_PRICING_QUEUE_FILE;
  delete process.env.MAMBA_CUSTOMER_OPS_QUEUE_FILE;
}

module.exports = {
  runBuildAutocloseActionsTest,
  runDeployVerificationAutocloseTest,
  runApplyAutocloseActionsQueuesTest,
  runAutocloseDedupeAndEscalationTest
};
