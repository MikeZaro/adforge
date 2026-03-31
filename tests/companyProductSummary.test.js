const assert = require('node:assert/strict');

const { buildStageRequirementSummary, buildVerificationSummary } = require('../services/pipeline/pipelineIntegrity');
const { __test } = require('../dashboard/routes/company');

function runCompanyProductSummarySignalTest() {
  const day = {
    marketingPlan: { status: 'complete' },
    landingPage: { status: 'complete', liveUrl: '/products/demo' },
    content: { status: 'complete' },
    spec: { status: 'complete' },
    build: { status: 'complete' },
    debug: { status: 'complete' },
    deploy: {
      status: 'complete',
      verificationHistory: [{ type: 'result', outcome: 'weak' }],
      verificationRunFile: 'builds/demo/DEPLOY-VERIFY-RUN.json'
    },
    acquisition: { status: 'active', liveLanding: true },
    monetization: { status: 'ready', billingReady: true },
    retention: { status: 'active', churnRiskUsers: 1 },
    optimization: { status: 'scheduled' },
    billing: { stripeProductId: 'prod_demo', stripePriceId: 'price_demo' }
  };

  const stageRequirements = buildStageRequirementSummary(day);
  const verification = buildVerificationSummary(day);
  const automationState = {
    growthHistory: [{ action: 'fix_funnel_first', switchedFrom: null }],
    customerOpsHistory: [{ type: 'churn_rescue', switchedFrom: null }],
    pricingHistory: [{ band: 'set_initial', switchedFrom: null }],
    latestGrowthTask: { status: 'queued' },
    latestCustomerOpsTask: { status: 'completed' },
    latestPricingTask: { status: 'queued' }
  };

  assert.equal(stageRequirements.total >= 11, true);
  assert.equal(stageRequirements.blockers.includes('Deploy report or live URL missing'), false);
  assert.equal(verification.deployVerificationStatus, 'weak');
  assert.equal(verification.billingVerificationStatus, 'ready');
  assert.equal(automationState.latestGrowthTask.status, 'queued');
  assert.equal(automationState.customerOpsHistory[0].type, 'churn_rescue');
}

function runExecutionOutcomeSummaryTest() {
  const summary = __test.buildExecutionOutcomeSummary({
    growth: { improved: false, stalled: true, action: 'seed', deltas: { signups: 0, qualifiedLeads: 0 } },
    pricing: { improved: true, stalled: false, band: 'set_initial', deltas: { activeMrr: 120, activeSubscriptions: 1 } },
    customerOps: { improved: false, stalled: false, type: 'churn_rescue', targetMetric: 'churnRiskUsers', deltas: { churnRiskUsers: 1 } }
  });

  assert.equal(summary.length, 3);
  assert.equal(summary[0].lane, 'growth');
  assert.equal(summary[0].status, 'stalled');
  assert.equal(summary[1].status, 'improved');
  assert.equal(summary[1].deltaLabel, 'active mrr +120');
  assert.equal(summary[2].status, 'slipping');
}

module.exports = {
  runCompanyProductSummarySignalTest,
  runExecutionOutcomeSummaryTest
};
