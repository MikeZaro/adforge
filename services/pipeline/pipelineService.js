const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

const { BASE_DIR } = require('../../shared/config');
const { parseTopPainPoint, parseResearchBrief, generateProductBrief } = require('../../shared/parseUtils');
const { writeFactoryHandoffArtifact } = require('../../shared/factoryHandoff');
const { activeAgents, updateAgentStatus } = require('../agents/agentState');
const { spawnAgent } = require('../agents/agentService');
const { loadPipelineState, savePipelineState, getPipelineDayState, setLastPipelineCheck, getBatchKey, getBatchKeysForDate } = require('./pipelineState');
const { reconcileArtifactState, reconcilePipelineState, syncLifecycleState } = require('./pipelineIntegrity');
const { checkAndSpawnResearch, checkAndSpawnSpec, checkAndSpawnBuildAndResearch, checkAndSpawnDebug, checkAndSpawnMarketing, checkAndSpawnLandingPage, checkAndSpawnContent, checkAndSpawnDeploy, checkAndSpawnIterate } = require('./stepHandlers');
const { checkAndPostSocial } = require('./social');
const { checkAndIterateContent } = require('./contentIterator');
const { checkForTimeouts } = require('./timeouts');
const { computeDemandScore, evaluateHardMinimums, computeQualifiedLeads } = require('./demandScoring');
const { normalizeWaitlistData } = require('../integrations/waitlistService');
const { getFeedbackSummary } = require('../feedback/feedbackStore');
const { loadChannelScores } = require('./channelScoring');
const { listSubscriptions, summarizeSubscriptionsByProduct } = require('../integrations/stripeService');
const { aggregateProductUsageBySlug } = require('../analytics/productUsageAnalytics');
const { loadProxyUsageCostsByProduct } = require('../analytics/costIntelligence');
const { loadCustomerOpsState } = require('../automation/customerOpsQueue');
const { buildPortfolioDecision } = require('../automation/portfolioAllocation');
const { loadProductBriefPricing, buildPricingRecommendation, buildPricingImpact } = require('../pricing/pricingIntelligence');
const { applyAutocloseActions } = require('../automation/factoryAutoclose');

const WAITLIST_DIR = path.join(BASE_DIR, 'products', 'waitlists');
const SUPPORT_DIR = path.join(BASE_DIR, 'dashboard', 'support');

function syncFactoryHandoffPacket({ date, slug, rank = 0, dayState, researchBrief }) {
  if (!date || !slug || !researchBrief) return null;

  const productDir = path.join(BASE_DIR, 'products', `${date}-${slug}`);
  const productBriefPath = path.join(productDir, 'PRODUCT-BRIEF.md');
  const specPath = path.join(BASE_DIR, 'mvp', `${date}-spec.md`);
  const buildContractPath = path.join(BASE_DIR, 'mvp', `${date}-build-contract.json`);
  const researchPath = path.join(BASE_DIR, 'research', `${date}-pain-points.md`);

  const written = writeFactoryHandoffArtifact(productDir, {
    date,
    slug,
    rank,
    researchBrief,
    researchPath,
    productBriefPath: fs.existsSync(productBriefPath) ? productBriefPath : null,
    specPath: fs.existsSync(specPath) ? specPath : null,
    buildContractPath: fs.existsSync(buildContractPath) ? buildContractPath : null,
    approved: Boolean(dayState && dayState.approved),
    baseDir: BASE_DIR
  });

  if (dayState) {
    dayState.factoryHandoff = {
      file: `products/${date}-${slug}/FACTORY-HANDOFF.json`,
      generatedAt: new Date().toISOString()
    };
  }

  return written;
}

function loadCompetitorSnapshot(slug, date) {
  if (!slug || !date) return null;
  try {
    const file = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'COMPETITOR-BRIEF.md');
    if (!fs.existsSync(file)) return null;
    const content = fs.readFileSync(file, 'utf8');
    const competitorsTracked = content.split('\n')
      .filter((line) => line.startsWith('## ') && !line.includes('Differentiation Opportunities'))
      .length;
    const mentionCount = content.split('\n').filter((line) => line.trim().startsWith('- [')).length;
    return {
      hasBrief: true,
      competitorsTracked,
      mentionCount
    };
  } catch (e) {
    return null;
  }
}

function loadCommunitySnapshot(slug, date) {
  if (!slug || !date) return { totalReplies: 0, flaggedReplies: 0, byFlag: {}, latestFlagged: [] };
  try {
    const file = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content', 'COMMUNITY.json');
    if (!fs.existsSync(file)) return { totalReplies: 0, flaggedReplies: 0, byFlag: {}, latestFlagged: [] };
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const entries = Array.isArray(data) ? data : [];
    const replies = entries.flatMap((entry) => Array.isArray(entry.replies) ? entry.replies : []);
    const flagged = replies.filter((reply) => Array.isArray(reply.flags) && reply.flags.length > 0);
    const byFlag = {};
    for (const reply of flagged) {
      for (const flag of reply.flags) {
        byFlag[flag] = (byFlag[flag] || 0) + 1;
      }
    }
    return {
      totalReplies: replies.length,
      flaggedReplies: flagged.length,
      byFlag,
      latestFlagged: flagged.slice(-5)
    };
  } catch (e) {
    return { totalReplies: 0, flaggedReplies: 0, byFlag: {}, latestFlagged: [] };
  }
}

function loadDeployVerificationSignal(slug, date, dayState = {}) {
  if (!slug || !date) return null;
  const deploy = dayState.deploy || {};
  const buildDir = path.join(BASE_DIR, 'builds', `${date}-${slug}`);
  const resultPath = deploy.verificationResultFile
    ? path.join(BASE_DIR, deploy.verificationResultFile)
    : path.join(buildDir, 'DEPLOY-VERIFY-RESULT.json');
  const runPath = deploy.verificationRunFile
    ? path.join(BASE_DIR, deploy.verificationRunFile)
    : path.join(buildDir, 'DEPLOY-VERIFY-RUN.json');

  let result = null;
  let run = null;
  try {
    if (fs.existsSync(resultPath)) result = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
  } catch (e) {}
  try {
    if (fs.existsSync(runPath)) run = JSON.parse(fs.readFileSync(runPath, 'utf8'));
  } catch (e) {}

  if (!result && !run) return null;

  const evidence = Array.isArray(run && run.evidence) ? run.evidence : [];
  const failedEvidence = evidence.filter((item) => /failed:/i.test(String(item || '')));
  const weakHtml = evidence.some((item) => /html evidence was weak/i.test(String(item || '')));
  const keywordMatch = evidence.find((item) => /spec keyword hits:/i.test(String(item || '')));
  let keywordPenalty = 0;
  if (keywordMatch) {
    const match = String(keywordMatch).match(/(\d+)\/(\d+)/);
    if (match) {
      const hits = Number(match[1] || 0);
      const total = Number(match[2] || 0);
      if (total > 0 && hits < total) keywordPenalty = Math.min(4, total - hits);
    }
  }

  const failed = result && result.status === 'failed';
  const passed = result && result.status === 'passed';
  const score = Math.max(0, Math.min(14,
    (failed ? 10 : 0) +
    Math.min(6, failedEvidence.length * 3) +
    (weakHtml ? 4 : 0) +
    keywordPenalty
  ));

  let summary = '';
  if (failed) summary = 'live deploy verification failed';
  else if (score >= 6) summary = 'live deploy verification found weak product behavior';
  else if (passed) summary = 'live deploy verification passed';
  else if (run) summary = 'live deploy verification is recorded but still incomplete';

  return {
    score,
    failed,
    passed,
    weak: !failed && score >= 6,
    summary,
    evidence: evidence.slice(0, 6),
    result,
    run
  };
}

function loadWaitlistForSlug(slug) {
  if (!slug) return [];
  try {
    const file = path.join(WAITLIST_DIR, `${slug}.json`);
    if (fs.existsSync(file)) {
      return normalizeWaitlistData(JSON.parse(fs.readFileSync(file, 'utf8'))).emails;
    }
  } catch (e) { /* ignore */ }
  return [];
}

function loadSupportRequestsForSlug(slug) {
  if (!slug || !fs.existsSync(SUPPORT_DIR)) return [];
  try {
    return fs.readdirSync(SUPPORT_DIR)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        try {
          return JSON.parse(fs.readFileSync(path.join(SUPPORT_DIR, name), 'utf8'));
        } catch (e) {
          return null;
        }
      })
      .filter((entry) => entry && entry.slug === slug);
  } catch (e) {
    return [];
  }
}

function getDeployStatus(dayState) {
  if (dayState.deploy && dayState.deploy.status === 'complete') return 'deployed';
  if (dayState.debug && dayState.debug.status === 'complete' && !dayState.approvedForDeploy) return 'ready';
  if (dayState.build && dayState.build.status === 'complete') return 'awaiting_debug';
  return 'pending';
}

function computeFactoryScore(dayState) {
  let score = 0;
  if (dayState.build && dayState.build.status === 'complete') score += 20;
  if (dayState.debug && dayState.debug.status === 'complete') score += 20;
  if (dayState.debug && dayState.debug.factoryCompliance) {
    score += dayState.debug.factoryCompliance.passed
      ? 25
      : Math.max(5, 25 - ((dayState.debug.factoryCompliance.critical || 0) * 5));
  }
  if (dayState.approvedForDeploy) score += 10;
  if (dayState.deploy && dayState.deploy.status === 'complete') score += 15;
  if ((dayState.debug && dayState.debug.status === 'complete') && (dayState.build && dayState.build.status === 'complete')) {
    score += 10;
  }
  return Math.max(0, Math.min(100, score));
}

function buildCurrentLifecycleSnapshot(dayState, revenue = {}, usage = {}, communitySnapshot = null) {
  const billing = dayState.billing || {};
  const community = communitySnapshot || loadCommunitySnapshot(dayState.slug || (dayState.spec && dayState.spec.slug) || null, dayState.date || null);
  const communityFlags = community.byFlag || {};
  return {
    signedUp: Number(usage.signedUp || 0),
    activated: Number(usage.activated || 0),
    repeatUsers: Number(usage.repeatUsers || 0),
    activePaid: Math.max(Number(revenue.count || 0), Number(billing.activeSubscriptions || 0)),
    pastDue: Number(billing.lastSubscriptionStatus === 'past_due' ? 1 : 0),
    canceled: Number(billing.lastSubscriptionStatus === 'canceled' ? 1 : 0),
    dormantUsers: Number(usage.dormantUsers || 0),
    churnRiskUsers: Number(usage.churnRiskUsers || 0),
    paidUsers: Number(usage.paidUsers || 0),
    communityFlagged: Number(community.flaggedReplies || 0),
    communityQuestions: Number(communityFlags.question || 0),
    communityComplaints: Number(communityFlags.complaint || 0),
    communityFeatureRequests: Number(communityFlags.feature_request || 0)
  };
}

