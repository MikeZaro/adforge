const express = require('express');
const fs = require('fs');
const path = require('path');
const { requireDashboardAdmin } = require('../middleware/adminAuth');
const { BASE_DIR } = require('../../shared/config');
const { loadPipelineState } = require('../../services/pipeline/pipelineState');
const { listSubscriptions, summarizeSubscriptionsByProduct } = require('../../services/integrations/stripeService');
const { normalizeWaitlistData, summarizeWaitlist } = require('../../services/integrations/waitlistService');
const { getFeedbackSummary } = require('../../services/feedback/feedbackStore');
const { loadChannelScores } = require('../../services/pipeline/channelScoring');
const { rankPastIterationCandidates } = require('../../services/pipeline/pipelineService');
const { aggregateProductUsageBySlug } = require('../../services/analytics/productUsageAnalytics');
const { buildLifecycleActions, attachLifecycleDrafts } = require('../../services/automation/lifecycleAutomation');
const { buildActionId, enrichCustomerOpsActions, setCustomerOpsStatus, loadCustomerOpsState, markCustomerOpsPublicPosted } = require('../../services/automation/customerOpsQueue');
const { enrichCustomerOpsRecipients } = require('../../services/automation/customerOpsRecipients');
const { buildGrowthQueue } = require('../../services/automation/growthDecisionEngine');
const { buildGrowthActionId, enrichGrowthQueueActions, setGrowthActionStatus } = require('../../services/automation/growthQueue');
const { buildPricingActionId, enrichPricingActions, loadPricingQueueState, setPricingActionStatus } = require('../../services/automation/pricingQueue');
const { loadGrowthExecutionConfig } = require('../../services/automation/growthExecution');
const { getRecentFactoryEvents } = require('../../services/observability/factoryEvents');
const { buildPricingIntelligence } = require('../../services/pricing/pricingIntelligence');
const { loadProxyUsageCostsByProduct, buildCostIntelligence } = require('../../services/analytics/costIntelligence');

const router = express.Router();
const WAITLIST_DIR = path.join(BASE_DIR, 'products', 'waitlists');
const SUPPORT_DIR = path.join(BASE_DIR, 'dashboard', 'support');
const PROXY_DB_PATH = path.join(BASE_DIR, 'services', 'proxy', 'data', 'proxy.db');

let revenueCache = { fetchedAt: 0, data: { count: 0, mrr: 0 } };

const STEPS = ['research', 'marketingPlan', 'landingPage', 'content', 'monitor', 'spec', 'build', 'debug', 'deploy', 'iterate'];

function computeFactoryScore(day) {
  let score = 0;
  const breakdown = {
    build: 0,
    debug: 0,
    compliance: 0,
    deployApproval: 0,
    deploy: 0,
    revenuePath: 0
  };

  if (day.build && day.build.status === 'complete') { score += 20; breakdown.build = 20; }
  if (day.debug && day.debug.status === 'complete') { score += 20; breakdown.debug = 20; }
  if (day.debug && day.debug.factoryCompliance) {
    breakdown.compliance = day.debug.factoryCompliance.passed ? 25 : Math.max(5, 25 - (day.debug.factoryCompliance.critical * 5));
    score += breakdown.compliance;
  }
  if (day.approvedForDeploy) { score += 10; breakdown.deployApproval = 10; }
  if (day.deploy && day.deploy.status === 'complete') { score += 15; breakdown.deploy = 15; }

  const hasRevenuePath =
    (day.debug && day.debug.status === 'complete') &&
    (day.build && day.build.status === 'complete');
  if (hasRevenuePath) { score += 10; breakdown.revenuePath = 10; }

  return {
    total: Math.max(0, Math.min(100, score)),
    breakdown
  };
}

function loadSupportRequests(slug) {
  if (!slug || !fs.existsSync(SUPPORT_DIR)) return [];
  try {
    return fs.readdirSync(SUPPORT_DIR)
      .filter(name => name.endsWith('.json'))
      .map(name => JSON.parse(fs.readFileSync(path.join(SUPPORT_DIR, name), 'utf8')))
      .filter(entry => entry && entry.slug === slug);
  } catch (e) {
    return [];
  }
}

