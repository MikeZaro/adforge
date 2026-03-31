const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { PIPELINE_STATE_FILE } = require('../shared/paths');

function clearModule(modulePath) {
  delete require.cache[require.resolve(modulePath)];
}

function withPipelineState(state, run) {
  const originalExists = fs.existsSync(PIPELINE_STATE_FILE);
  const original = originalExists ? fs.readFileSync(PIPELINE_STATE_FILE, 'utf8') : null;
  fs.writeFileSync(PIPELINE_STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  try {
    return run();
  } finally {
    if (originalExists) {
      fs.writeFileSync(PIPELINE_STATE_FILE, original, 'utf8');
    } else if (fs.existsSync(PIPELINE_STATE_FILE)) {
      fs.unlinkSync(PIPELINE_STATE_FILE);
    }
  }
}

function runExecutionFeedbackLifecycleWritebackTest() {
  clearModule('../services/pipeline/pipelineState');
  clearModule('../services/pipeline/pipelineIntegrity');
  clearModule('../services/automation/executionFeedback');

  const {
    applyGrowthExecutionFeedback,
    applyPricingExecutionFeedback,
    applyCustomerOpsExecutionFeedback
  } = require('../services/automation/executionFeedback');
  const { loadPipelineState } = require('../services/pipeline/pipelineState');

  return withPipelineState({
    '2099-01-21': {
      slug: 'delta',
      topProduct: 'Delta',
      marketingPlan: { status: 'complete' },
      landingPage: { status: 'complete', liveUrl: 'https://delta.example.com' },
      content: { status: 'complete' },
      socialPost: { status: 'pending' },
      monitor: { signups: 0, qualifiedLeads: 0 },
      spec: { status: 'complete', slug: 'delta' },
      build: { status: 'complete' },
      debug: { status: 'complete' },
      deploy: { status: 'complete', liveUrl: 'https://delta.example.com' },
      billing: {
        stripeProductId: 'prod_delta',
        stripePriceId: 'price_delta'
      },
      iterate: { status: 'pending', lastIterationDate: null }
    }
  }, () => {
    applyGrowthExecutionFeedback({
      action: {
        date: '2099-01-21',
        slug: 'delta',
        action: 'seed'
      }
    }, {
      mode: 'draft_content',
      executed: true,
      outputPath: 'automation/growth-drafts/delta.md',
      platformPath: 'automation/growth-drafts/delta.platforms.md',
      summary: 'Drafted growth assets',
      nextStep: 'Review drafts'
    }, 'automation/growth-runs/delta.json');

    applyPricingExecutionFeedback({
      action: {
        date: '2099-01-21',
        slug: 'delta',
        band: 'set_initial',
        mode: 'internal_test',
        targetPrice: 79
      }
    }, {
      applied: false,
      reason: 'metadata_only_mode'
    }, 'automation/pricing-runs/delta.json');

    applyCustomerOpsExecutionFeedback({
      action: {
        date: '2099-01-21',
        slug: 'delta',
        type: 'churn_rescue',
        audience: 'paid_at_risk'
      }
    }, {
      mode: 'email',
      delivered: true,
      recipients: ['user@example.com']
    }, 'automation/customer-ops-runs/delta.json');

    const state = loadPipelineState();
    const dayState = state['2099-01-21'];

    assert.equal(dayState.socialPost.status, 'drafts_ready');
    assert.equal(dayState.acquisition.status, 'active');
    assert.equal(dayState.acquisition.lastExecution.mode, 'draft_content');
    assert.equal(dayState.acquisition.lastExecution.baselineSnapshot.signups, 0);
    assert.equal(Array.isArray(dayState.acquisition.executionHistory), true);
    assert.equal(dayState.acquisition.executionHistory.length, 1);

    assert.equal(dayState.monetization.lastExecution.band, 'set_initial');
    assert.equal(dayState.monetization.lastExecution.baselineSnapshot.activeMrr, 0);
    assert.equal(dayState.billing.pricingTargetPrice, 79);
    assert.equal(Array.isArray(dayState.monetization.executionHistory), true);
    assert.equal(dayState.monetization.executionHistory.length, 1);

    assert.equal(dayState.retention.lastExecution.type, 'churn_rescue');
    assert.equal(dayState.retention.lastExecution.delivered, true);
    assert.equal(dayState.retention.lastExecution.targetMetric, 'churnRiskUsers');
    assert.equal(dayState.billing.lastChurnRescueAt ? typeof dayState.billing.lastChurnRescueAt : null, 'string');
    assert.equal(Array.isArray(dayState.retention.executionHistory), true);
    assert.equal(dayState.retention.executionHistory.length, 1);
    assert.equal(dayState.executionOutcomes.customerOps.stalled, true);
  });
}

module.exports = {
  runExecutionFeedbackLifecycleWritebackTest
};
