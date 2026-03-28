const assert = require('node:assert/strict');

const { buildGrowthAction } = require('../services/automation/growthDecisionEngine');

function runGrowthDecisionScaleTest() {
  const product = {
    slug: 'alpha',
    date: '2026-03-27',
    name: 'Alpha',
    signups: 40,
    qualifiedLeads: 12,
    usage: {
      activationRate: 52,
      repeatRate: 41,
      paidRate: 6
    },
    monitor: {
      uniquePageViews: 220
    }
  };

  const channelScores = {
    channels: [
      {
        platform: 'twitter',
        contentType: 'thread',
        score: 21,
        conversionRate: 3.1,
        engagementRate: 6.2,
        products: ['alpha']
      }
    ]
  };

  const messageBank = {
    hooks: [
      { platform: 'twitter', text: 'Pain-first hook' },
      { platform: 'twitter', text: 'Founder-story hook' }
    ],
    angles: [
      { type: 'problem-focused' },
      { type: 'results-focused' }
    ]
  };

  const result = buildGrowthAction(product, channelScores, messageBank);
  assert.equal(result.action, 'scale');
  assert.equal(result.topChannel.platform, 'twitter');
  assert.equal(result.suggestedHooks.length, 2);
  assert.equal(result.suggestedAngles[0], 'problem-focused');
}

function runGrowthDecisionFunnelTest() {
  const product = {
    slug: 'beta',
    date: '2026-03-27',
    name: 'Beta',
    signups: 25,
    qualifiedLeads: 9,
    usage: {
      activationRate: 18,
      repeatRate: 12,
      paidRate: 2
    },
    monitor: {
      uniquePageViews: 180
    }
  };

  const channelScores = {
    channels: [
      {
        platform: 'reddit',
        contentType: 'post',
        score: 15,
        conversionRate: 1.4,
        engagementRate: 4.8,
        products: ['beta']
      }
    ]
  };

  const result = buildGrowthAction(product, channelScores, { hooks: [], angles: [] });
  assert.equal(result.action, 'fix_funnel_first');
  assert.match(result.recommendation, /improve activation/i);
}

module.exports = {
  runGrowthDecisionScaleTest,
  runGrowthDecisionFunnelTest
};