function computeLifecycleOpsImpact(dayState, slug, date, revenueBySlug = {}, usageBySlug = {}, customerOpsState = { actions: {} }) {
  if (!slug) return null;
  const actions = Object.values((customerOpsState && customerOpsState.actions) || {})
    .filter((task) => task && task.slug === slug && task.status === 'completed' && task.action);
  if (!actions.length) return null;

  const latest = actions
    .sort((a, b) => new Date(b.completedAt || b.updatedAt || 0).getTime() - new Date(a.completedAt || a.updatedAt || 0).getTime())[0];
  const baseline = latest.action && latest.action.baselineSnapshot;
  const targetMetric = latest.action && latest.action.targetMetric;
  if (!baseline || !targetMetric) return null;

  const current = buildCurrentLifecycleSnapshot(dayState, revenueBySlug[slug] || {}, usageBySlug[slug] || {}, loadCommunitySnapshot(slug, date));
  const before = Number(baseline[targetMetric] || 0);
  const after = Number(current[targetMetric] || 0);
  const delta = after - before;
  const invertMetrics = new Set(['pastDue', 'canceled', 'dormantUsers', 'churnRiskUsers']);
  const improved = invertMetrics.has(targetMetric) ? delta < 0 : delta > 0;
  const stalled = delta === 0;
  const score = stalled ? -2 : (improved ? Math.min(8, Math.abs(delta) * 2) : -Math.min(8, Math.abs(delta) * 2));

  return {
    actionType: latest.action.type || null,
    targetMetric,
    before,
    after,
    delta,
    improved,
    stalled,
    score
  };
}

function analyzeFeatureUsage(usage = {}) {
  const topFeatures = Array.isArray(usage.featureUsage && usage.featureUsage.topFeatures)
    ? usage.featureUsage.topFeatures
    : [];
  const topWorkflows = Array.isArray(usage.featureUsage && usage.featureUsage.topWorkflows)
    ? usage.featureUsage.topWorkflows
    : [];

  const completionGapFeature = topFeatures.find((feature) =>
    Number(feature.users || 0) >= 3 &&
    Number(feature.starts || 0) >= 3 &&
    Number(feature.completions || 0) < Math.ceil(Number(feature.starts || 0) * 0.5)
  ) || null;

  const failureHeavyFeature = topFeatures.find((feature) =>
    Number(feature.failures || 0) >= 2 &&
    Number(feature.failures || 0) >= Number(feature.completions || 0)
  ) || null;

  const repeatDriver = topFeatures.find((feature) =>
    Number(feature.completions || 0) >= 3 &&
    Number(feature.users || 0) >= 2
  ) || null;

  return {
    completionGapFeature,
    failureHeavyFeature,
    repeatDriver,
    workflowLeader: topWorkflows[0] || null
  };
}

function computeProfitabilitySignal(dayState, revenue = {}, usageCost = null) {
  const billing = dayState.billing || {};
  const grossRevenue = Number(revenue.latestGross || revenue.mrr || 0);
  const stripeFees = Number(
    revenue.latestFees
    || ((Number(revenue.mrr || 0) * 0.029) + (Number(revenue.count || 0) * 0.30))
    || 0
  );
  const netRevenue = Number(revenue.latestNet || (grossRevenue - stripeFees) || 0);
  const hostingMonthly = getDeployStatus(dayState) === 'deployed' ? 7 : 0;
  const aiCost = Number(usageCost && usageCost.costUsd || 0);
  const contribution = Number((netRevenue - hostingMonthly - aiCost).toFixed(2));
  const margin = grossRevenue > 0 ? Number(((contribution / grossRevenue) * 100).toFixed(1)) : 0;
  const activeCustomers = Math.max(Number(revenue.count || 0), Number(billing.activeSubscriptions || 0));

  let status = 'pre_revenue';
  if (grossRevenue > 0 && contribution > 0) status = 'contributing';
  else if (grossRevenue > 0 && contribution === 0) status = 'break_even';
  else if (grossRevenue > 0) status = 'subsidized';

  let score = 0;
  if (status === 'contributing') score = Math.min(14, 6 + Math.round(Math.max(0, margin) / 10) + Math.min(activeCustomers, 4));
  if (status === 'break_even') score = 6;
  if (status === 'subsidized') score = Math.max(-10, -4 - Math.round(Math.abs(margin) / 10));

  return {
    grossRevenue,
    stripeFees: Number(stripeFees.toFixed(2)),
    netRevenue: Number(netRevenue.toFixed(2)),
    hostingMonthly,
    aiCost: Number(aiCost.toFixed(2)),
    contribution,
    margin,
    status,
    score
  };
}

