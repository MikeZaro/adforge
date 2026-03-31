const { buildStageRequirementSummary, buildVerificationSummary } = require('../pipeline/pipelineIntegrity');
const { buildLaneExecutionOutcomes } = require('./executionOutcomes');
const { setGrowthActionStatus } = require('./growthQueue');
const { setPricingActionStatus } = require('./pricingQueue');
const { setCustomerOpsStatus, loadCustomerOpsState } = require('./customerOpsQueue');
const { loadGrowthQueueState } = require('./growthQueue');
const { loadPricingQueueState } = require('./pricingQueue');
const {
  shouldQueueGrowthAction,
  shouldQueuePricingAction,
  shouldQueueCustomerOpsAction,
  escalateGrowthAction,
  escalatePricingAction,
  escalateCustomerOpsAction
} = require('./queueIntelligence');

function queueGrowthAction(action) {
  setGrowthActionStatus(action, {
    status: 'queued',
    queuedAt: new Date().toISOString(),
    slug: action.slug,
    actionType: action.action,
    action
  });
}

function queuePricingAction(action) {
  setPricingActionStatus(action, {
    status: 'queued',
    queuedAt: new Date().toISOString(),
    slug: action.slug,
    action
  });
}

function queueCustomerOpsAction(action) {
  setCustomerOpsStatus(action, {
    status: 'queued',
    queuedAt: new Date().toISOString(),
    slug: action.slug,
    type: action.type,
    action
  });
}

function buildAutocloseActions(date, dayState) {
  const slug = dayState.slug || (dayState.spec && dayState.spec.slug) || null;
  if (!slug || dayState.skipped) return [];

  const requirements = buildStageRequirementSummary(dayState);
  const verification = buildVerificationSummary(dayState);
  const actions = [];
  const productName = dayState.topProduct || slug;
  const billing = dayState.billing || {};
  const monitor = dayState.monitor || {};
  const retention = dayState.retention || {};
  const monetization = dayState.monetization || {};
  const acquisition = dayState.acquisition || {};
  const optimization = dayState.optimization || {};
  const executionOutcomes = buildLaneExecutionOutcomes(dayState);
  const landingUrl = dayState.deploy && dayState.deploy.liveUrl
    ? dayState.deploy.liveUrl
    : (dayState.landingPage && dayState.landingPage.liveUrl) || null;

  if (!acquisition.liveLanding && dayState.marketingPlan && dayState.marketingPlan.status === 'complete') {
    const stalledGrowth = executionOutcomes.growth && executionOutcomes.growth.stalled;
    actions.push({
      lane: 'growth',
      action: {
        date,
        slug,
        productName,
        action: stalledGrowth ? 'test' : 'fix_funnel_first',
        priority: 95,
        recommendation: stalledGrowth
          ? 'Growth recovery is stalled after repeated funnel work. Run a fresh acquisition test instead of repeating the same funnel repair.'
          : 'Landing page is not live yet. Finish the acquisition surface before more traffic work.',
        reasons: [
          stalledGrowth ? 'recent growth execution completed without signup or lead movement' : 'marketing plan exists but no live landing page is ready',
          ...requirements.blockers.slice(0, 2)
        ],
        topChannel: { platform: 'landing', contentType: 'page', score: 0, conversionRate: 0, engagementRate: 0 },
        suggestedHooks: [`Launch ${productName} with a live landing page first`],
        suggestedAngles: ['launch-readiness'],
        metrics: { signups: monitor.signups || 0, qualifiedLeads: monitor.qualifiedLeads || 0 },
        landingUrl,
        switchedFrom: stalledGrowth ? 'fix_funnel_first' : null,
        strategyNote: stalledGrowth
          ? 'Recent growth execution finished without visible acquisition movement, so the factory is switching from funnel repair to a fresh test lane.'
          : ''
      }
    });
  } else if (acquisition.liveLanding && (monitor.signups || 0) === 0 && dayState.content && dayState.content.status === 'complete') {
    const stalledGrowth = executionOutcomes.growth && executionOutcomes.growth.stalled;
    actions.push({
      lane: 'growth',
      action: {
        date,
        slug,
        productName,
        action: stalledGrowth ? 'fix_funnel_first' : 'seed',
        priority: 80,
        recommendation: stalledGrowth
          ? 'Distribution completed without new signups. Switch back to funnel repair before repeating seeding.'
          : 'Seed first distribution because the product is live but has no signup signal yet.',
        reasons: [stalledGrowth ? 'recent growth execution completed without signup movement' : 'landing/content are ready but signups are still zero'],
        topChannel: { platform: 'social', contentType: 'launch_posts', score: 0, conversionRate: 0, engagementRate: 0 },
        suggestedHooks: [`Why ${productName} exists`],
        suggestedAngles: ['problem-first'],
        metrics: { signups: 0, qualifiedLeads: monitor.qualifiedLeads || 0 },
        landingUrl,
        switchedFrom: stalledGrowth ? 'seed' : null,
        strategyNote: stalledGrowth
          ? 'Recent growth execution finished without visible acquisition movement, so the factory is switching away from repeated seeding.'
          : ''
      }
    });
  }

  if (dayState.deploy && dayState.deploy.status === 'complete' && !verification.billingVerificationReady) {
    const stalledPricing = executionOutcomes.pricing && executionOutcomes.pricing.stalled;
    actions.push({
      lane: 'pricing',
      action: {
        date,
        slug,
        name: productName,
        band: stalledPricing ? 'hold' : 'set_initial',
        mode: 'metadata_only',
        confidence: 'medium',
        currentPrice: billing.monthlyPrice || null,
        targetPrice: billing.monthlyPrice || 99,
        reasons: [stalledPricing ? 'recent pricing execution completed without monetization movement' : 'product is deployed but billing product/price is not ready'],
        strategyNote: stalledPricing
          ? 'Autoclose switched pricing into hold because recent pricing execution completed without visible monetization improvement.'
          : 'Autoclose queued initial monetization setup because this product shipped without a ready billing offer.',
        switchedFrom: stalledPricing ? 'set_initial' : null
      }
    });
  }

  if (dayState.deploy && dayState.deploy.status === 'complete' && verification.deployVerificationNeedsAttention) {
    actions.push({
      lane: 'optimization',
      action: {
        date,
        slug,
        productName,
        recommendation: verification.deployVerificationStatus === 'missing'
          ? 'Run deploy verification because the product is shipped but has not been verified live yet.'
          : `Deploy verification is ${verification.deployVerificationStatus}. Re-enter product review and repair before more scale or monetization work.`
      }
    });
  }

  const retentionAudienceCount = Math.max(
    Number(retention.churnRiskUsers || 0),
    Number(retention.dormantUsers || 0),
    Number(billing.paymentFailures || 0)
  );
  if (dayState.deploy && dayState.deploy.status === 'complete' && retention.status === 'active' && retentionAudienceCount > 0) {
    const stalledCustomerOps = executionOutcomes.customerOps && executionOutcomes.customerOps.stalled;
    const defaultType = retention.churnRiskUsers > 0 || (billing.paymentFailures || 0) > 0 ? 'churn_rescue' : 'dormant_reengagement';
    actions.push({
      lane: 'customer_ops',
      action: {
        date,
        slug,
        productName,
        type: stalledCustomerOps
          ? (defaultType === 'churn_rescue' ? 'support_followup' : 'churn_rescue')
          : defaultType,
        audience: stalledCustomerOps
          ? (defaultType === 'churn_rescue' ? 'open_support_threads' : 'paid_at_risk')
          : (defaultType === 'churn_rescue' ? 'paid_at_risk' : 'dormant_users'),
        priority: 'high',
        count: retentionAudienceCount,
        title: defaultType === 'churn_rescue' ? 'Autoclose churn-risk gap' : 'Autoclose dormant-user gap',
        reason: 'Retention risk is visible in lifecycle state and should be handled automatically.',
        recommendation: stalledCustomerOps
          ? 'Recent retention execution completed without recovery. Switch playbooks instead of repeating the same outreach.'
          : 'Queue lifecycle outreach immediately instead of waiting for manual review.',
        themeSwitchedFrom: stalledCustomerOps ? defaultType : null,
        strategyNote: stalledCustomerOps
          ? 'Recent customer-ops execution completed without visible retention recovery, so the factory is switching playbooks.'
          : '',
        draft: null
      }
    });
  }

  if (dayState.deploy && dayState.deploy.status === 'complete' && optimization.status === 'pending' && dayState.iterate && dayState.iterate.status === 'pending') {
    actions.push({
      lane: 'optimization',
      action: {
        date,
        slug,
        productName,
        recommendation: 'Re-arm weekly optimization because the product is deployed but no iteration cadence is scheduled yet.'
      }
    });
  }

  return actions;
}

