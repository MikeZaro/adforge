const assert = require('node:assert/strict');

const { computeValidationMaturity, evaluatePromotion } = require('../services/pipeline/pipelineService');

function runValidationMaturityBootstrapTest() {
  const maturity = computeValidationMaturity({}, {
    validationWindowDays: 14,
    promotionScoreThreshold: 40,
    promotionMinHardMins: 2,
    validationMaturity: {
      mode: 'adaptive',
      bootstrapUntilBuilt: 3,
      learningUntilBuilt: 8,
      bootstrap: { promotionScoreThreshold: 18, promotionMinHardMins: 1, validationWindowDays: 7, minSignups: 3, minConversionRate: 0.03, minHighIntentResponses: 1, minQualifiedLeads: 1 },
      learning: { promotionScoreThreshold: 28, promotionMinHardMins: 2, validationWindowDays: 10, minSignups: 6, minConversionRate: 0.04, minHighIntentResponses: 2, minQualifiedLeads: 1 },
      scale: { promotionScoreThreshold: 40, promotionMinHardMins: 2, validationWindowDays: 14, minSignups: 10, minConversionRate: 0.05, minHighIntentResponses: 3, minQualifiedLeads: 2 }
    }
  });

  assert.equal(maturity.stage, 'bootstrap');
  assert.equal(maturity.promotionScoreThreshold, 18);
  assert.equal(maturity.promotionMinHardMins, 1);
  assert.equal(maturity.minSignups, 3);
  assert.equal(maturity.minHighIntentResponses, 1);
}

function runValidationMaturityScaleTest() {
  const state = {
    a: { build: { status: 'complete' }, deploy: { status: 'complete' }, billing: { activeSubscriptions: 1 } },
    b: { build: { status: 'complete' }, deploy: { status: 'complete' }, billing: { activeSubscriptions: 1 } },
    c: { build: { status: 'complete' }, deploy: { status: 'complete' }, billing: { activeSubscriptions: 0 } },
    d: { build: { status: 'complete' } },
    e: { build: { status: 'complete' } },
    f: { build: { status: 'complete' } },
    g: { build: { status: 'complete' } },
    h: { build: { status: 'complete' } }
  };
  const maturity = computeValidationMaturity(state, {
    validationWindowDays: 14,
    promotionScoreThreshold: 40,
    promotionMinHardMins: 2,
    validationMaturity: {
      mode: 'adaptive',
      bootstrapUntilBuilt: 3,
      learningUntilBuilt: 8,
      bootstrap: { promotionScoreThreshold: 18, promotionMinHardMins: 1, validationWindowDays: 7, minSignups: 3, minConversionRate: 0.03, minHighIntentResponses: 1, minQualifiedLeads: 1 },
      learning: { promotionScoreThreshold: 28, promotionMinHardMins: 2, validationWindowDays: 10, minSignups: 6, minConversionRate: 0.04, minHighIntentResponses: 2, minQualifiedLeads: 1 },
      scale: { promotionScoreThreshold: 40, promotionMinHardMins: 2, validationWindowDays: 14, minSignups: 10, minConversionRate: 0.05, minHighIntentResponses: 3, minQualifiedLeads: 2 }
    }
  });

  assert.equal(maturity.stage, 'scale');
  assert.equal(maturity.promotionScoreThreshold, 40);
}

function runValidationPromotionBootstrapTest() {
  const state = {};
  const dayState = {
    monitor: {
      demandScore: 22,
      signups: 3,
      conversionRate: 0.06,
      repliesOrClicks: 1,
      qualifiedLeads: 1
    },
    funnelStageChangedAt: new Date().toISOString()
  };

  const decision = evaluatePromotion(dayState, state);
  assert.equal(decision, 'promote');
}

module.exports = {
  runValidationMaturityBootstrapTest,
  runValidationMaturityScaleTest,
  runValidationPromotionBootstrapTest
};