function computePostLaunchPriority(dayState, date, channelScores, revenueBySlug = {}, usageBySlug = {}, customerOpsState = { actions: {} }, usageCostsBySlug = {}) {
  const slug = dayState.slug || (dayState.spec && dayState.spec.slug) || null;
  const feedbackSummary = getFeedbackSummary(slug || '');
  const supportRequests = loadSupportRequestsForSlug(slug);
  const unansweredSupport = supportRequests.filter((entry) => entry.status !== 'answered').length;
  const bugs = (feedbackSummary.byCategory && ((feedbackSummary.byCategory.bug || 0) + (feedbackSummary.byCategory.error || 0))) || 0;
  const featureRequests = (feedbackSummary.byCategory && (feedbackSummary.byCategory.feature_request || 0)) || 0;
  const relatedChannels = (channelScores.channels || []).filter((channel) =>
    Array.isArray(channel.products) && channel.products.includes(slug)
  );
  const bestChannelScore = relatedChannels.reduce((max, channel) => Math.max(max, channel.score || 0), 0);
  const waitlistEntries = loadWaitlistForSlug(slug);
  const qualifiedLeads = dayState.monitor && dayState.monitor.qualifiedLeads
    ? dayState.monitor.qualifiedLeads
    : computeQualifiedLeads(waitlistEntries);
  const deployStatus = getDeployStatus(dayState);
  const factoryScore = computeFactoryScore(dayState);
  const revenue = revenueBySlug[slug] || { count: 0, mrr: 0 };
  const usageCost = usageCostsBySlug[slug] || null;
  const usage = usageBySlug[slug] || {};
  const billing = dayState.billing || {};
  const briefPricing = loadProductBriefPricing(date, slug);
  const pricingRecommendation = buildPricingRecommendation({
    date,
    slug,
    billing,
    usage,
    lifecycle: {
      active: Math.max(Number(revenue.count || 0), Number(billing.activeSubscriptions || 0))
    },
    revenueSignal: revenue,
    qualifiedLeads
  });
  const pricingImpact = buildPricingImpact({
    billing,
    usage,
    lifecycle: {
      active: Math.max(Number(revenue.count || 0), Number(billing.activeSubscriptions || 0))
    },
    revenueSignal: revenue
  }, pricingRecommendation);
  const lastImpact = dayState.iterate && dayState.iterate.kpiImpact ? dayState.iterate.kpiImpact : null;
  const activeCustomers = Math.max(
    Number(revenue.count || 0),
    Number(billing.activeSubscriptions || 0)
  );
  const activeMrr = Math.max(
    Number(revenue.mrr || 0),
    Number(billing.activeMrr || 0)
  );
  const paymentFailures = Number(billing.paymentFailures || 0);
  const lastSubscriptionStatus = String(billing.lastSubscriptionStatus || '').toLowerCase();
  const retentionRiskSignals = [
    paymentFailures > 0,
    lastSubscriptionStatus === 'past_due',
    lastSubscriptionStatus === 'unpaid',
    lastSubscriptionStatus === 'canceled'
  ].filter(Boolean).length;
  const previousActionClass = dayState.iterate && dayState.iterate.priorityActionClass
    ? dayState.iterate.priorityActionClass
    : null;
  const activationRate = Number(usage.activationRate || 0);
  const repeatRate = Number(usage.repeatRate || 0);
  const signedUpUsers = Number(usage.signedUp || 0);
  const authPromptedUsers = Number(usage.authPromptedUsers || 0);
  const activatedUsers = Number(usage.activated || 0);
  const repeatUsers = Number(usage.repeatUsers || 0);
  const featureSignals = analyzeFeatureUsage(usage);
  const profitability = computeProfitabilitySignal(dayState, revenue, usageCost);
  const competitorSnapshot = loadCompetitorSnapshot(slug, date);
  const communitySnapshot = loadCommunitySnapshot(slug, date);
  const deployVerification = loadDeployVerificationSignal(slug, date, dayState);
  const portfolio = buildPortfolioDecision({
    slug,
    date,
    name: dayState.topProduct || slug || date,
    revenueSignal: revenue,
    qualifiedLeads,
    usage,
    profitability,
    deployVerification,
    deployVerificationResult: deployVerification ? deployVerification.result : null,
    deployVerificationRun: deployVerification ? deployVerification.run : null,
    automationHealth: { failed: 0, deadLetter: 0 },
    growth: { topChannelScore: bestChannelScore }
  });
  const complaintSignals = Number(communitySnapshot.byFlag.complaint || 0);
  const questionSignals = Number(communitySnapshot.byFlag.question || 0);
  const communityFeatureSignals = Number(communitySnapshot.byFlag.feature_request || 0);
  let themeSwitchedFrom = null;
  const lifecycleOpsImpact = computeLifecycleOpsImpact(dayState, slug, date, revenueBySlug, usageBySlug, customerOpsState);
  const contractDriftSummary = dayState.debug && dayState.debug.contractDriftSummary
    ? dayState.debug.contractDriftSummary
    : null;
  const contractDriftCount = contractDriftSummary
    ? (
        Number((contractDriftSummary.missingRoutes || []).length) +
        Number((contractDriftSummary.missingEntities || []).length) +
        Number((contractDriftSummary.missingUiStates || []).length) +
        Number((contractDriftSummary.missingUiElements || []).length) +
        Number((contractDriftSummary.otherIssues || []).length)
      )
    : 0;

  const breakdown = {
    bugPressure: Math.min(30, bugs * 8),
    supportPressure: Math.min(25, unansweredSupport * 7),
    tractionOpportunity: Math.min(20, Math.round(bestChannelScore / 2)),
    qualifiedDemand: Math.min(10, qualifiedLeads * 2),
    featureDemand: Math.min(5, featureRequests),
    shippedBonus: deployStatus === 'deployed' ? 10 : (factoryScore >= 70 ? 5 : 0),
    revenueSignal: Math.min(15, (activeCustomers * 5) + Math.min(10, Math.round(activeMrr / 50))),
    profitability: profitability.score,
    retentionRisk: Math.min(20, (paymentFailures * 8) + (retentionRiskSignals * 6)),
    customerBase: Math.min(10, activeCustomers * 3),
    activationDropoff: signedUpUsers >= 3 && activationRate < 40 ? Math.min(15, Math.round((40 - activationRate) / 2) + 4) : 0,
    repeatDropoff: activatedUsers >= 2 && repeatRate < 35 ? Math.min(12, Math.round((35 - repeatRate) / 2) + 3) : 0,
    pricingOpportunity: ['set_initial', 'raise', 'test_raise', 'review_down'].includes(pricingRecommendation.band)
      ? Math.min(12, pricingRecommendation.confidence === 'medium' ? 8 : 5)
      : 0,
    communityPressure: Math.min(12, (complaintSignals * 4) + (questionSignals * 2) + (communityFeatureSignals * 2)),
    competitorPressure: competitorSnapshot && competitorSnapshot.hasBrief
      ? Math.min(8, (Number(competitorSnapshot.competitorsTracked || 0) * 2) + Math.min(4, Number(competitorSnapshot.mentionCount || 0)))
      : 0,
    deployVerification: deployVerification ? Math.min(14, deployVerification.score) : 0,
    contractDrift: contractDriftCount > 0 ? Math.min(18, contractDriftCount * 4) : 0,
    featureFriction: featureSignals.failureHeavyFeature
      ? Math.min(12, Number(featureSignals.failureHeavyFeature.failures || 0) * 3)
      : (featureSignals.completionGapFeature ? Math.min(10, Number(featureSignals.completionGapFeature.starts || 0)) : 0),
    featureMomentum: featureSignals.repeatDriver ? Math.min(8, Number(featureSignals.repeatDriver.completions || 0)) : 0
  };
  if (portfolio.action === 'scale') breakdown.portfolio = 10;
  else if (portfolio.action === 'rescue') breakdown.portfolio = 7;
  else if (portfolio.action === 'pause') breakdown.portfolio = -6;
  else if (portfolio.action === 'kill') breakdown.portfolio = -12;
  if (lifecycleOpsImpact) {
    breakdown.lifecycleOpsImpact = lifecycleOpsImpact.score;
  }
  if (pricingImpact && pricingImpact.deltas) {
    const pricingDelta = (
      (Number(pricingImpact.deltas.activeCustomers || 0) * 4) +
      (Number(pricingImpact.deltas.activeMrr || 0) / 20) -
      (Number(pricingImpact.deltas.paymentFailures || 0) * 5)
    );
    breakdown.pricingImpact = Math.max(-10, Math.min(10, Math.round(pricingDelta)));
  }

  let impactSignal = 0;
  let impactSummary = '';
  let pricingImpactSignal = 0;
  let pricingImpactSummary = '';
  if (lastImpact && lastImpact.deltas) {
    const deltas = lastImpact.deltas;
    const theme = lastImpact.actionClass || '';
    const positiveByTheme = {
      billing_recovery: -(Number(deltas.paymentFailures || 0)) + Number(deltas.activePaid || 0),
      retention_recovery: -(Number(deltas.unansweredSupport || 0)) - (Number(deltas.paymentFailures || 0)) + Number(deltas.activationRate || 0),
      churn_prevention: -(Number(deltas.bugCount || 0)) - (Number(deltas.unansweredSupport || 0)) + Number(deltas.activationRate || 0),
      revenue_protection: -(Number(deltas.bugCount || 0)) - (Number(deltas.paymentFailures || 0)) + Number(deltas.activePaid || 0),
      retention_support: -(Number(deltas.unansweredSupport || 0)) + Number(deltas.activationRate || 0),
      scale_paid_traction: Number(deltas.activePaid || 0) + Number(deltas.activeMrr || 0) / 25 + Number(deltas.conversionRate || 0),
      pricing_optimization: Number(deltas.activeMrr || 0) / 20 + (Number(deltas.activePaid || 0) * 4) + Number(deltas.paidRate || 0) - (Number(deltas.paymentFailures || 0) * 5),
      pricing_recovery: Number(deltas.conversionRate || 0) + Number(deltas.paidRate || 0) - (Number(deltas.paymentFailures || 0) * 5) + (Number(deltas.activePaid || 0) * 2),
      bug_fixing: -(Number(deltas.bugCount || 0)),
      support_clearance: -(Number(deltas.unansweredSupport || 0)),
      launch_readiness: Number(deltas.qualifiedLeads || 0) + Number(deltas.pilotInterests || 0) + Number(deltas.conversionRate || 0),
      distribution_scaling: Number(deltas.qualifiedLeads || 0) + Number(deltas.conversionRate || 0) + Number(deltas.activationRate || 0),
      feature_delivery: Number(deltas.qualifiedLeads || 0) + Number(deltas.activePaid || 0),
      finish_launch: Number(deltas.qualifiedLeads || 0) + Number(deltas.pilotInterests || 0),
      onboarding_conversion: Number(deltas.conversionRate || 0) + Number(deltas.activationRate || 0),
      core_experience: -(Number(deltas.bugCount || 0)) - (Number(deltas.unansweredSupport || 0)) + Number(deltas.activationRate || 0),
      architecture_redesign: -(Number(deltas.bugCount || 0) * 2) - (Number(deltas.unansweredSupport || 0)) + Number(deltas.activationRate || 0)
    };
    impactSignal = Math.max(-12, Math.min(12, Math.round(positiveByTheme[theme] || 0)));
    breakdown.iterationImpact = impactSignal;
    if (impactSignal > 0) impactSummary = `last ${theme.replace(/_/g, ' ')} iteration improved target KPIs`;
    if (impactSignal < 0) impactSummary = `last ${theme.replace(/_/g, ' ')} iteration failed to move target KPIs`;
  }
  if (pricingImpact && pricingImpact.deltas) {
    pricingImpactSignal = Math.max(
      -10,
      Math.min(
        10,
        Math.round(
          (Number(pricingImpact.deltas.activeCustomers || 0) * 4) +
          (Number(pricingImpact.deltas.activeMrr || 0) / 20) -
          (Number(pricingImpact.deltas.paymentFailures || 0) * 5)
        )
      )
    );
    if (pricingImpactSignal > 0) pricingImpactSummary = 'recent pricing changes improved monetization';
    if (pricingImpactSignal < 0) pricingImpactSummary = 'recent pricing changes hurt monetization';
    if (pricingImpactSignal === 0 && pricingImpact.latest) pricingImpactSummary = 'recent pricing changes have not moved monetization yet';
  }

  const score = Object.values(breakdown).reduce((sum, value) => sum + value, 0);
  const reasons = [];
  if (bugs > 0) reasons.push(`${bugs} bug/error feedback`);
  if (unansweredSupport > 0) reasons.push(`${unansweredSupport} unanswered support`);
  if (bestChannelScore >= 10) reasons.push(`traction on ${relatedChannels[0] ? relatedChannels[0].platform : 'top channels'}`);
  if (qualifiedLeads > 0) reasons.push(`${qualifiedLeads} qualified leads`);
  if (authPromptedUsers > 0 && signedUpUsers === 0) reasons.push(`${authPromptedUsers} auth-prompted users with no signup conversion yet`);
  if (signedUpUsers >= 3 && activationRate < 40) reasons.push(`low activation after signup (${activationRate}%)`);
  if (activatedUsers >= 2 && repeatRate < 35) reasons.push(`weak repeat usage (${repeatRate}%)`);
  if (featureRequests > 0) reasons.push(`${featureRequests} feature requests`);
  if (complaintSignals > 0) reasons.push(`${complaintSignals} flagged community complaint${complaintSignals === 1 ? '' : 's'}`);
  if (questionSignals > 0) reasons.push(`${questionSignals} community question${questionSignals === 1 ? '' : 's'} still surfacing`);
  if (communityFeatureSignals > 0) reasons.push(`${communityFeatureSignals} community feature request signal${communityFeatureSignals === 1 ? '' : 's'}`);
  if (competitorSnapshot && competitorSnapshot.hasBrief) reasons.push(`${competitorSnapshot.mentionCount} competitor mention${competitorSnapshot.mentionCount === 1 ? '' : 's'} across ${competitorSnapshot.competitorsTracked} tracked rival${competitorSnapshot.competitorsTracked === 1 ? '' : 's'}`);
  if (contractDriftCount > 0) reasons.push(`${contractDriftCount} contract drift issue${contractDriftCount === 1 ? '' : 's'} blocking product integrity`);
  if (featureSignals.completionGapFeature) reasons.push(`${featureSignals.completionGapFeature.label} gets started but rarely completed`);
  if (featureSignals.failureHeavyFeature) reasons.push(`${featureSignals.failureHeavyFeature.label} is showing failure-heavy usage`);
  if (featureSignals.repeatDriver) reasons.push(`${featureSignals.repeatDriver.label} is driving repeat usage`);
  if (pricingRecommendation && pricingRecommendation.band !== 'hold') {
    reasons.push(`pricing: ${pricingRecommendation.band.replace(/_/g, ' ')}`);
  }
  if (pricingImpactSummary) reasons.push(pricingImpactSummary);
  if (deployVerification && deployVerification.summary) reasons.push(deployVerification.summary);
  if (profitability.status === 'contributing') reasons.push(`positive contribution margin (${profitability.margin}%)`);
  if (profitability.status === 'break_even') reasons.push('at break-even contribution');
  if (profitability.status === 'subsidized') reasons.push(`negative contribution margin (${profitability.margin}%)`);
  if (portfolio && portfolio.action) reasons.push(`portfolio: ${portfolio.action.replace(/_/g, ' ')}`);
  if (activeCustomers > 0 || activeMrr > 0) reasons.push(`${activeCustomers} active paid customer(s), $${Math.round(activeMrr)} MRR`);
  if (paymentFailures > 0) reasons.push(`${paymentFailures} recent payment failure${paymentFailures === 1 ? '' : 's'}`);
  if (lastSubscriptionStatus === 'past_due' || lastSubscriptionStatus === 'unpaid') reasons.push(`billing lifecycle at ${lastSubscriptionStatus}`);
  if (lastSubscriptionStatus === 'canceled') reasons.push('recent cancellation activity');
  if (deployStatus !== 'deployed' && factoryScore < 70) reasons.push('not yet truly launch-ready');
  if (impactSummary) reasons.push(impactSummary);
  if (lifecycleOpsImpact) {
    const metricLabel = String(lifecycleOpsImpact.targetMetric).replace(/([A-Z])/g, ' $1').toLowerCase();
    if (lifecycleOpsImpact.improved) reasons.push(`customer ops improved ${metricLabel}`);
    else if (lifecycleOpsImpact.stalled) reasons.push(`customer ops on ${metricLabel} has not moved yet`);
    else reasons.push(`customer ops failed to improve ${metricLabel}`);
  }

  let actionClass = 'core_experience';
  let recommendation = 'Monitor signals and keep improving the core product experience.';
  if (contractDriftCount > 0) {
    actionClass = 'contract_repair';
    recommendation = 'Contract drift is present. Restore missing routes, entities, UI states, and required workflow elements before broader iteration work.';
  } else if (profitability.status === 'subsidized' && activeCustomers > 0) {
    actionClass = 'pricing_recovery';
    recommendation = 'This product is generating revenue but is still subsidized after known costs. Tighten pricing, conversion, and retention before adding more scale.';
  } else if (profitability.status === 'contributing' && bestChannelScore >= 10) {
    actionClass = 'scale_paid_traction';
    recommendation = 'This product is already contributing positively. Protect what works, then scale the strongest channel carefully.';
  } else if (profitability.status === 'break_even' && activeCustomers > 0) {
    actionClass = 'pricing_optimization';
    recommendation = 'This product is near break-even. Small conversion, pricing, or retention improvements could push it into positive contribution.';
  } else if (activeCustomers > 0 && paymentFailures > 0) {
    actionClass = 'billing_recovery';
    recommendation = 'Protect revenue now: fix billing recovery and customer communication before pushing more growth.';
  } else if (activeCustomers > 0 && (lastSubscriptionStatus === 'past_due' || lastSubscriptionStatus === 'unpaid')) {
    actionClass = 'retention_recovery';
    recommendation = 'Retention risk is live. Focus on payment recovery and smoothing the paid customer experience.';
  } else if (activeCustomers > 0 && lastSubscriptionStatus === 'canceled') {
    actionClass = 'churn_prevention';
    recommendation = 'Treat this as churn pressure. Review cancellation causes and improve the product or offer before scaling traffic.';
  } else if (activeCustomers > 0 && bugs >= 1) {
    actionClass = 'revenue_protection';
    recommendation = 'Protect revenue first: fix customer-facing bugs before adding more growth work.';
  } else if (activeCustomers > 0 && unansweredSupport > 0) {
    actionClass = 'retention_support';
    recommendation = 'Protect retention: answer support quickly and smooth the customer experience.';
  } else if (deployVerification && deployVerification.failed) {
    actionClass = activeCustomers > 0 ? 'revenue_protection' : 'bug_fixing';
    recommendation = 'Live deploy verification failed. Fix the shipped product behavior before adding more distribution, pricing, or lifecycle work.';
  } else if (deployVerification && deployVerification.weak) {
    actionClass = 'core_experience';
    recommendation = 'Live deploy verification found weak product behavior after launch. Stabilize the deployed experience before scaling harder.';
  } else if (complaintSignals >= 2) {
    actionClass = 'support_clearance';
    recommendation = 'Community complaints are surfacing in public. Fix the repeated friction and answer it in-product before scaling harder.';
  } else if (questionSignals >= 3) {
    actionClass = 'onboarding_conversion';
    recommendation = 'People are still asking basic product questions in the community. Tighten onboarding, positioning, and first-run clarity so outside interest converts cleanly.';
  } else if (communityFeatureSignals >= 2 && qualifiedLeads >= 1) {
    actionClass = 'feature_delivery';
    recommendation = 'The community keeps asking for the same missing capability. Ship the highest-signal improvement before expanding distribution.';
  } else if (competitorSnapshot && competitorSnapshot.mentionCount >= 4 && bestChannelScore >= 6) {
    actionClass = 'distribution_scaling';
    recommendation = 'Competitor activity is visible in the market. Sharpen differentiation and push the best channel while the comparison window is active.';
  } else if (activeCustomers > 0 && bestChannelScore >= 10) {
    actionClass = 'scale_paid_traction';
    recommendation = `This already has paying traction. Improve conversion and retention while scaling ${relatedChannels[0] ? relatedChannels[0].platform : 'the best channel'}.`;
  } else if (pricingRecommendation.band === 'set_initial') {
    actionClass = 'launch_readiness';
    recommendation = `Set the initial paid offer around ${pricingRecommendation.targetPrice ? `$${pricingRecommendation.targetPrice}/mo` : 'the researched range'} so this product has a real path to revenue at launch.`;
  } else if (pricingRecommendation.band === 'review_down') {
    actionClass = 'pricing_recovery';
    recommendation = `Demand is forming but price may be too high for current conversion. Review the offer, packaging, and onboarding before pushing more traffic.`;
  } else if (pricingRecommendation.band === 'raise' || pricingRecommendation.band === 'test_raise') {
    actionClass = 'pricing_optimization';
    recommendation = `Paid traction suggests the offer may support a price test toward ${pricingRecommendation.targetPrice ? `$${pricingRecommendation.targetPrice}/mo` : 'a higher tier'}. Protect conversion while exploring pricing upside.`;
  } else if (signedUpUsers >= 3 && activationRate < 40) {
    actionClass = 'onboarding_conversion';
    recommendation = 'Users are signing up but not activating. Tighten onboarding, first-run clarity, and the path to the first successful outcome.';
  } else if (featureSignals.failureHeavyFeature) {
    actionClass = 'bug_fixing';
    recommendation = `Users are hitting failure-heavy usage in ${featureSignals.failureHeavyFeature.label}. Stabilize that part of the core workflow before scaling more traffic.`;
  } else if (featureSignals.completionGapFeature) {
    actionClass = 'core_experience';
    recommendation = `Users start ${featureSignals.completionGapFeature.label} but do not finish it. Improve that workflow before chasing new surface-area.`;
  } else if (activatedUsers >= 2 && repeatRate < 35) {
    actionClass = 'core_experience';
    recommendation = 'Users try the product but do not come back. Improve the core loop so the product becomes worth repeating.';
  } else if (bugs >= 2) {
    actionClass = 'bug_fixing';
    recommendation = 'Fix production-visible bugs first before pushing more traffic.';
  } else if (unansweredSupport >= 2) {
    actionClass = 'support_clearance';
    recommendation = 'Clear the support backlog so interested users do not stall out.';
  } else if (deployStatus !== 'deployed' && factoryScore >= 70) {
    actionClass = 'launch_readiness';
    recommendation = 'This looks close to launch-ready. Prioritize deployment and monetization checks.';
  } else if (bestChannelScore >= 15 && qualifiedLeads >= 2) {
    actionClass = 'distribution_scaling';
    recommendation = `Double down on ${relatedChannels[0] ? relatedChannels[0].platform : 'top-performing'} distribution and improve conversion on that path.`;
  } else if (featureRequests >= 2) {
    actionClass = 'feature_delivery';
    recommendation = 'Build the most repeated customer-requested improvement next.';
  } else if (qualifiedLeads > 0 && deployStatus !== 'deployed') {
    actionClass = 'finish_launch';
    recommendation = 'There is real demand forming. Finish launch readiness before adding more marketing.';
  } else if (bestChannelScore >= 10) {
    actionClass = 'onboarding_conversion';
    recommendation = `Keep testing messaging on ${relatedChannels[0] ? relatedChannels[0].platform : 'the best channel'} while tightening onboarding.`;
  }

  const redesignPressure = (
    (bugs >= 4 ? 1 : 0) +
    (unansweredSupport >= 4 ? 1 : 0) +
    (featureSignals.failureHeavyFeature && featureSignals.completionGapFeature ? 1 : 0) +
    (contractDriftCount >= 3 ? 1 : 0) +
    (impactSignal <= -6 && previousActionClass === actionClass ? 1 : 0)
  );
  if (redesignPressure >= 2 && ['bug_fixing', 'core_experience', 'support_clearance', 'feature_delivery', 'onboarding_conversion', 'contract_repair'].includes(actionClass)) {
    themeSwitchedFrom = themeSwitchedFrom || actionClass;
    actionClass = 'architecture_redesign';
    recommendation = 'Local fixes are no longer enough. Step back, simplify the product flow, and redesign the weak structure before adding more patches.';
    reasons.push('structural friction suggests the product needs redesign, not another isolated patch');
  }

  if (portfolio.action === 'kill') {
    actionClass = 'support_clearance';
    recommendation = 'Portfolio allocation says kill. Stop adding new growth or feature scope and focus only on safe support, cleanup, or wind-down work.';
  } else if (portfolio.action === 'pause' && ['distribution_scaling', 'scale_paid_traction', 'onboarding_conversion', 'launch_readiness'].includes(actionClass)) {
    actionClass = 'support_clearance';
    recommendation = 'Portfolio allocation says pause. Hold new top-of-funnel or launch work until stronger business signal returns.';
  } else if (portfolio.action === 'rescue' && ['distribution_scaling', 'scale_paid_traction'].includes(actionClass)) {
    actionClass = 'pricing_recovery';
    recommendation = 'Portfolio allocation says rescue. Prioritize monetization, retention, and operational repair before scaling again.';
  } else if (portfolio.action === 'scale' && ['core_experience', 'onboarding_conversion', 'pricing_optimization'].includes(actionClass) && activeCustomers > 0 && bestChannelScore >= 10) {
    actionClass = 'scale_paid_traction';
    recommendation = `Portfolio allocation says scale. Protect conversion and retention, then compound the strongest acquisition path.`;
  }

  if (lifecycleOpsImpact && lifecycleOpsImpact.improved && ['churn_rescue', 'reactivation_nudge', 'expansion_prompt'].includes(lifecycleOpsImpact.actionType || '')) {
    recommendation = `Customer ops is moving the right metric. Compound that gain while reinforcing the current ${actionClass.replace(/_/g, ' ')} strategy.`;
  } else if (lifecycleOpsImpact && !lifecycleOpsImpact.improved && !lifecycleOpsImpact.stalled && ['churn_rescue', 'reactivation_nudge', 'expansion_prompt'].includes(lifecycleOpsImpact.actionType || '')) {
    recommendation = `The latest lifecycle outreach did not improve ${String(lifecycleOpsImpact.targetMetric).replace(/([A-Z])/g, ' $1').toLowerCase()}. Change the retention/expansion playbook before repeating it.`;
  }
  if (pricingImpactSignal >= 4 && ['raise', 'test_raise'].includes(pricingRecommendation.band)) {
    actionClass = 'pricing_optimization';
    recommendation = `Recent pricing changes improved monetization. Keep the stronger offer and compound it with retention and high-intent distribution.`;
  } else if (pricingImpactSignal <= -4) {
    if (actionClass === 'pricing_optimization') {
      actionClass = 'pricing_recovery';
    }
    recommendation = `Recent pricing changes hurt monetization. Step back from aggressive pricing moves and improve conversion before trying another revenue change.`;
  }

  if (impactSignal <= -4 && previousActionClass && previousActionClass === actionClass) {
    const fallbackActionMap = {
      billing_recovery: paymentFailures > 0 ? 'revenue_protection' : 'retention_recovery',
      retention_recovery: unansweredSupport > 0 ? 'retention_support' : 'revenue_protection',
      churn_prevention: bugs > 0 ? 'bug_fixing' : 'retention_support',
      revenue_protection: unansweredSupport > 0 ? 'retention_support' : 'bug_fixing',
      retention_support: bugs > 0 ? 'bug_fixing' : 'onboarding_conversion',
      scale_paid_traction: qualifiedLeads > 0 ? 'onboarding_conversion' : 'feature_delivery',
      pricing_optimization: pricingImpactSignal <= 0 ? 'pricing_recovery' : 'scale_paid_traction',
      pricing_recovery: qualifiedLeads > 0 ? 'onboarding_conversion' : 'launch_readiness',
      bug_fixing: activeCustomers > 0 ? 'revenue_protection' : 'support_clearance',
      support_clearance: bugs > 0 ? 'bug_fixing' : 'onboarding_conversion',
      launch_readiness: qualifiedLeads > 0 ? 'finish_launch' : 'core_experience',
      distribution_scaling: 'onboarding_conversion',
      feature_delivery: qualifiedLeads > 0 ? 'onboarding_conversion' : 'core_experience',
      finish_launch: bestChannelScore >= 10 ? 'distribution_scaling' : 'launch_readiness',
      onboarding_conversion: featureRequests >= 2 ? 'feature_delivery' : 'distribution_scaling',
      core_experience: bugs > 0 ? 'bug_fixing' : (qualifiedLeads > 0 ? 'onboarding_conversion' : 'support_clearance'),
      architecture_redesign: bugs > 0 ? 'bug_fixing' : 'core_experience'
    };
    const fallbackActionClass = fallbackActionMap[actionClass];
    if (fallbackActionClass && fallbackActionClass !== actionClass) {
      reasons.push(`last ${actionClass.replace(/_/g, ' ')} pass stalled; switching to ${fallbackActionClass.replace(/_/g, ' ')}`);
      themeSwitchedFrom = actionClass;
      actionClass = fallbackActionClass;
    }
  }

  if (impactSignal <= -4) {
    recommendation = previousActionClass && previousActionClass !== actionClass
      ? `The last ${previousActionClass.replace(/_/g, ' ')} pass did not improve the intended KPI. Switch to ${actionClass.replace(/_/g, ' ')} and attack the problem from a different angle.`
      : `The last ${actionClass.replace(/_/g, ' ')} pass did not improve the intended KPI. Escalate root-cause analysis before repeating the same type of work.`;
  } else if (impactSignal >= 4 && activeCustomers > 0 && bestChannelScore >= 10) {
    recommendation = `The last ${actionClass.replace(/_/g, ' ')} pass improved the KPI. Keep compounding that win while scaling ${relatedChannels[0] ? relatedChannels[0].platform : 'the best channel'}.`;
  }

  const strategyNote = themeSwitchedFrom
    ? `Switched from ${themeSwitchedFrom.replace(/_/g, ' ')} to ${actionClass.replace(/_/g, ' ')} because the last pass did not improve the intended KPI.`
    : (impactSignal <= -4
      ? `The current ${actionClass.replace(/_/g, ' ')} theme is stalled and needs deeper diagnosis before repeating it.`
      : (impactSignal >= 4
        ? `The current ${actionClass.replace(/_/g, ' ')} theme is improving the intended KPI and can keep compounding.`
        : `The current ${actionClass.replace(/_/g, ' ')} theme remains the best operating hypothesis right now.`));

  return {
    date,
    slug,
    name: dayState.topProduct || slug || date,
    score: Math.max(0, Math.min(100, score)),
    breakdown,
    reasons,
    actionClass,
    themeSwitchedFrom,
    recommendation,
    strategyNote,
    kpiImpact: lastImpact,
    lifecycleOpsImpact,
    pricingImpact,
    pricingImpactSignal,
    pricingRecommendation,
    briefPricing,
    featureSignals,
    profitability,
    portfolio,
    communitySnapshot,
    competitorSnapshot,
    deployVerification,
    usage,
    revenue: { count: activeCustomers, mrr: activeMrr },
    lifecycle: {
      paymentFailures,
      lastSubscriptionStatus
    },
    deployStatus,
    iterateStatus: dayState.iterate ? dayState.iterate.status : 'pending'
  };
}

