const { loadPipelineState, savePipelineState, getPipelineDayState } = require('../pipeline/pipelineState');
const { ensureLifecycleState, syncLifecycleState } = require('../pipeline/pipelineIntegrity');
const { readMetricSnapshot, buildLaneExecutionOutcomes } = require('./executionOutcomes');

function resolveDayState(state, action = {}) {
  if (!action || !action.slug) return null;

  if (action.date) {
    const dayState = getPipelineDayState(state, action.date);
    if (dayState && (dayState.slug === action.slug || (dayState.spec && dayState.spec.slug === action.slug))) {
      return { date: action.date, dayState };
    }
  }

  const match = Object.entries(state)
    .filter(([, dayState]) => dayState && (dayState.slug === action.slug || (dayState.spec && dayState.spec.slug === action.slug)))
    .sort((a, b) => b[0].localeCompare(a[0]))[0];

  if (!match) return null;
  return { date: match[0], dayState: match[1] };
}

function appendHistory(list, entry, limit = 10) {
  const history = Array.isArray(list) ? list.slice(-(limit - 1)) : [];
  history.push({
    at: new Date().toISOString(),
    ...entry
  });
  return history;
}

function applyGrowthExecutionFeedback(task, executionResult, outputPath) {
  const action = (task && task.action) || {};
  const state = loadPipelineState();
  const resolved = resolveDayState(state, action);
  if (!resolved) return null;

  const { date, dayState } = resolved;
  ensureLifecycleState(dayState);
  const mode = executionResult && executionResult.mode ? executionResult.mode : 'brief_only';
  const executed = !!(executionResult && executionResult.executed);
  const published = !!(executionResult && executionResult.publishResult && executionResult.publishResult.published);
  const baselineSnapshot = readMetricSnapshot(dayState);

  dayState.acquisition.lastExecution = {
    lane: 'growth',
    action: action.action || null,
    mode,
    executed,
    published,
    baselineSnapshot,
    outputPath: outputPath || null,
    summary: (executionResult && executionResult.summary) || null,
    nextStep: (executionResult && executionResult.nextStep) || null
  };
  dayState.acquisition.executionHistory = appendHistory(dayState.acquisition.executionHistory, {
    lane: 'growth',
    action: action.action || null,
    mode,
    executed,
    published
  });

  if (mode === 'publish_if_enabled' && published) {
    dayState.socialPost = {
      ...(dayState.socialPost || {}),
      status: 'active',
      lastPublishedAt: new Date().toISOString(),
      lastPublishMode: mode
    };
  } else if (mode === 'draft_content' && executed) {
    dayState.socialPost = {
      ...(dayState.socialPost || {}),
      status: dayState.socialPost && dayState.socialPost.status === 'active' ? 'active' : 'drafts_ready',
      draftPath: executionResult.platformPath || executionResult.outputPath || outputPath || null,
      lastDraftedAt: new Date().toISOString()
    };
  }

  syncLifecycleState(dayState);
  dayState.executionOutcomes = buildLaneExecutionOutcomes(dayState);
  savePipelineState(state);
  return { date, slug: action.slug };
}

function applyPricingExecutionFeedback(task, applyResult, outputPath) {
  const action = (task && task.action) || {};
  const state = loadPipelineState();
  const resolved = resolveDayState(state, action);
  if (!resolved) return null;

  const { date, dayState } = resolved;
  ensureLifecycleState(dayState);
  const baselineSnapshot = {
    ...readMetricSnapshot(dayState),
    billingReady: !!((dayState.billing || {}).stripeProductId && (dayState.billing || {}).stripePriceId)
  };
  dayState.monetization.lastExecution = {
    lane: 'pricing',
    band: action.band || null,
    targetPrice: action.targetPrice || null,
    mode: action.mode || 'metadata_only',
    applied: !!(applyResult && applyResult.applied),
    baselineSnapshot,
    outputPath: outputPath || null,
    reason: applyResult && applyResult.reason ? applyResult.reason : null
  };
  dayState.monetization.executionHistory = appendHistory(dayState.monetization.executionHistory, {
    lane: 'pricing',
    band: action.band || null,
    targetPrice: action.targetPrice || null,
    applied: !!(applyResult && applyResult.applied),
    reason: applyResult && applyResult.reason ? applyResult.reason : null
  });

  if (!dayState.billing) dayState.billing = {};
  dayState.billing.pricingLastRunAt = new Date().toISOString();
  dayState.billing.pricingLastRunFile = outputPath || null;
  if (action.targetPrice) {
    dayState.billing.pricingTargetPrice = Number(action.targetPrice);
  }

  syncLifecycleState(dayState);
  dayState.executionOutcomes = buildLaneExecutionOutcomes(dayState);
  savePipelineState(state);
  return { date, slug: action.slug };
}

function applyCustomerOpsExecutionFeedback(task, delivery, outputPath) {
  const action = (task && task.action) || {};
  const state = loadPipelineState();
  const resolved = resolveDayState(state, action);
  if (!resolved) return null;

  const { date, dayState } = resolved;
  ensureLifecycleState(dayState);
  const delivered = !!(delivery && delivery.delivered);
  const recipientCount = Array.isArray(delivery && delivery.recipients) ? delivery.recipients.length : 0;
  const baselineSnapshot = readMetricSnapshot(dayState);
  const targetMetric = action.type === 'dormant_reengagement'
    ? 'dormantUsers'
    : (action.type === 'support_followup' ? 'supportBacklog' : 'churnRiskUsers');

  dayState.retention.lastExecution = {
    lane: 'customer_ops',
    type: action.type || null,
    audience: action.audience || null,
    deliveryMode: (delivery && delivery.mode) || null,
    delivered,
    recipientCount,
    targetMetric,
    baselineSnapshot,
    outputPath: outputPath || null,
    reason: delivery && delivery.reason ? delivery.reason : null
  };
  dayState.retention.executionHistory = appendHistory(dayState.retention.executionHistory, {
    lane: 'customer_ops',
    type: action.type || null,
    audience: action.audience || null,
    delivered,
    recipientCount
  });
  dayState.retention.lastCustomerOpsAt = new Date().toISOString();

  if (action.type === 'churn_rescue' && dayState.billing) {
    dayState.billing.lastChurnRescueAt = new Date().toISOString();
  }

  syncLifecycleState(dayState);
  dayState.executionOutcomes = buildLaneExecutionOutcomes(dayState);
  savePipelineState(state);
  return { date, slug: action.slug };
}

module.exports = {
  applyGrowthExecutionFeedback,
  applyPricingExecutionFeedback,
  applyCustomerOpsExecutionFeedback
};