function applyAutocloseActions(date, dayState) {
  const actions = buildAutocloseActions(date, dayState);
  const queued = [];
  const growthState = loadGrowthQueueState();
  const pricingState = loadPricingQueueState();
  const customerOpsState = loadCustomerOpsState();

  for (const item of actions) {
    if (item.lane === 'growth') {
      const escalated = escalateGrowthAction(item.action, growthState);
      if (!shouldQueueGrowthAction(growthState, escalated)) continue;
      queueGrowthAction(escalated);
      queued.push({ lane: 'growth', type: escalated.action, slug: escalated.slug });
    } else if (item.lane === 'pricing') {
      const escalated = escalatePricingAction(item.action, pricingState);
      if (!shouldQueuePricingAction(pricingState, escalated)) continue;
      queuePricingAction(escalated);
      queued.push({ lane: 'pricing', type: escalated.band, slug: escalated.slug });
    } else if (item.lane === 'customer_ops') {
      const escalated = escalateCustomerOpsAction(item.action, customerOpsState);
      if (!shouldQueueCustomerOpsAction(customerOpsState, escalated)) continue;
      queueCustomerOpsAction(escalated);
      queued.push({ lane: 'customer_ops', type: escalated.type, slug: escalated.slug });
    } else if (item.lane === 'optimization') {
      dayState.iterate.status = 'review_next';
      dayState.optimization.status = 'scheduled';
      dayState.optimization.lastReviewedAt = dayState.optimization.lastReviewedAt || new Date().toISOString();
      queued.push({ lane: 'optimization', type: 'review_next', slug: item.action.slug });
    }
  }

  return queued;
}

module.exports = {
  buildAutocloseActions,
  applyAutocloseActions
};