function updateThemeHistory(iterateState, priority) {
  if (!iterateState || !priority || !priority.actionClass) return;
  if (!Array.isArray(iterateState.themeHistory)) iterateState.themeHistory = [];
  const history = iterateState.themeHistory;
  const latest = history[history.length - 1];
  const now = new Date().toISOString();

  const nextEntry = {
    at: now,
    actionClass: priority.actionClass,
    switchedFrom: priority.themeSwitchedFrom || null,
    score: priority.score,
    recommendation: priority.recommendation,
    strategyNote: priority.strategyNote || ''
  };

  if (latest && latest.actionClass === nextEntry.actionClass && latest.switchedFrom === nextEntry.switchedFrom) {
    latest.at = now;
    latest.score = nextEntry.score;
    latest.recommendation = nextEntry.recommendation;
    latest.strategyNote = nextEntry.strategyNote;
  } else {
    history.push(nextEntry);
    if (history.length > 10) {
      iterateState.themeHistory = history.slice(-10);
    }
  }
}

async function rankPastIterationCandidates(state, today) {
  const channelScores = loadChannelScores();
  let revenueBySlug = {};
  let usageBySlug = {};
  let usageCostsBySlug = {};
  const customerOpsState = loadCustomerOpsState();
  try {
    const subscriptions = await listSubscriptions();
    revenueBySlug = summarizeSubscriptionsByProduct(subscriptions);
  } catch (e) {
    revenueBySlug = {};
  }
  try {
    usageBySlug = await aggregateProductUsageBySlug();
  } catch (e) {
    usageBySlug = {};
  }
  try {
    const usageCosts = await loadProxyUsageCostsByProduct();
    usageCostsBySlug = usageCosts.byProduct || {};
  } catch (e) {
    usageCostsBySlug = {};
  }
  return Object.entries(state)
    .filter(([date, dayState]) => {
      if (date === today) return false;
      if (!dayState || dayState.skipped || !dayState.approved) return false;
      const iterSt = dayState.iterate ? dayState.iterate.status : 'pending';
      // Only exclude paused products; waiting/waiting_for_signals can be re-entered
      if (dayState.deploy && dayState.deploy.status === 'complete' && iterSt === 'paused') {
        return false;
      }
      return true;
    })
    .map(([date, dayState]) => ({
      date,
      dayState,
      priority: computePostLaunchPriority(dayState, date, channelScores, revenueBySlug, usageBySlug, customerOpsState, usageCostsBySlug)
    }))
    .sort((a, b) => {
      if (b.priority.score !== a.priority.score) return b.priority.score - a.priority.score;
      return b.date.localeCompare(a.date);
    });
}

