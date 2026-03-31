const assert = require('node:assert/strict');

const {
  shouldQueueGrowthAction,
  shouldQueuePricingAction,
  shouldQueueCustomerOpsAction,
  escalateGrowthAction,
  escalatePricingAction,
  escalateCustomerOpsAction
} = require('../services/automation/queueIntelligence');

function runQueueDedupeTest() {
  const growthState = {
    actions: {
      a: { status: 'queued', slug: 'alpha', actionType: 'fix_funnel_first' }
    }
  };
  const pricingState = {
    actions: {
      a: { status: 'processing', slug: 'alpha', action: { band: 'set_initial', slug: 'alpha' } }
    }
  };
  const customerOpsState = {
    actions: {
      a: { status: 'queued', slug: 'alpha', type: 'churn_rescue' }
    }
  };

  assert.equal(shouldQueueGrowthAction(growthState, { slug: 'alpha', action: 'fix_funnel_first' }), false);
  assert.equal(shouldQueuePricingAction(pricingState, { slug: 'alpha', band: 'set_initial' }), false);
  assert.equal(shouldQueueCustomerOpsAction(customerOpsState, { slug: 'alpha', type: 'churn_rescue' }), false);
}

function runQueueEscalationTest() {
  const growthEscalated = escalateGrowthAction(
    { slug: 'alpha', action: 'fix_funnel_first', priority: 80 },
    { history: { alpha: [{ action: 'fix_funnel_first' }, { action: 'fix_funnel_first' }] } }
  );
  assert.equal(growthEscalated.action, 'test');
  assert.equal(growthEscalated.switchedFrom, 'fix_funnel_first');

  const pricingEscalated = escalatePricingAction(
    { slug: 'alpha', band: 'set_initial', reasons: [] },
    { history: { alpha: [{ band: 'set_initial' }, { band: 'set_initial' }] } }
  );
  assert.equal(pricingEscalated.band, 'hold');
  assert.equal(pricingEscalated.switchedFrom, 'set_initial');

  const customerEscalated = escalateCustomerOpsAction(
    { slug: 'alpha', type: 'churn_rescue', audience: 'paid_at_risk' },
    { history: { alpha: [{ type: 'churn_rescue' }, { type: 'churn_rescue' }] } }
  );
  assert.equal(customerEscalated.type, 'support_followup');
  assert.equal(customerEscalated.themeSwitchedFrom, 'churn_rescue');
}

module.exports = {
  runQueueDedupeTest,
  runQueueEscalationTest
};