function computePostLaunchScore(product, feedbackSummary, supportRequests, channelScores) {
  const breakdown = {
    distribution: 0,
    feedbackHealth: 0,
    supportLoad: 0,
    revenueReadiness: 0
  };

  const relatedChannels = (channelScores.channels || []).filter(channel =>
    Array.isArray(channel.products) && channel.products.includes(product.slug)
  );
  const bestChannelScore = relatedChannels.reduce((max, channel) => Math.max(max, channel.score || 0), 0);
  breakdown.distribution = Math.min(bestChannelScore, 25);

  const bugs = (feedbackSummary.byCategory && ((feedbackSummary.byCategory.bug || 0) + (feedbackSummary.byCategory.error || 0))) || 0;
  const featureRequests = (feedbackSummary.byCategory && (feedbackSummary.byCategory.feature_request || 0)) || 0;
  breakdown.feedbackHealth = Math.max(0, 25 - (bugs * 5)) + Math.min(featureRequests, 5);
  breakdown.feedbackHealth = Math.min(breakdown.feedbackHealth, 25);

  const unanswered = supportRequests.filter(entry => entry.status !== 'answered').length;
  breakdown.supportLoad = Math.max(0, 25 - (unanswered * 5));

  if (product.deployStatus === 'deployed') breakdown.revenueReadiness += 8;
  if (product.factoryScore >= 70) breakdown.revenueReadiness += 7;
  if (product.pilotInterests > 0) breakdown.revenueReadiness += 5;
  if (product.revenueSignal && product.revenueSignal.count > 0) breakdown.revenueReadiness += 5;

  const total = Object.values(breakdown).reduce((sum, value) => sum + value, 0);
  const blockers = [];
  if (bestChannelScore < 10) blockers.push('Weak distribution traction');
  if (bugs > 0) blockers.push(`${bugs} bug/error feedback item(s)`);
  if (unanswered > 0) blockers.push(`${unanswered} unanswered support request(s)`);
  if (product.deployStatus !== 'deployed') blockers.push('Not deployed yet');
  if (!product.revenueSignal || product.revenueSignal.count === 0) blockers.push('No attributed subscriptions yet');

  return {
    total: Math.max(0, Math.min(100, total)),
    breakdown,
    blockers
  };
}

function loadWaitlist(slug) {
  if (!slug) return [];
  const file = path.join(WAITLIST_DIR, `${slug}.json`);
  if (!fs.existsSync(file)) return [];

  try {
    return normalizeWaitlistData(JSON.parse(fs.readFileSync(file, 'utf8'))).emails;
  } catch (e) {
    return [];
  }
}