let lastSelfImproveDate = null;

async function runSelfImprovement() {
  const today = new Date().toISOString().split('T')[0];
  if (lastSelfImproveDate === today) return;

  try {
    console.log('[self-improve] Running daily self-improvement cycle...');
    const { stdout } = await execPromise(
      `node "${path.join(BASE_DIR, 'scripts', 'self-improve.js')}"`,
      { cwd: BASE_DIR, timeout: 60000 }
    );
    console.log(stdout.split('\n').filter(l => l.includes('[self-improve]')).slice(-5).join('\n'));
    lastSelfImproveDate = today;

    const gapsFile = path.join(BASE_DIR, 'knowledge', `${today}-gaps.json`);
    if (fs.existsSync(gapsFile)) {
      const gapsData = JSON.parse(fs.readFileSync(gapsFile, 'utf8'));
      const proposed = gapsData.proposedSkills || [];
      if (proposed.length > 0) {
        console.log(`[self-improve] ${proposed.length} skills proposed — spawning skill generator`);

        const insightsFile = path.join(BASE_DIR, 'knowledge', `${today}-insights.md`);
        const insightsContent = fs.existsSync(insightsFile) ? fs.readFileSync(insightsFile, 'utf8') : '';

        const skillGenTask = `You are the Skill Generator agent. Create new OpenClaw skills based on capability gaps identified by the self-improvement system.

## TODAY'S INSIGHTS:
${insightsContent}

## PROPOSED SKILLS:
${proposed.map((s, i) => `${i + 1}. **${s.name}** (${s.priority}) — ${s.description}`).join('\n')}

## EXISTING SKILLS (reference these for format):
Read the skill at: ~/.openclaw/skills/self-improving-agent/SKILL.md

## YOUR TASK:
For each proposed skill above:
1. Create the skill directory at ~/.openclaw/skills/{skill-name}/
2. Write SKILL.md with: name, description, protocol, usage examples
3. Write any helper scripts in scripts/ if needed
4. Update the relevant agent's AGENT.md to reference the new skill

## RULES:
- Keep skills focused — one capability per skill
- Follow the format of existing skills in ~/.openclaw/skills/
- Skills should be usable by agents without code changes
- If a proposed skill is too vague to implement, skip it and log why

Go.`;

        await spawnAgent(`skill-gen-${today}`, 'claude-haiku-4-5', 900, skillGenTask, null);
      }
    }
    // Process meta-research proposals if report exists
    try {
      const metaReportPath = path.join(BASE_DIR, 'knowledge', `${today}-meta-research.md`);
      if (fs.existsSync(metaReportPath)) {
        const { processMetaResearch } = require('./metaResearchProcessor');
        const added = processMetaResearch(today);
        if (added > 0) console.log(`[self-improve] ${added} proposals from meta-research added to skill queue`);
      }
    } catch (e) { /* non-critical */ }

  } catch (e) {
    console.error('[self-improve] Failed:', e.message);
  }
}

