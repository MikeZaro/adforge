const assert = require('node:assert/strict');

const { buildPortfolioDecision } = require('../services/automation/portfolioAllocation');

function runPortfolioVerificationFailureTest() {
  const decision = buildPortfolioDecision({
    slug: 'portfolio-verification-failure-test',
    revenueSignal: { count: 3, mrr: 297 },
    qualifiedLeads: 12,
    usage: { activationRate: 44, repeatRate: 36, paidRate: 12 },
    profitability: { status: 'contributing', contribution: 180, margin: 28 },
    growth: { topChannelScore: 18 },
    deployVerificationResult: { status: 'failed' },
    deployVerificationRun: {
      evidence: ['route probe /billing/checkout failed: network error']
    }
  });

  assert.equal(decision.action, 'rescue');
  assert.match(decision.strategyNote || '', /verification failed/i);
  assert.equal(decision.metrics.deployVerificationFailed, true);
}

function runPortfolioVerificationWeakTest() {
  const decision = buildPortfolioDecision({
    slug: 'portfolio-verification-weak-test',
    revenueSignal: { count: 0, mrr: 0 },
    qualifiedLeads: 7,
    usage: { activationRate: 26, repeatRate: 18, paidRate: 0 },
    profitability: { status: 'pre_revenue', contribution: 0, margin: 0 },
    growth: { topChannelScore: 11 },
    deployVerificationRun: {
      evidence: ['spec keyword hits: 1/4']
    }
  });

  assert.equal(decision.action, 'rescue');
  assert.match((decision.reasons || []).join(' | '), /weak live deploy verification/i);
  assert.equal(decision.metrics.deployVerificationWeak, true);
}

module.exports = {
  runPortfolioVerificationFailureTest,
  runPortfolioVerificationWeakTest
};
