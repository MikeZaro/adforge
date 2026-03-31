function readMetricSnapshot(dayState = {}) {
  const monitor = dayState.monitor || {};
  const billing = dayState.billing || {};
  const retention = dayState.retention || {};
  const landingPage = dayState.landingPage || {};
  const socialPost = dayState.socialPost || {};

  return {
    liveLanding: landingPage.status === 'complete',
    channelsReady: ['complete', 'active', 'drafts_ready'].includes(socialPost.status),
    signups: Number(monitor.signups || 0),
    qualifiedLeads: Number(monitor.qualifiedLeads || 0),
    activeSubscriptions: Number(billing.activeSubscriptions || 0),
    activeMrr: Number(billing.activeMrr || 0),
    paymentFailures: Number(billing.paymentFailures || 0),
    supportBacklog: Number(retention.supportBacklog || billing.supportBacklog || 0),
    churnRiskUsers: Number(retention.churnRiskUsers || billing.churnRiskUsers || 0),
    dormantUsers: Number(retention.dormantUsers || billing.dormantUsers || 0)
  };
}

function deltaMetric(before, after, key) {
  return Number(after && after[key] || 0) - Number(before && before[key] || 0);
}

function buildGrowthExecutionOutcome(dayState = {}) {
  const execution = dayState.acquisition && dayState.acquisition.lastExecution;
  if (!execution || !execution.baselineSnapshot) return null;

  const before = execution.baselineSnapshot;
  const after = readMetricSnapshot(dayState);
  const action = execution.action || 'test';
  let improved = false;
  let stalled = false;

  if (action === 'fix_funnel_first') {
    improved = !before.liveLanding && after.liveLanding;
    stalled = !improved;
  } else {
    const signupDelta = deltaMetric(before, after, 'signups');
    const leadDelta = deltaMetric(before, after, 'qualifiedLeads');
    improved = signupDelta > 0 || leadDelta > 0;
    stalled = signupDelta <= 0 && leadDelta <= 0;
  }

  return {
    lane: 'growth',
    action,
    before,
    after,
    deltas: {
      signups: deltaMetric(before, after, 'signups'),
      qualifiedLeads: deltaMetric(before, after, 'qualifiedLeads'),
      liveLanding: Number(!!after.liveLanding) - Number(!!before.liveLanding)
    },
    improved,
    stalled
  };
}

function buildPricingExecutionOutcome(dayState = {}) {
  const execution = dayState.monetization && dayState.monetization.lastExecution;
  if (!execution || !execution.baselineSnapshot) return null;

  const before = execution.baselineSnapshot;
  const after = readMetricSnapshot(dayState);
  const mrrDelta = deltaMetric(before, after, 'activeMrr');
  const subsDelta = deltaMetric(before, after, 'activeSubscriptions');
  const failureDelta = deltaMetric(before, after, 'paymentFailures');
  const billingReadyDelta = Number(!!after.billingReady) - Number(!!before.billingReady);

  const improved = billingReadyDelta > 0 || mrrDelta > 0 || subsDelta > 0 || failureDelta < 0;
  const stalled = !improved && mrrDelta <= 0 && subsDelta <= 0 && failureDelta >= 0;

  return {
    lane: 'pricing',
    band: execution.band || 'hold',
    before,
    after,
    deltas: {
      activeMrr: mrrDelta,
      activeSubscriptions: subsDelta,
      paymentFailures: failureDelta,
      billingReady: billingReadyDelta
    },
    improved,
    stalled
  };
}

function buildCustomerOpsExecutionOutcome(dayState = {}) {
  const execution = dayState.retention && dayState.retention.lastExecution;
  if (!execution || !execution.baselineSnapshot) return null;

  const before = execution.baselineSnapshot;
  const after = readMetricSnapshot(dayState);
  const type = execution.type || 'customer_ops';
  const targetMetric = execution.targetMetric || (
    type === 'dormant_reengagement' ? 'dormantUsers'
      : (type === 'support_followup' ? 'supportBacklog' : 'churnRiskUsers')
  );

  const rawDelta = deltaMetric(before, after, targetMetric);
  const invertMetrics = new Set(['supportBacklog', 'churnRiskUsers', 'dormantUsers', 'paymentFailures']);
  const improved = invertMetrics.has(targetMetric) ? rawDelta < 0 : rawDelta > 0;
  const stalled = !improved && rawDelta >= 0;

  return {
    lane: 'customer_ops',
    type,
    targetMetric,
    before,
    after,
    deltas: {
      [targetMetric]: rawDelta,
      supportBacklog: deltaMetric(before, after, 'supportBacklog'),
      churnRiskUsers: deltaMetric(before, after, 'churnRiskUsers'),
      dormantUsers: deltaMetric(before, after, 'dormantUsers')
    },
    improved,
    stalled
  };
}

function buildLaneExecutionOutcomes(dayState = {}) {
  return {
    growth: buildGrowthExecutionOutcome(dayState),
    pricing: buildPricingExecutionOutcome(dayState),
    customerOps: buildCustomerOpsExecutionOutcome(dayState)
  };
}

module.exports = {
  readMetricSnapshot,
  buildGrowthExecutionOutcome,
  buildPricingExecutionOutcome,
  buildCustomerOpsExecutionOutcome,
  buildLaneExecutionOutcomes
};