async function runMetaResearch() {
  const today = new Date().toISOString().split('T')[0];
  const reportPath = path.join(BASE_DIR, 'knowledge', `${today}-meta-research.md`);

  // Skip if already run today
  if (fs.existsSync(reportPath)) return;

  console.log('[meta-research] Spawning external intelligence scout...');

  // Build context from current system state
  let pendingSkills = '';
  let errorSummary = '';
  let latestInsights = '';

  try {
    const skillQueuePath = path.join(BASE_DIR, 'knowledge', 'skill-queue.json');
    if (fs.existsSync(skillQueuePath)) {
      const queue = JSON.parse(fs.readFileSync(skillQueuePath, 'utf8'));
      pendingSkills = (Array.isArray(queue) ? queue : [])
        .filter(s => s.status === 'proposed')
        .map(s => s.name)
        .join(', ');
    }
  } catch (e) { /* ignore */ }

  try {
    const errorsPath = path.join(BASE_DIR, '.learnings', 'ERRORS.md');
    if (fs.existsSync(errorsPath)) {
      const errors = fs.readFileSync(errorsPath, 'utf8');
      errorSummary = errors.split('## [ERR-').slice(1, 4)
        .map(b => { const m = b.match(/### Summary\n(.+)/); return m ? m[1] : ''; })
        .filter(Boolean)
        .join('; ');
    }
  } catch (e) { /* ignore */ }

  try {
    const insightsPath = path.join(BASE_DIR, 'knowledge', `${today}-insights.md`);
    if (fs.existsSync(insightsPath)) {
      latestInsights = fs.readFileSync(insightsPath, 'utf8').substring(0, 500);
    }
  } catch (e) { /* ignore */ }

  const task = `You are the Meta-Researcher agent. Your mission: scout the internet for ways to improve the AdForge autonomous product factory.

CRITICAL: Read these files first:
1. agents/meta-researcher/AGENT.md — Your full protocol
2. knowledge/skill-queue.json — Current skills (deployed and proposed)
3. .learnings/ERRORS.md — Recurring system problems
4. SOUL.md — System identity and improvement goals

CURRENT SYSTEM GAPS:
${latestInsights ? `From today's self-improvement scan:\n${latestInsights}` : 'No gaps identified yet.'}

PENDING SKILL PROPOSALS: ${pendingSkills || 'None'}
RECURRING ERRORS: ${errorSummary || 'None'}

SEARCH PRIORITIES:
1. MCP servers and tools that could give agents new capabilities (browser control, screenshot, PDF reading)
2. OpenClaw/ClawHub skills that could drop into our system
3. Agent orchestration patterns (better parallelism, error recovery, context management)
4. Testing and quality assurance techniques for AI-generated code
5. Distribution and growth hacking patterns for SaaS validation
6. Claude/Anthropic new features that could improve agent performance

Your output MUST be written to: knowledge/${today}-meta-research.md
Follow the AGENT.md protocol exactly. Be specific and actionable — every proposal must include implementation steps.

Go.`;

  const runId = await spawnAgent(`meta-researcher-${today}`, 'claude-sonnet-4-6', 1200, task, 'researcher');
  if (runId) {
    console.log(`[meta-research] Spawned for ${today}`);
  }
}

async function runPipelineForDate(date, state) {
  const dayState = getPipelineDayState(state, date);
  if (dayState.skipped) return;
  reconcileArtifactState(date, dayState);
  applyAutocloseActions(date, dayState);

  await checkAndSpawnResearch(date, state);
  if (dayState.research.status !== 'complete') return;

  if (!dayState.topScore) {
    const researchPath = path.join(BASE_DIR, 'research', `${date}-pain-points.md`);
    const topPP = parseTopPainPoint(researchPath);
    if (topPP) {
      dayState.topScore = topPP.score;
      dayState.topProduct = topPP.productName;
      dayState.slug = topPP.slug;
    }
  }

  // Generate product brief if research is complete and brief doesn't exist yet
  if (dayState.slug && !dayState.productBrief) {
    const researchPath = path.join(BASE_DIR, 'research', `${date}-pain-points.md`);
    const brief = parseResearchBrief(researchPath);
    if (brief) {
      const briefContent = generateProductBrief(brief);
      if (briefContent) {
        const productDir = path.join(BASE_DIR, 'products', `${date}-${dayState.slug}`);
        if (!fs.existsSync(productDir)) fs.mkdirSync(productDir, { recursive: true });
        const briefPath = path.join(productDir, 'PRODUCT-BRIEF.md');
        fs.writeFileSync(briefPath, briefContent, 'utf8');
        dayState.productBrief = { file: `products/${date}-${dayState.slug}/PRODUCT-BRIEF.md`, generatedAt: new Date().toISOString() };
        syncFactoryHandoffPacket({ date, slug: dayState.slug, rank: 0, dayState, researchBrief: brief });
        console.log(`[pipeline] Product brief generated for ${date}: ${dayState.topProduct}`);
      }
    }
  }

  if (!dayState.approved) {
    if (dayState.topScore && dayState.topScore < 7) {
      dayState.skipped = true;
      dayState.skipReason = `Score too low (${dayState.topScore}/10)`;
      console.log(`[pipeline] ${date}: Auto-skipped — ${dayState.skipReason}`);
    }
    return;
  }

  // =========================================================================
  // FUNNEL-AWARE BRANCHES
  // Distribution branch: Marketing → Landing + Content → Social (ALWAYS runs — cheap)
  // Build branch:        Spec → Build+TechResearch → Debug (ONLY if funnelStage >= 'build')
  // Demand gate blocks DEPLOY, not build.
  // =========================================================================

  // === DISTRIBUTION BRANCH (always runs — cheap validation) ===
  await checkAndSpawnMarketing(date, state);

  if (dayState.marketingPlan.status === 'complete') {
    await checkAndSpawnLandingPage(date, state);
    await checkAndSpawnContent(date, state);

    if (dayState.content.status === 'complete') {
      await checkAndPostSocial(date, state);

      if (dayState.socialPost && (dayState.socialPost.status === 'active' || dayState.socialPost.status === 'complete' || dayState.socialPost.status === 'drafts_ready')) {
        await checkAndIterateContent(date, state);
      }

      // Generate product-specific drip emails (once, after content is ready)
      try {
        const { generateProductDripEmails } = require('../marketing/dripEngine');
        await generateProductDripEmails(dayState.slug, date);
      } catch (e) { /* drip generation is non-critical */ }
    }
  }

  // === MARKETING ASSET ITERATION (landing page optimization, ad copy, A/B winners) ===
  if (dayState.landingPage && dayState.landingPage.status === 'complete') {
    try {
      const { checkAndIterateMarketingAssets } = require('./marketingAssetIterator');
      await checkAndIterateMarketingAssets(date, state);
    } catch (e) { /* marketing asset iteration is non-critical */ }
  }

  // === FUNNEL: Set validate stage when distribution is running ===
  if (dayState.funnelStage === 'research' && dayState.landingPage && dayState.landingPage.status === 'complete') {
    dayState.funnelStage = 'validate';
    dayState.funnelStageChangedAt = new Date().toISOString();
    console.log(`[funnel] ${dayState.topProduct || date} → VALIDATE stage`);
  }

  // === FUNNEL: Check promotion for validate-stage products ===
  if (dayState.funnelStage === 'validate' && dayState.socialPost && dayState.socialPost.status !== 'pending') {
    const decision = evaluatePromotion(dayState, state);
    if (decision === 'promote') {
      dayState.funnelStage = 'build';
      dayState.funnelStageChangedAt = new Date().toISOString();
      dayState.approved = true;
      console.log(`[funnel] PROMOTED: ${dayState.topProduct || date} → BUILD stage (score: ${dayState.monitor.demandScore})`);
    } else if (decision === 'cull') {
      dayState.funnelStage = 'graveyard';
      dayState.funnelStageChangedAt = new Date().toISOString();
      dayState.culledAt = new Date().toISOString();
      dayState.cullReason = 'validation_timeout';
      console.log(`[funnel] CULLED: ${dayState.topProduct || date} (score: ${dayState.monitor.demandScore})`);
      return; // stop processing this product
    } else if (decision === 'extend' && !dayState._validationExtended) {
      const config = loadFunnelConfig();
      const maturity = computeValidationMaturity(state, config);
      dayState._validationExtended = true;
      dayState.validationWindowDays = (dayState.validationWindowDays || maturity.validationWindowDays) + (config.validationExtensionDays || 7);
      console.log(`[funnel] EXTENDED: ${dayState.topProduct || date} validation to ${dayState.validationWindowDays}d`);
    }
  }

  // === BUILD BRANCH (ONLY for promoted products — funnelStage >= 'build') ===
  if (['build', 'deploy', 'iterate'].includes(dayState.funnelStage)) {
    await checkAndSpawnSpec(date, state);
    if (dayState.spec.status === 'complete') {
      await checkAndSpawnBuildAndResearch(date, state);
      if (dayState.build.status === 'complete') {
        await checkAndSpawnDebug(date, state);
      }
    }
  }

  // === DEMAND GATE (evaluates distribution signals, blocks deploy not build) ===
  if (dayState.monitor.status !== 'gate_passed') {
    if (dayState.monitor.reviewStatus === 'approved') {
      dayState.monitor.status = 'gate_passed';
      console.log(`[pipeline] ${date}: GATE PASSED — manual review approved`);
    } else if (dayState.monitor.forceBuild) {
      dayState.monitor.status = 'gate_passed';
      console.log(`[pipeline] ${date}: GATE FORCED by user`);
    } else if (dayState.monitor.status === 'needs_review') {
      // Don't return — let build branch continue while gate is pending
    } else {
      // Recompute demand score from current signals
      const waitlistEntries = loadWaitlistForSlug(dayState.slug);
      dayState.monitor.signups = waitlistEntries.length;
      dayState.monitor.qualifiedLeads = computeQualifiedLeads(waitlistEntries);
      const { total, breakdown } = computeDemandScore(dayState.monitor, waitlistEntries);
      dayState.monitor.demandScore = total;
      dayState.monitor.scoreBreakdown = breakdown;

      const { result, reasons } = evaluateHardMinimums(dayState.monitor);
      dayState.monitor.reviewReasons = reasons;

      if (result === 'fail') {
        dayState.monitor.status = 'waiting';
      } else if (result === 'review') {
        dayState.monitor.status = 'needs_review';
        console.log(`[pipeline] ${date}: NEEDS REVIEW — some hard minimums not met`);
      } else {
        const scoreThreshold = dayState.monitor.scoreThreshold || 60;
        if (total >= scoreThreshold) {
          dayState.monitor.status = 'gate_passed';
          console.log(`[pipeline] ${date}: GATE PASSED — demand score ${total}/100 (threshold: ${scoreThreshold})`);
        } else {
          dayState.monitor.status = 'needs_review';
          dayState.monitor.reviewReasons = [
            ...reasons,
            `Composite demand score: ${total}/100 (threshold: ${scoreThreshold}) — FAIL`
          ];
          console.log(`[pipeline] ${date}: NEEDS REVIEW — hard minimums OK but demand score ${total} < ${scoreThreshold}`);
        }
      }
    }
  }

  // === CONVERGENCE: Both branches must complete for deploy ===
  if (dayState.debug.status !== 'complete') return;

  // Track outcomes
  if (!dayState.outcomes) dayState.outcomes = { demandValidated: null, buildSucceeded: null, deployed: null, signupCount: 0, failureReason: null };
  dayState.outcomes.buildSucceeded = true;
  dayState.outcomes.signupCount = dayState.monitor.signups || 0;
  if (dayState.monitor.status === 'gate_passed') {
    dayState.outcomes.demandValidated = true;
  }

  // Deploy requires BOTH debug complete AND demand gate passed
  if (dayState.monitor.status !== 'gate_passed') return;
  if (!dayState.approvedForDeploy) return;

  // === FUNNEL: Enforce deploy cap before deploying ===
  if (dayState.deploy.status === 'pending') {
    const capCheck = enforceDeployCap(state, date);
    if (!capCheck.allowed) {
      console.log(`[funnel] Deploy blocked for ${dayState.topProduct || date}: ${capCheck.reason}`);
      return;
    }
    if (capCheck.displace) {
      console.log(`[funnel] Displacing ${state[capCheck.displace].topProduct || capCheck.displace} to make room`);
      await teardownDeployedProduct(capCheck.displace, state[capCheck.displace], 'deploy_cap_displaced');
    }
  }

  await checkAndSpawnDeploy(date, state);
  if (dayState.deploy.status !== 'complete') return;

  // Track deploy outcome + funnel stage transition
  dayState.outcomes.deployed = true;
  dayState.funnelStage = 'deploy';
  dayState.funnelStageChangedAt = new Date().toISOString();

  // Record outcome in niche intelligence
  try {
    const { recordOutcome } = require('../knowledge/learningLoop');
    recordOutcome(date, dayState);
  } catch (e) { /* non-fatal */ }

  await checkAndSpawnIterate(date, state);

  // Update funnel stage to iterate once iteration starts
  if (dayState.iterate && dayState.iterate.status !== 'pending') {
    dayState.funnelStage = 'iterate';
    dayState.funnelStageChangedAt = new Date().toISOString();
  }

  syncLifecycleState(dayState);
}

// ---------------------------------------------------------------------------
// FUNNEL SYSTEM — Test Many, Deploy Few
// ---------------------------------------------------------------------------

function loadFunnelConfig() {
  const defaults = {
    batchResearchSize: 3,
    minResearchScore: 7.0,
    maxRenderDeploys: 5,
    validationWindowDays: 14,
    validationExtensionDays: 7,
    promotionScoreThreshold: 40,
    promotionMinHardMins: 2,
    cullZeroTractionDays: 30,
    displacementScoreMargin: 10,
    validationMaturity: {
      mode: 'adaptive',
      bootstrapUntilBuilt: 3,
      learningUntilBuilt: 8,
      bootstrap: {
        promotionScoreThreshold: 18,
        promotionMinHardMins: 1,
        validationWindowDays: 7,
        minSignups: 3,
        minConversionRate: 0.03,
        minHighIntentResponses: 1,
        minQualifiedLeads: 1
      },
      learning: {
        promotionScoreThreshold: 28,
        promotionMinHardMins: 2,
        validationWindowDays: 10,
        minSignups: 6,
        minConversionRate: 0.04,
        minHighIntentResponses: 2,
        minQualifiedLeads: 1
      },
      scale: {
        promotionScoreThreshold: 40,
        promotionMinHardMins: 2,
        validationWindowDays: 14,
        minSignups: 10,
        minConversionRate: 0.05,
        minHighIntentResponses: 3,
        minQualifiedLeads: 2
      }
    }
  };
  try {
    const configPath = path.join(BASE_DIR, 'config', 'funnel-config.json');
    if (fs.existsSync(configPath)) {
      const fileConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      return {
        ...defaults,
        ...fileConfig,
        validationMaturity: {
          ...defaults.validationMaturity,
          ...(fileConfig.validationMaturity || {}),
          bootstrap: {
            ...defaults.validationMaturity.bootstrap,
            ...((fileConfig.validationMaturity && fileConfig.validationMaturity.bootstrap) || {})
          },
          learning: {
            ...defaults.validationMaturity.learning,
            ...((fileConfig.validationMaturity && fileConfig.validationMaturity.learning) || {})
          },
          scale: {
            ...defaults.validationMaturity.scale,
            ...((fileConfig.validationMaturity && fileConfig.validationMaturity.scale) || {})
          }
        }
      };
    }
  } catch (e) { /* ignore */ }
  return defaults;
}

function computeValidationMaturity(state, config = loadFunnelConfig()) {
  const maturity = config.validationMaturity || {};
  const entries = Object.values(state || {}).filter(Boolean);
  const builtCount = entries.filter((dayState) => dayState.build && dayState.build.status === 'complete').length;
  const deployedCount = entries.filter((dayState) => dayState.deploy && dayState.deploy.status === 'complete').length;
  const paidCount = entries.filter((dayState) => Number(dayState.billing && dayState.billing.activeSubscriptions || 0) > 0).length;

  let stage = 'scale';
  if (maturity.mode === 'bootstrap') stage = 'bootstrap';
  else if (maturity.mode === 'learning') stage = 'learning';
  else if (maturity.mode === 'scale') stage = 'scale';
  else if (builtCount < Number(maturity.bootstrapUntilBuilt || 3)) stage = 'bootstrap';
  else if (builtCount < Number(maturity.learningUntilBuilt || 8) || paidCount < 2) stage = 'learning';

  const stageConfig = maturity[stage] || {};
  return {
    stage,
    builtCount,
    deployedCount,
    paidCount,
    promotionScoreThreshold: Number(stageConfig.promotionScoreThreshold || config.promotionScoreThreshold || 40),
    promotionMinHardMins: Number(stageConfig.promotionMinHardMins || config.promotionMinHardMins || 2),
    validationWindowDays: Number(stageConfig.validationWindowDays || config.validationWindowDays || 14),
    minSignups: Number(stageConfig.minSignups ?? 10),
    minConversionRate: Number(stageConfig.minConversionRate ?? 0.05),
    minHighIntentResponses: Number(stageConfig.minHighIntentResponses ?? 3),
    minQualifiedLeads: Number(stageConfig.minQualifiedLeads ?? 2)
  };
}

/**
 * Expand a completed research report into multiple product entries (batch).
 * Each pain point with score >= minResearchScore becomes its own product in the funnel.
 */
function expandResearchToBatch(date, state) {
  const dayState = state[date];
  if (!dayState || dayState.research.status !== 'complete') return;
  if (dayState._batchExpanded) return; // already expanded

  const config = loadFunnelConfig();
  const researchPath = path.join(BASE_DIR, 'research', `${date}-pain-points.md`);
  if (!fs.existsSync(researchPath)) return;

  const brief = parseResearchBrief(researchPath);
  if (!brief || !brief.painPoints || brief.painPoints.length <= 1) {
    dayState._batchExpanded = true;
    return;
  }

  // First pain point is already handled by the primary date key
  const batchSize = Math.min(config.batchResearchSize, brief.painPoints.length);
  let expanded = 0;

  for (let i = 1; i < batchSize; i++) {
    const pp = brief.painPoints[i];
    if (!pp || (pp.score && pp.score < config.minResearchScore)) continue;

    const batchKey = getBatchKey(date, i);
    if (state[batchKey]) continue; // already exists

    // Create a new product entry for this pain point
    const batchState = getPipelineDayState(state, batchKey);
    batchState.research.status = 'complete'; // inherits research from parent
    batchState.topScore = pp.score || 7;
    batchState.topProduct = pp.productName || pp.name;
    batchState.slug = pp.slug || (pp.productName || pp.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').substring(0, 50);
    batchState.approved = true; // auto-approve for validation (it's cheap)
    batchState.funnelStage = 'validate';
    batchState.funnelStageChangedAt = new Date().toISOString();
    batchState.batchIndex = i;
    batchState.batchSourceDate = date;

    // Generate product brief for this pain point
    if (batchState.slug) {
      const productDir = path.join(BASE_DIR, 'products', `${batchKey}-${batchState.slug}`);
      if (!fs.existsSync(productDir)) fs.mkdirSync(productDir, { recursive: true });
      const briefContent = generateProductBrief(brief, i);
      if (briefContent) {
        const briefPath = path.join(productDir, 'PRODUCT-BRIEF.md');
        fs.writeFileSync(briefPath, briefContent, 'utf8');
        batchState.productBrief = { file: `products/${batchKey}-${batchState.slug}/PRODUCT-BRIEF.md`, generatedAt: new Date().toISOString() };
        syncFactoryHandoffPacket({ date: batchKey, slug: batchState.slug, rank: i, dayState: batchState, researchBrief: brief });
      }
    }

    expanded++;
    console.log(`[funnel] Batch product #${i + 1}: ${batchState.topProduct} (score: ${batchState.topScore}) → ${batchKey}`);
  }

  dayState._batchExpanded = true;
  if (expanded > 0) {
    console.log(`[funnel] Expanded ${date} research into ${expanded + 1} products`);
    savePipelineState(state);
  }
}

/**
 * Evaluate whether a validate-stage product should be promoted or culled.
 */
function evaluatePromotion(dayState, state = {}) {
  const config = loadFunnelConfig();
  const maturity = computeValidationMaturity(state, config);
  const monitor = dayState.monitor || {};
  const score = monitor.demandScore || 0;

  // Manual override
  if (monitor.reviewStatus === 'approved' || monitor.forceBuild) return 'promote';

  // Check hard minimums
  const monitorThresholds = {
    ...monitor,
    minSignups: maturity.minSignups,
    minConversionRate: maturity.minConversionRate,
    minHighIntentResponses: maturity.minHighIntentResponses,
    minQualifiedLeads: maturity.minQualifiedLeads
  };
  const { result } = evaluateHardMinimums(monitorThresholds);
  const hardMinsPassed = result === 'pass' ? 4 : (result === 'review' ? 2 : 0);

  // Auto-promote: score >= threshold AND enough hard minimums
  if (score >= maturity.promotionScoreThreshold && hardMinsPassed >= maturity.promotionMinHardMins) {
    return 'promote';
  }

  // Check validation window expiry
  const stageStart = dayState.funnelStageChangedAt || dayState.approvedAt;
  if (!stageStart) return 'wait';
  const daysSinceValidation = (Date.now() - new Date(stageStart).getTime()) / (1000 * 60 * 60 * 24);
  const window = dayState.validationWindowDays || maturity.validationWindowDays;

  if (daysSinceValidation >= window) {
    if (score < 10) return 'cull';
    if (score < maturity.promotionScoreThreshold) {
      // Some signal but not enough — extend once
      if (!dayState._validationExtended) return 'extend';
      return 'cull';
    }
    return 'promote'; // decent traction despite timeout
  }

  return 'wait';
}

/**
 * Enforce deploy cap. Returns { allowed, displace? } where displace is the date key to teardown.
 */
function enforceDeployCap(state, candidateDate) {
  const config = loadFunnelConfig();
  const maxDeploys = config.maxRenderDeploys || 5;

  const activeDeploys = Object.entries(state)
    .filter(([k, ds]) => ds && ds.deploy && ds.deploy.status === 'complete' && ds.funnelStage !== 'graveyard');

  if (activeDeploys.length < maxDeploys) {
    return { allowed: true };
  }

  // Cap reached — find worst performer
  const channelScores = loadChannelScores();
  const ranked = activeDeploys
    .map(([key, ds]) => {
      try {
        const priority = computePostLaunchPriority(ds, key, channelScores);
        return { key, dayState: ds, score: priority.score };
      } catch (e) { return { key, dayState: ds, score: 0 }; }
    })
    .sort((a, b) => a.score - b.score);

  const worst = ranked[0];
  if (!worst) return { allowed: false, reason: 'No deployments found to displace' };

  const candidate = state[candidateDate];
  const margin = config.displacementScoreMargin || 10;

  if ((candidate.monitor.demandScore || 0) > ((worst.dayState.monitor && worst.dayState.monitor.demandScore) || 0) + margin) {
    return { allowed: true, displace: worst.key };
  }

  return { allowed: false, reason: `Deploy cap ${maxDeploys} reached. Candidate not strong enough to displace ${worst.dayState.topProduct || worst.key}` };
}

/**
 * Teardown a deployed product (suspend Render, move to graveyard).
 */
async function teardownDeployedProduct(dateKey, dayState, reason) {
  console.log(`[funnel] Tearing down ${dayState.topProduct || dateKey}: ${reason}`);

  // Suspend Render service if we have the ID
  if (dayState.deploy && dayState.deploy.renderServiceId) {
    try {
      const { suspendRenderService } = require('../integrations/deployService');
      await suspendRenderService(dayState.deploy.renderServiceId);
      dayState.deploy.suspendedAt = new Date().toISOString();
      console.log(`[funnel] Render service ${dayState.deploy.renderServiceId} suspended`);
    } catch (e) {
      console.error(`[funnel] Failed to suspend Render service: ${e.message}`);
    }
  }

  dayState.funnelStage = 'graveyard';
  dayState.funnelStageChangedAt = new Date().toISOString();
  dayState.culledAt = new Date().toISOString();
  dayState.cullReason = reason;

  // Record outcome in niche intelligence
  try {
    const { recordOutcome } = require('../knowledge/learningLoop');
    recordOutcome(dateKey, dayState);
  } catch (e) { /* non-fatal */ }

  // Log via security audit
  try {
    const { logSecurityEvent } = require('../selfmod/contentSanitizer');
    logSecurityEvent('product_culled', { product: dayState.topProduct || dateKey, reason });
  } catch (e) { /* ignore */ }
}

/**
 * Daily funnel sweep — evaluate promotions, culling, deploy cap across all products.
 */
async function runFunnelSweep() {
  const state = loadPipelineState();
  reconcilePipelineState(state);
  const config = loadFunnelConfig();
  let changes = 0;

  for (const [key, dayState] of Object.entries(state)) {
    if (!dayState || !dayState.funnelStage) continue;

    // === Validate-stage: check for promotion or cull ===
    if (dayState.funnelStage === 'validate') {
      // Refresh demand score
      if (dayState.slug) {
        const entries = loadWaitlistForSlug(dayState.slug);
        dayState.monitor.signups = entries.length;
        dayState.monitor.qualifiedLeads = computeQualifiedLeads(entries);
        const { total, breakdown } = computeDemandScore(dayState.monitor, entries);
        dayState.monitor.demandScore = total;
        dayState.monitor.scoreBreakdown = breakdown;
      }

      const decision = evaluatePromotion(dayState, state);
      if (decision === 'promote') {
        dayState.funnelStage = 'build';
        dayState.funnelStageChangedAt = new Date().toISOString();
        dayState.approved = true;
        console.log(`[funnel] PROMOTED: ${dayState.topProduct || key} (score: ${dayState.monitor.demandScore})`);
        changes++;
      } else if (decision === 'cull') {
        dayState.funnelStage = 'graveyard';
        dayState.funnelStageChangedAt = new Date().toISOString();
        dayState.culledAt = new Date().toISOString();
        dayState.cullReason = 'validation_timeout';
        console.log(`[funnel] CULLED: ${dayState.topProduct || key} (score: ${dayState.monitor.demandScore})`);
        changes++;
      } else if (decision === 'extend') {
        dayState._validationExtended = true;
        const maturity = computeValidationMaturity(state, config);
        dayState.validationWindowDays = (dayState.validationWindowDays || maturity.validationWindowDays) + (config.validationExtensionDays || 7);
        console.log(`[funnel] EXTENDED: ${dayState.topProduct || key} validation window to ${dayState.validationWindowDays} days`);
        changes++;
      }
    }

    // === Iterate-stage: check for zero traction ===
    if (dayState.funnelStage === 'iterate' && dayState.deploy && dayState.deploy.status === 'complete') {
      const deployedAt = dayState.deploy.completedAt || dayState.outcomes && dayState.outcomes.deployed ? dayState.funnelStageChangedAt : null;
      if (deployedAt) {
        const daysSinceDeploy = (Date.now() - new Date(deployedAt).getTime()) / (1000 * 60 * 60 * 24);
        if (daysSinceDeploy >= (config.cullZeroTractionDays || 30)) {
          const billing = dayState.billing || {};
          const hasRevenue = (billing.activeSubscriptions || 0) > 0 || (billing.activeMrr || 0) > 0;
          const demandScore = dayState.monitor && dayState.monitor.demandScore || 0;
          if (!hasRevenue && demandScore < 20) {
            await teardownDeployedProduct(key, dayState, 'zero_traction_30d');
            changes++;
          }
        }
      }
    }
  }

  if (changes > 0) savePipelineState(state);
  console.log(`[funnel] Sweep complete: ${changes} changes`);
  return changes;
}

/**
 * Priority ordering for funnel stages (lower = processed first).
 */
function funnelStagePriority(stage) {
  const order = { iterate: 0, deploy: 1, build: 2, validate: 3, research: 4, graveyard: 99 };
  return order[stage] !== undefined ? order[stage] : 50;
}

async function checkPipeline() {
  const today = new Date().toISOString().split('T')[0];
  const hour = new Date().getHours();
  setLastPipelineCheck(new Date().toISOString());

  if (hour < 6 || hour > 22) return;

  await runSelfImprovement();

  const state = loadPipelineState();

  // === FUNNEL: Research throttle — only start new research per researchFrequencyDays ===
  const funnelCfg = loadFunnelConfig();
  const researchFreq = funnelCfg.researchFrequencyDays || 7;
  let shouldResearchToday = true;

  if (researchFreq > 1 && !state[today]) {
    // Find the most recent research date
    const researchDates = Object.keys(state)
      .filter(k => state[k] && state[k].research && state[k].research.status === 'complete' && k !== today)
      .sort()
      .reverse();

    if (researchDates.length > 0) {
      const lastResearchDate = new Date(researchDates[0] + 'T00:00:00');
      const daysSinceLast = (new Date(today + 'T00:00:00') - lastResearchDate) / (1000 * 60 * 60 * 24);
      if (daysSinceLast < researchFreq) {
        shouldResearchToday = false;
      }
    }
  }

  if (shouldResearchToday) {
    await runPipelineForDate(today, state); // runs research for today
    expandResearchToBatch(today, state);
  }

  // === FUNNEL: Process all active batch products for today ===
  const todayBatchKeys = getBatchKeysForDate(today, state).filter(k => k !== today);
  for (const batchKey of todayBatchKeys) {
    await runPipelineForDate(batchKey, state);
  }

  // === FUNNEL: Continue processing today's product if it exists (even on non-research days) ===
  if (!shouldResearchToday && state[today]) {
    await runPipelineForDate(today, state);
  }

  // === FUNNEL: Process validation-stage products from previous days ===
  const activeValidations = Object.entries(state)
    .filter(([key, ds]) => ds && ds.slug && ds.funnelStage === 'validate' && !ds.skipped && !key.startsWith(today))
    .sort((a, b) => ((b[1].monitor && b[1].monitor.demandScore) || 0) - ((a[1].monitor && a[1].monitor.demandScore) || 0));

  for (const [key] of activeValidations) {
    try { await runPipelineForDate(key, state); } catch (e) { console.error(`[pipeline] Funnel validate error for ${key}:`, e.message); }
  }

  // === FUNNEL: Process build-stage products ===
  const activeBuilds = Object.entries(state)
    .filter(([key, ds]) => ds && ds.slug && ds.funnelStage === 'build' && !ds.skipped);

  for (const [key] of activeBuilds) {
    try { if (key !== today) await runPipelineForDate(key, state); } catch (e) { console.error(`[pipeline] Funnel build error for ${key}:`, e.message); }
  }

  const rankedPastCandidates = await rankPastIterationCandidates(state, today);
  if (rankedPastCandidates.length > 0) {
    const rankingPreview = rankedPastCandidates
      .slice(0, 5)
      .map(({ priority }) => `${priority.date}:${priority.name}=${priority.score} [${priority.reasons.slice(0, 2).join(', ') || 'baseline'}]`)
      .join(' | ');
    console.log(`[pipeline] Iteration priority: ${rankingPreview}`);
  }

  for (const candidate of rankedPastCandidates) {
    if (!candidate.dayState.iterate) candidate.dayState.iterate = { status: 'pending', iteration: 0 };
    candidate.dayState.iterate.priorityScore = candidate.priority.score;
    candidate.dayState.iterate.priorityReasons = candidate.priority.reasons;
    candidate.dayState.iterate.priorityActionClass = candidate.priority.actionClass;
    candidate.dayState.iterate.priorityRecommendation = candidate.priority.recommendation;
    candidate.dayState.iterate.priorityStrategyNote = candidate.priority.strategyNote;
    updateThemeHistory(candidate.dayState.iterate, candidate.priority);
    console.log(`[pipeline] Next iteration target ${candidate.date}: ${candidate.priority.name} [${candidate.priority.actionClass}] -> ${candidate.priority.recommendation}`);
    await runPipelineForDate(candidate.date, state);
  }

  checkForTimeouts(today, state);
  reconcilePipelineState(state);

  const agentMap = {
    researcher: 'research', writer: 'spec', coder: 'build',
    debugger: 'debug', marketing: ['marketingPlan', 'landingPage'], content: 'content'
  };
  for (const [agentKey, steps] of Object.entries(agentMap)) {
    const stepList = Array.isArray(steps) ? steps : [steps];
    const allDone = stepList.every(s => {
      const st = state[today] && state[today][s] ? state[today][s].status : 'pending';
      return st === 'complete' || st === 'pending';
    });
    if (allDone && activeAgents[agentKey] && activeAgents[agentKey].status === 'running') {
      updateAgentStatus(agentKey, null);
    }
  }

  savePipelineState(state);

  const dayState = state[today];
  if (dayState) {
    const steps = ['research', 'marketingPlan', 'landingPage', 'content', 'monitor', 'spec', 'build', 'debug', 'deploy', 'iterate'];
    const statuses = steps.map(s => `${s.replace('Plan','').substring(0,4)}:${(dayState[s] || {}).status || '?'}`).join(' ');
    const anyActive = steps.some(s => dayState[s] && dayState[s].status === 'running');
    if (anyActive) console.log(`[pipeline] ${today}: ${statuses}`);
  }
}

/**
 * Ensure at least one iteration per day for deployed products.
 * Called by the daily 9 AM scheduler sweep.
 */
async function ensureDailyIterations() {
  const state = loadPipelineState();
  const today = new Date().toISOString().split('T')[0];
  let requeued = 0;

  for (const [date, dayState] of Object.entries(state)) {
    if (!dayState.slug) continue;
    if (!dayState.deploy || dayState.deploy.status !== 'complete') continue;
    if (!dayState.iterate) continue;

    const iter = dayState.iterate;

    // Skip if iteration is currently in progress
    if (['reviewing', 'improving', 'testing', 'redeploying', 'running'].includes(iter.status)) continue;

    // Check if iteration happened in the last 24 hours
    const lastDate = iter.lastIterationDate ? new Date(iter.lastIterationDate) : null;
    const hoursSince = lastDate ? (Date.now() - lastDate.getTime()) / (1000 * 60 * 60) : 999;
    if (hoursSince < 24) continue;

    // For waiting/waiting_for_signals: check if signals exist
    if (iter.status === 'waiting' || iter.status === 'waiting_for_signals') {
      const phase = iter.phase || 'active';
      // Maintenance phase: only re-enter if signals exist
      if (phase === 'maintenance') {
        // Import is already at top level via stepHandlers
        const feedbackDir = path.join(BASE_DIR, 'products', 'feedback', dayState.slug);
        const hasNewFeedback = fs.existsSync(feedbackDir) && fs.readdirSync(feedbackDir).some(f => {
          try { return fs.statSync(path.join(feedbackDir, f)).mtimeMs > (lastDate ? lastDate.getTime() : 0); } catch (e) { return false; }
        });
        if (!hasNewFeedback) continue;
      }
      // Active phase: always re-enter after 24h
    }

    // Re-queue for iteration
    iter.status = 'review_next';
    requeued++;
    console.log(`[daily-iterate] Re-queued ${dayState.topProduct || dayState.slug} for iteration (${hoursSince.toFixed(0)}h since last)`);
  }

  if (requeued > 0) {
    savePipelineState(state);
    console.log(`[daily-iterate] Re-queued ${requeued} products for daily iteration`);
  }
}

module.exports = {
  checkPipeline,
  runPipelineForDate,
  runSelfImprovement,
  runMetaResearch,
  rankPastIterationCandidates,
  computePostLaunchPriority,
  ensureDailyIterations,
  runFunnelSweep,
  expandResearchToBatch,
  evaluatePromotion,
  computeValidationMaturity,
  enforceDeployCap,
  teardownDeployedProduct,
  loadFunnelConfig
};