function countBySource(entries) {
  const counts = { organic: 0, social: 0, referral: 0, direct: 0, email: 0, paid: 0, unknown: 0 };
  for (const entry of entries) {
    const key = entry.sourceType || 'unknown';
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function getCurrentStep(day) {
  if (!day) return 'Pending';
  if (day.skipped) return 'Skipped';
  if (day.deploy && day.deploy.status === 'complete') return 'Deployed';
  if (day.monitor && day.monitor.status === 'needs_review') return 'Needs Review';
  if (day.monitor && day.monitor.status === 'gate_passed' && (!day.spec || day.spec.status === 'pending')) return 'Ready for Build';

  for (const step of STEPS) {
    const status = day[step] && day[step].status;
    if (status === 'running' || status === 'waiting' || status === 'active' || status === 'reviewing' || status === 'improving' || status === 'testing' || status === 'redeploying' || status === 'review_next') {
      return step;
    }
  }

  for (let i = STEPS.length - 1; i >= 0; i--) {
    const status = day[STEPS[i]] && day[STEPS[i]].status;
    if (status === 'complete' || status === 'gate_passed' || status === 'paused') {
      return STEPS[i];
    }
  }

  return 'Pending';
}

function computeProgress(day) {
  return STEPS.reduce((sum, step) => {
    const status = day[step] && day[step].status;
    return sum + ((status === 'complete' || status === 'gate_passed' || status === 'paused') ? 1 : 0);
  }, 0);
}

function buildStatus(day) {
  const build = day.build && day.build.status;
  const debug = day.debug && day.debug.status;
  const iterate = day.iterate && day.iterate.status;

  if (build === 'running' || debug === 'running' || ['reviewing', 'improving', 'testing', 'redeploying'].includes(iterate)) return 'building';
  if (build === 'complete' && debug === 'complete') return 'healthy';
  if (build === 'failed' || debug === 'failed') return 'failed';
  if (day.monitor && ['waiting', 'needs_review', 'gate_passed'].includes(day.monitor.status) && (!day.build || day.build.status === 'pending')) return 'queued';
  return 'idle';
}

function deployStatus(day) {
  if (day.deploy && day.deploy.status === 'complete') return 'deployed';
  if (day.debug && day.debug.status === 'complete' && !day.approvedForDeploy) return 'ready';
  if (day.build && day.build.status === 'complete') return 'awaiting_debug';
  return 'pending';
}

function buildThemeKpis(actionClass, day, revenueSignal, lifecycle, supportRequests, feedbackSummary) {
  const unansweredSupport = supportRequests.filter(entry => entry.status !== 'answered').length;
  const bugCount = (feedbackSummary.byCategory && ((feedbackSummary.byCategory.bug || 0) + (feedbackSummary.byCategory.error || 0))) || 0;
  const featureCount = (feedbackSummary.byCategory && (feedbackSummary.byCategory.feature_request || 0)) || 0;
  const qualifiedLeads = day.monitor && day.monitor.qualifiedLeads || 0;
  const signups = day.monitor && day.monitor.signups || 0;
  const uniquePageViews = day.monitor && day.monitor.uniquePageViews || 0;
  const repliesOrClicks = day.monitor && day.monitor.repliesOrClicks || 0;
  const pilotInterests = day.monitor && day.monitor.pilotInterests || 0;
  const paymentFailures = day.billing && day.billing.paymentFailures || 0;
  const activeCustomers = lifecycle && lifecycle.active || revenueSignal.count || 0;
  const pastDueCustomers = lifecycle && lifecycle.pastDue || 0;
  const canceledCustomers = lifecycle && lifecycle.canceled || 0;
  const checkoutCompleted = lifecycle && lifecycle.checkoutCompleted || 0;
  const conversionRate = uniquePageViews > 0 ? Math.round((signups / uniquePageViews) * 100) : 0;
  const activationRate = signups > 0 ? Math.round((repliesOrClicks / signups) * 100) : 0;

  const base = [
    { label: 'Active Paid', value: activeCustomers },
    { label: 'Support Backlog', value: unansweredSupport },
    { label: 'Bug Pressure', value: bugCount }
  ];

  const map = {
    billing_recovery: [
      { label: 'Payment Failures', value: paymentFailures },
      { label: 'Past Due', value: pastDueCustomers },
      { label: 'Active Paid', value: activeCustomers }
    ],
    retention_recovery: [
      { label: 'Past Due', value: pastDueCustomers },
      { label: 'Support Backlog', value: unansweredSupport },
      { label: 'Activation Rate', value: `${activationRate}%` }
    ],
    churn_prevention: [
      { label: 'Canceled', value: canceledCustomers },
      { label: 'Bug Pressure', value: bugCount },
      { label: 'Support Backlog', value: unansweredSupport }
    ],
    revenue_protection: [
      { label: 'Active Paid', value: activeCustomers },
      { label: 'Bug Pressure', value: bugCount },
      { label: 'Payment Failures', value: paymentFailures }
    ],
    retention_support: [
      { label: 'Support Backlog', value: unansweredSupport },
      { label: 'Active Paid', value: activeCustomers },
      { label: 'Just Converted', value: checkoutCompleted }
    ],
    scale_paid_traction: [
      { label: 'Active Paid', value: activeCustomers },
      { label: 'MRR', value: `$${Math.round(revenueSignal.mrr || 0)}` },
      { label: 'Conversion Rate', value: `${conversionRate}%` }
    ],
    pricing_optimization: [
      { label: 'Active Paid', value: activeCustomers },
      { label: 'MRR', value: `$${Math.round(revenueSignal.mrr || 0)}` },
      { label: 'Payment Failures', value: paymentFailures }
    ],
    pricing_recovery: [
      { label: 'Conversion Rate', value: `${conversionRate}%` },
      { label: 'Payment Failures', value: paymentFailures },
      { label: 'Qualified Leads', value: qualifiedLeads }
    ],
    bug_fixing: [
      { label: 'Bug Pressure', value: bugCount },
      { label: 'Support Backlog', value: unansweredSupport },
      { label: 'Feature Pressure', value: featureCount }
    ],
    support_clearance: [
      { label: 'Support Backlog', value: unansweredSupport },
      { label: 'Bug Pressure', value: bugCount },
      { label: 'Active Paid', value: activeCustomers }
    ],
    launch_readiness: [
      { label: 'Qualified Leads', value: qualifiedLeads },
      { label: 'Pilot Interest', value: pilotInterests },
      { label: 'Conversion Rate', value: `${conversionRate}%` }
    ],
    distribution_scaling: [
      { label: 'Qualified Leads', value: qualifiedLeads },
      { label: 'Conversion Rate', value: `${conversionRate}%` },
      { label: 'Activation Rate', value: `${activationRate}%` }
    ],
    feature_delivery: [
      { label: 'Feature Pressure', value: featureCount },
      { label: 'Qualified Leads', value: qualifiedLeads },
      { label: 'Active Paid', value: activeCustomers }
    ],
    finish_launch: [
      { label: 'Qualified Leads', value: qualifiedLeads },
      { label: 'Pilot Interest', value: pilotInterests },
      { label: 'Unique Views', value: uniquePageViews }
    ],
    onboarding_conversion: [
      { label: 'Signups', value: signups },
      { label: 'Conversion Rate', value: `${conversionRate}%` },
      { label: 'Activation Rate', value: `${activationRate}%` }
    ],
    core_experience: base
  };

  return map[actionClass] || base;
}

function buildCustomerOpsCurrentSnapshot(product) {
  const usage = product && product.usage ? product.usage : {};
  const retention = product && product.retention ? product.retention : {};
  const lifecycle = product && product.lifecycle ? product.lifecycle : {};
  const community = product && product.communitySnapshot ? product.communitySnapshot : {};
  const communityFlags = community.byFlag || {};
  return {
    signedUp: usage.signedUp || 0,
    activated: usage.activated || 0,
    repeatUsers: usage.repeatUsers || 0,
    activePaid: lifecycle.active || 0,
    pastDue: lifecycle.pastDue || 0,
    canceled: lifecycle.canceled || 0,
    dormantUsers: retention.dormantUsers || 0,
    churnRiskUsers: retention.churnRiskUsers || 0,
    paidUsers: usage.paidUsers || 0,
    communityFlagged: community.flaggedReplies || 0,
    communityQuestions: communityFlags.question || 0,
    communityComplaints: communityFlags.complaint || 0,
    communityFeatureRequests: communityFlags.feature_request || 0
  };
}

function buildCustomerOpsOutcome(action, task, product) {
  const baseline = (task && task.action && task.action.baselineSnapshot)
    || action.baselineSnapshot
    || null;
  const targetMetric = (task && task.action && task.action.targetMetric)
    || action.targetMetric
    || null;
  if (!baseline || !targetMetric || !product) return null;

  const current = buildCustomerOpsCurrentSnapshot(product);
  const before = Number(baseline[targetMetric] || 0);
  const after = Number(current[targetMetric] || 0);
  const delta = after - before;
  const invert = new Set(['pastDue', 'canceled', 'dormantUsers', 'churnRiskUsers']);
  const improved = invert.has(targetMetric) ? delta < 0 : delta > 0;
  const metricLabels = {
    signedUp: 'signed up',
    activated: 'activated',
    repeatUsers: 'repeat users',
    activePaid: 'active paid',
    pastDue: 'past due',
    canceled: 'canceled',
    dormantUsers: 'dormant users',
    churnRiskUsers: 'churn-risk users',
    paidUsers: 'paid users',
    communityFlagged: 'flagged community replies',
    communityQuestions: 'public questions',
    communityComplaints: 'public complaints',
    communityFeatureRequests: 'community feature requests'
  };

  const highlights = [];
  if (improved && delta !== 0) {
    const value = Math.abs(delta);
    const direction = invert.has(targetMetric) ? 'down' : 'up';
    highlights.push(`${metricLabels[targetMetric] || targetMetric} ${direction} by ${value}`);
  }
  if (!improved && delta !== 0) {
    const value = Math.abs(delta);
    const direction = invert.has(targetMetric) ? 'up' : 'down';
    highlights.push(`${metricLabels[targetMetric] || targetMetric} moved ${direction} by ${value}`);
  }

  return {
    targetMetric,
    before,
    after,
    delta,
    improved,
    highlights
  };
}

async function getRevenueSummary() {
  const now = Date.now();
  if (now - revenueCache.fetchedAt < 60000) {
    return revenueCache.data;
  }

  try {
    const subscriptions = await listSubscriptions();
    const mrr = subscriptions.reduce((sum, sub) => {
      const items = sub.items && sub.items.data ? sub.items.data : [];
      return sum + items.reduce((itemSum, item) => itemSum + ((item.price && item.price.unit_amount) || 0), 0);
    }, 0);

    revenueCache = {
      fetchedAt: now,
      data: {
        count: subscriptions.length,
        mrr: Math.round((mrr / 100) * 100) / 100
      }
    };
  } catch (e) {
    revenueCache = { fetchedAt: now, data: { count: 0, mrr: 0 } };
  }

  return revenueCache.data;
}

async function loadProxyLifecycleBySlug() {
  if (!fs.existsSync(PROXY_DB_PATH)) return {};
  let SQL;
  try {
    SQL = require('sql.js');
  } catch (e) {
    return {};
  }

  try {
    const SQLLib = await SQL();
    const buf = fs.readFileSync(PROXY_DB_PATH);
    const db = new SQLLib.Database(buf);
    const result = db.exec(`
      SELECT
        COALESCE(subscription_product_slug, 'unknown') as slug,
        COALESCE(subscription_status, 'none') as status,
        COUNT(*) as count
      FROM users
      WHERE subscription_product_slug IS NOT NULL AND subscription_product_slug != ''
      GROUP BY subscription_product_slug, subscription_status
    `);

    const bySlug = {};
    if (result.length === 0 || !result[0].values) return bySlug;

    for (const [slug, status, count] of result[0].values) {
      if (!bySlug[slug]) {
        bySlug[slug] = {
          total: 0,
          active: 0,
          trialing: 0,
          pastDue: 0,
          canceled: 0,
          checkoutCompleted: 0,
          paymentMethodOnly: 0
        };
      }
      bySlug[slug].total += count;
      if (status === 'active') bySlug[slug].active += count;
      else if (status === 'trialing') bySlug[slug].trialing += count;
      else if (status === 'past_due') bySlug[slug].pastDue += count;
      else if (status === 'canceled') bySlug[slug].canceled += count;
      else if (status === 'checkout_completed') bySlug[slug].checkoutCompleted += count;
      else if (status === 'payment_method_added') bySlug[slug].paymentMethodOnly += count;
    }

    return bySlug;
  } catch (e) {
    return {};
  }
}

router.get('/api/company-overview', async (req, res) => {
  try {
    const state = loadPipelineState();
    const subscriptions = await listSubscriptions();
    const revenue = await getRevenueSummary();
    const revenueBySlug = summarizeSubscriptionsByProduct(subscriptions);
    const lifecycleBySlug = await loadProxyLifecycleBySlug();
    const channelScores = loadChannelScores();
    const usageBySlug = await aggregateProductUsageBySlug();

    const products = Object.entries(state)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, day]) => {
        const slug = day.slug || (day.spec && day.spec.slug) || null;
        const waitlist = loadWaitlist(slug);
        const waitlistSummary = summarizeWaitlist(waitlist);
        const sourceCounts = countBySource(waitlist);
        const signups = waitlist.length;
        const pilotInterests = day.monitor && day.monitor.pilotInterests || waitlist.filter(w => w.pilotInterest).length;
        const progress = computeProgress(day);
        const revenueSignal = revenueBySlug[slug] || { count: 0, mrr: 0 };
        const lifecycle = lifecycleBySlug[slug] || null;
        const usage = usageBySlug[slug] || null;
        const retention = usage ? {
          active7d: usage.active7d || 0,
          active30d: usage.active30d || 0,
          retainedUsers: usage.retainedUsers || 0,
          dormantUsers: usage.dormantUsers || 0,
          churnRiskUsers: usage.churnRiskUsers || 0,
          retentionRate: usage.retentionRate || 0,
          activeRate7d: usage.activeRate7d || 0
        } : null;

        const factory = computeFactoryScore(day);
        const feedbackSummary = getFeedbackSummary(slug || '');
        const supportRequests = loadSupportRequests(slug);
        const postLaunch = computePostLaunchScore({
          slug,
          deployStatus: deployStatus(day),
          factoryScore: factory.total,
          pilotInterests,
          signups,
          revenueSignal
        }, feedbackSummary, supportRequests, channelScores);

        return {
          date,
          slug,
          name: day.topProduct || (slug ? slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : date),
          topScore: day.topScore || 0,
          demandScore: day.monitor && day.monitor.demandScore || 0,
          factoryScore: factory.total,
          factoryScoreBreakdown: factory.breakdown,
          factoryCompliance: day.debug && day.debug.factoryCompliance || null,
          factoryBlockers: day.debug && day.debug.factoryCompliance && Array.isArray(day.debug.factoryCompliance.findings)
            ? day.debug.factoryCompliance.findings.slice(0, 5).map(finding => finding.message)
            : [],
          postLaunchScore: postLaunch.total,
          postLaunchBreakdown: postLaunch.breakdown,
          postLaunchBlockers: postLaunch.blockers,
          communitySnapshot: day.iterate && day.iterate.communitySnapshot ? day.iterate.communitySnapshot : null,
          competitorSnapshot: day.iterate && day.iterate.competitorSnapshot ? day.iterate.competitorSnapshot : null,
          revenueSignal,
          billing: day.billing || null,
          lifecycle,
          usage,
          retention,
          feedbackSummary,
          supportRequests: {
            total: supportRequests.length,
            unanswered: supportRequests.filter(entry => entry.status !== 'answered').length
          },
          currentStep: getCurrentStep(day),
          progress,
          progressTotal: STEPS.length,
          status: day.skipped ? 'skipped' : (day.deploy && day.deploy.status === 'complete' ? 'deployed' : (day.monitor && day.monitor.status) || 'pending'),
          buildStatus: buildStatus(day),
          deployStatus: deployStatus(day),
          signups,
          pageViews: day.monitor && day.monitor.pageViews || 0,
          uniquePageViews: day.monitor && day.monitor.uniquePageViews || 0,
          qualifiedLeads: day.monitor && day.monitor.qualifiedLeads || waitlistSummary.qualified,
          hotLeads: waitlistSummary.hot,
          pilotInterests,
          repliesOrClicks: day.monitor && day.monitor.repliesOrClicks || 0,
          sourceCounts,
          liveUrl: day.deploy && day.deploy.liveUrl || null,
          approved: !!day.approved,
          approvedForDeploy: !!day.approvedForDeploy,
          steps: STEPS.map(step => ({
            key: step,
            status: day[step] && day[step].status || 'pending'
          }))
        };
      });

    const today = new Date().toISOString().split('T')[0];
    const pricingQueueState = loadPricingQueueState();
    const iterationPriority = (await rankPastIterationCandidates(state, today)).map(({ date, priority }) => {
      const day = state[date] || {};
      const slug = priority.slug || day.slug || (day.spec && day.spec.slug) || null;
      const supportRequests = loadSupportRequests(slug);
      const feedbackSummary = getFeedbackSummary(slug || '');
      const lifecycle = lifecycleBySlug[slug] || priority.lifecycle || null;
      const revenueSignal = revenueBySlug[slug] || priority.revenue || { count: 0, mrr: 0 };

      return {
        date,
        slug: priority.slug,
        name: priority.name,
        score: priority.score,
        breakdown: priority.breakdown,
        reasons: priority.reasons,
        actionClass: priority.actionClass || 'core_experience',
        themeSwitchedFrom: priority.themeSwitchedFrom || null,
        themeHistory: day.iterate && Array.isArray(day.iterate.themeHistory) ? day.iterate.themeHistory.slice(-5) : [],
        recommendation: priority.recommendation,
        strategyNote: priority.strategyNote || (day.iterate && day.iterate.priorityStrategyNote) || '',
        revenue: revenueSignal,
        lifecycle,
        usage: priority.usage || usageBySlug[slug] || null,
        briefPricing: priority.briefPricing || null,
        pricingRecommendation: priority.pricingRecommendation || null,
        pricingDraft: priority.pricingDraft || null,
        pricingHistory: slug && pricingQueueState.history ? (pricingQueueState.history[slug] || []).slice(-5) : [],
        pricingImpact: priority.pricingImpact || null,
        pricingImpactSignal: priority.pricingImpactSignal || 0,
        profitability: priority.profitability || null,
        featureSignals: priority.featureSignals || null,
        communitySnapshot: priority.communitySnapshot || null,
        competitorSnapshot: priority.competitorSnapshot || null,
        kpis: buildThemeKpis(priority.actionClass || 'core_experience', day, revenueSignal, lifecycle, supportRequests, feedbackSummary),
        kpiImpact: priority.kpiImpact || (day.iterate && day.iterate.kpiImpact ? day.iterate.kpiImpact : null),
        lifecycleOpsImpact: priority.lifecycleOpsImpact || null,
        deployStatus: priority.deployStatus,
        iterateStatus: priority.iterateStatus
      };
    });

    const totals = products.reduce((acc, product) => {
      acc.products += 1;
      acc.signups += product.signups;
      acc.qualifiedLeads += product.qualifiedLeads;
      acc.pilotInterests += product.pilotInterests;
      acc.revenueProducts += product.revenueSignal && product.revenueSignal.count > 0 ? 1 : 0;
      acc.latestGrossRevenue += product.revenueSignal && product.revenueSignal.latestGross ? product.revenueSignal.latestGross : 0;
      acc.latestStripeFees += product.revenueSignal && product.revenueSignal.latestFees ? product.revenueSignal.latestFees : 0;
      acc.latestNetRevenue += product.revenueSignal && product.revenueSignal.latestNet ? product.revenueSignal.latestNet : 0;
      acc.paymentFailures += product.billing && product.billing.paymentFailures ? product.billing.paymentFailures : 0;
      acc.activeCustomers += product.lifecycle && product.lifecycle.active ? product.lifecycle.active : 0;
      acc.pastDueCustomers += product.lifecycle && product.lifecycle.pastDue ? product.lifecycle.pastDue : 0;
      acc.activatedUsers += product.usage && product.usage.activated ? product.usage.activated : 0;
      acc.repeatUsers += product.usage && product.usage.repeatUsers ? product.usage.repeatUsers : 0;
      acc.paidUsers += product.usage && product.usage.paidUsers ? product.usage.paidUsers : 0;
      acc.retainedUsers += product.retention && product.retention.retainedUsers ? product.retention.retainedUsers : 0;
      acc.churnRiskUsers += product.retention && product.retention.churnRiskUsers ? product.retention.churnRiskUsers : 0;
      acc.dormantUsers += product.retention && product.retention.dormantUsers ? product.retention.dormantUsers : 0;
      if (product.deployStatus === 'deployed') acc.deployed += 1;
      if (product.buildStatus === 'building') acc.building += 1;
      if (['waiting', 'needs_review', 'gate_passed'].includes(product.status)) acc.validating += 1;
      return acc;
    }, {
      products: 0,
      deployed: 0,
      building: 0,
      validating: 0,
      signups: 0,
      qualifiedLeads: 0,
      pilotInterests: 0,
      revenueProducts: 0,
      latestGrossRevenue: 0,
      latestStripeFees: 0,
      latestNetRevenue: 0,
      paymentFailures: 0,
      activeCustomers: 0,
      pastDueCustomers: 0,
      activatedUsers: 0,
      repeatUsers: 0,
      paidUsers: 0,
      retainedUsers: 0,
      churnRiskUsers: 0,
      dormantUsers: 0,
      revenue
    });
    const costIntelligence = buildCostIntelligence(products, totals, {
      usageCosts: await loadProxyUsageCostsByProduct(),
      maxRenderDeploys: 5,
      queueState: { growthQueue: [], customerOpsQueue: [], pricingIntelligence: [] }
    });
    const profitabilityBySlug = Object.fromEntries((costIntelligence.byProduct || []).map((item) => [item.slug, {
      status: item.profitabilityStatus,
      margin: item.contributionMargin,
      contribution: item.netAfterKnownCosts
    }]));
    const productsWithProfitability = products.map((product) => ({
      ...product,
      profitability: profitabilityBySlug[product.slug] || null
    }));
    const growthQueue = enrichGrowthQueueActions(buildGrowthQueue(productsWithProfitability));
    const productBySlug = Object.fromEntries(products.map((product) => [product.slug, product]));
    const customerOpsState = loadCustomerOpsState();
    const customerOpsQueue = enrichCustomerOpsActions(
      await enrichCustomerOpsRecipients(
        attachLifecycleDrafts(buildLifecycleActions(products, { customerOpsState }))
      )
    ).map((action) => ({
      ...action,
      outcome: buildCustomerOpsOutcome(action, action.task, productBySlug[action.slug])
    }));
    const pricingIntelligence = enrichPricingActions(buildPricingIntelligence(productsWithProfitability));
    const usageCosts = await loadProxyUsageCostsByProduct();
    const pricingBySlug = Object.fromEntries(pricingIntelligence.map((item) => [item.slug, item]));
    const enrichedProducts = productsWithProfitability.map((product) => ({
      ...product,
      pricingDraft: pricingBySlug[product.slug] ? pricingBySlug[product.slug].pricingDraft || null : null,
      pricingTask: pricingBySlug[product.slug] ? pricingBySlug[product.slug].task || null : null
    }));
    const enrichedIterationPriority = iterationPriority.map((item) => ({
      ...item,
      pricingDraft: pricingBySlug[item.slug] ? pricingBySlug[item.slug].pricingDraft || null : item.pricingDraft || null,
      pricingTask: pricingBySlug[item.slug] ? pricingBySlug[item.slug].task || null : null
    }));
    const finalCostIntelligence = buildCostIntelligence(enrichedProducts, totals, {
      usageCosts,
      maxRenderDeploys: 5,
      queueState: { growthQueue, customerOpsQueue, pricingIntelligence }
    });

    res.json({
      products: enrichedProducts,
      totals,
      iterationPriority: enrichedIterationPriority,
      growthQueue,
      growthExecution: loadGrowthExecutionConfig(),
      customerOpsQueue,
      pricingIntelligence,
      costIntelligence: finalCostIntelligence,
      recentEvents: getRecentFactoryEvents(20),
      fetchedAt: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/customer-ops/queue', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = setCustomerOpsStatus(action, {
      status: 'queued',
      queuedAt: new Date().toISOString(),
      title: action.title || null,
      type: action.type || null,
      slug: action.slug || null,
      action
    });
    res.json({ success: true, id: buildActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/customer-ops/complete', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = setCustomerOpsStatus(action, {
      status: 'completed',
      completedAt: new Date().toISOString(),
      title: action.title || null,
      type: action.type || null,
      slug: action.slug || null,
      action
    });
    res.json({ success: true, id: buildActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/customer-ops/mark-public-posted', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = markCustomerOpsPublicPosted(action, {
      publicReplyPostedAt: new Date().toISOString(),
      publicReplyUrl: action.publicReplyUrl || null
    });
    res.json({ success: true, id: buildActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/growth/queue', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = setGrowthActionStatus(action, {
      status: 'queued',
      queuedAt: new Date().toISOString(),
      slug: action.slug || null,
      actionType: action.action || null,
      title: action.recommendation || null,
      action
    });
    res.json({ success: true, id: buildGrowthActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/growth/complete', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = setGrowthActionStatus(action, {
      status: 'completed',
      completedAt: new Date().toISOString(),
      slug: action.slug || null,
      actionType: action.action || null,
      title: action.recommendation || null,
      action
    });
    res.json({ success: true, id: buildGrowthActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/pricing/queue', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = setPricingActionStatus(action, {
      status: 'queued',
      queuedAt: new Date().toISOString(),
      slug: action.slug || null,
      band: action.band || null,
      targetPrice: action.targetPrice || null,
      mode: action.mode || 'metadata_only',
      action
    });
    res.json({ success: true, id: buildPricingActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/pricing/complete', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = setPricingActionStatus(action, {
      status: 'completed',
      completedAt: new Date().toISOString(),
      slug: action.slug || null,
      band: action.band || null,
      targetPrice: action.targetPrice || null,
      mode: action.mode || 'metadata_only',
      action
    });
    res.json({ success: true, id: buildPricingActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/pricing/approve-live', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = setPricingActionStatus(action, {
      slug: action.slug || null,
      band: action.band || null,
      targetPrice: action.targetPrice || null,
      mode: action.mode || 'live_price_change_requires_approval',
      approvedLiveChange: true,
      approvedLiveChangeAt: new Date().toISOString(),
      action: {
        ...(action || {}),
        approvedLiveChange: true
      }
    });
    res.json({ success: true, id: buildPricingActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
