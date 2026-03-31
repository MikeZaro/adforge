const assert = require('node:assert/strict');

const { getPipelineDayState } = require('../services/pipeline/pipelineState');
const { syncLifecycleState, buildStageRequirementSummary, buildVerificationSummary } = require('../services/pipeline/pipelineIntegrity');

function runPipelineLifecycleDefaultsTest() {
  const state = {};
  const dayState = getPipelineDayState(state, '2099-01-11');

  assert.ok(dayState.acquisition);
  assert.ok(dayState.monetization);
  assert.ok(dayState.retention);
  assert.ok(dayState.optimization);
  assert.equal(dayState.optimization.cadence, 'weekly');
}

function runPipelineLifecycleSyncTest() {
  const state = {};
  const dayState = getPipelineDayState(state, '2099-01-12');

  dayState.landingPage.status = 'complete';
  dayState.socialPost.status = 'active';
  dayState.monitor.signups = 7;
  dayState.monitor.qualifiedLeads = 3;
  dayState.deploy.status = 'complete';
  dayState.billing = {
    stripeProductId: 'prod_test',
    stripePriceId: 'price_test',
    activeSubscriptions: 2,
    activeMrr: 198,
    paymentFailures: 1,
    churnRiskUsers: 2,
    dormantUsers: 1,
    lastSubscriptionStatus: 'past_due'
  };
  dayState.iterate.status = 'waiting';
  dayState.iterate.lastIterationDate = '2099-01-05T10:00:00.000Z';

  syncLifecycleState(dayState);

  assert.equal(dayState.acquisition.status, 'active');
  assert.equal(dayState.acquisition.signups, 7);
  assert.equal(dayState.monetization.status, 'active');
  assert.equal(dayState.monetization.activeMrr, 198);
  assert.equal(dayState.retention.status, 'active');
  assert.equal(dayState.retention.cancellationRisk, true);
  assert.equal(dayState.optimization.status, 'scheduled');
  assert.match(dayState.optimization.nextReviewAt || '', /^2099-01-12T10:00:00/);
}

function runStageRequirementSummaryTest() {
  const state = {};
  const dayState = getPipelineDayState(state, '2099-01-15');

  dayState.marketingPlan.status = 'complete';
  dayState.landingPage.status = 'complete';
  dayState.content.status = 'complete';
  dayState.spec.status = 'complete';
  dayState.build.status = 'complete';
  dayState.debug.status = 'complete';
  dayState.deploy.status = 'pending';
  dayState.acquisition.status = 'active';
  dayState.monetization.status = 'ready';
  dayState.retention.status = 'monitoring';
  dayState.optimization.status = 'scheduled';

  const summary = buildStageRequirementSummary(dayState);

  assert.equal(summary.readyCount, 10);
  assert.equal(summary.total, 11);
  assert.ok(summary.blockers.includes('Deploy report or live URL missing'));
}

function runVerificationSummaryTest() {
  const summary = buildVerificationSummary({
    deploy: {
      verificationHistory: [
        { type: 'run', outcome: 'weak' },
        { type: 'result', outcome: 'failed' }
      ],
      verificationResultFile: 'builds/demo/DEPLOY-VERIFY-RESULT.json'
    },
    billing: {
      stripeProductId: 'prod_test',
      stripePriceId: 'price_test',
      activeSubscriptions: 0,
      activeMrr: 0
    }
  });

  assert.equal(summary.deployVerificationStatus, 'failed');
  assert.equal(summary.deployVerificationNeedsAttention, true);
  assert.equal(summary.billingVerificationStatus, 'ready');
  assert.equal(summary.billingVerificationReady, true);
}

module.exports = {
  runPipelineLifecycleDefaultsTest,
  runPipelineLifecycleSyncTest,
  runStageRequirementSummaryTest,
  runVerificationSummaryTest
};
