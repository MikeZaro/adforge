const assert = require('node:assert/strict');

function runExecutionOutcomesStallTest() {
  const { buildLaneExecutionOutcomes } = require('../services/automation/executionOutcomes');

  const dayState = {
    monitor: { signups: 0, qualifiedLeads: 0 },
    landingPage: { status: 'complete' },
    socialPost: { status: 'drafts_ready' },
    billing: { activeSubscriptions: 0, activeMrr: 0, paymentFailures: 1 },
    retention: { supportBacklog: 3, churnRiskUsers: 2, dormantUsers: 1 },
    acquisition: {
      lastExecution: {
        action: 'seed',
        baselineSnapshot: { signups: 0, qualifiedLeads: 0, liveLanding: true }
      }
    },
    monetization: {
      lastExecution: {
        band: 'set_initial',
        baselineSnapshot: { activeSubscriptions: 0, activeMrr: 0, paymentFailures: 1, billingReady: false }
      }
    },
    retention: {
      supportBacklog: 3,
      churnRiskUsers: 2,
      dormantUsers: 1,
      lastExecution: {
        type: 'churn_rescue',
        targetMetric: 'churnRiskUsers',
        baselineSnapshot: { churnRiskUsers: 2, dormantUsers: 1, supportBacklog: 3 }
      }
    }
  };

  const outcomes = buildLaneExecutionOutcomes(dayState);
  assert.equal(outcomes.growth.stalled, true);
  assert.equal(outcomes.pricing.stalled, true);
  assert.equal(outcomes.customerOps.stalled, true);
}

function runAutocloseUsesStalledOutcomesTest() {
  const { buildAutocloseActions } = require('../services/automation/factoryAutoclose');

  const dayState = {
    slug: 'epsilon',
    topProduct: 'Epsilon',
    marketingPlan: { status: 'complete' },
    landingPage: { status: 'pending', liveUrl: null },
    content: { status: 'complete' },
    monitor: { signups: 0, qualifiedLeads: 0 },
    deploy: { status: 'complete', liveUrl: 'https://epsilon.example.com' },
    billing: { paymentFailures: 1 },
    retention: {
      status: 'active',
      churnRiskUsers: 2,
      dormantUsers: 0,
      lastExecution: {
        type: 'churn_rescue',
        targetMetric: 'churnRiskUsers',
        baselineSnapshot: { churnRiskUsers: 2, dormantUsers: 0, supportBacklog: 0 }
      }
    },
    monetization: {
      status: 'pending',
      billingReady: false,
      lastExecution: {
        band: 'set_initial',
        baselineSnapshot: { activeSubscriptions: 0, activeMrr: 0, paymentFailures: 1, billingReady: false }
      }
    },
    acquisition: {
      status: 'pending',
      liveLanding: false,
      lastExecution: {
        action: 'fix_funnel_first',
        baselineSnapshot: { signups: 0, qualifiedLeads: 0, liveLanding: false }
      }
    },
    optimization: { status: 'pending' },
    iterate: { status: 'pending' }
  };

  const actions = buildAutocloseActions('2099-01-22', dayState);
  const growth = actions.find((item) => item.lane === 'growth');
  const pricing = actions.find((item) => item.lane === 'pricing');
  const customerOps = actions.find((item) => item.lane === 'customer_ops');

  assert.equal(growth.action.action, 'test');
  assert.equal(pricing.action.band, 'hold');
  assert.equal(customerOps.action.type, 'support_followup');
}

module.exports = {
  runExecutionOutcomesStallTest,
  runAutocloseUsesStalledOutcomesTest
};
