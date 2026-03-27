const express = require('express');
const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { loadPipelineState } = require('../../services/pipeline/pipelineState');
const { listSubscriptions, summarizeSubscriptionsByProduct } = require('../../services/integrations/stripeService');
const { normalizeWaitlistData, summarizeWaitlist } = require('../../services/integrations/waitlistService');
const { getFeedbackSummary } = require('../../services/feedback/feedbackStore');
const { loadChannelScores } = require('../../services/pipeline/channelScoring');
const { rankPastIterationCandidates } = require('../../services/pipeline/pipelineService');

const router = express.Router();
const WAITLIST_DIR = path.join(BASE_DIR, 'products', 'waitlists');
const SUPPORT_DIR = path.join(BASE_DIR, 'dashboard', 'support');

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

router.get('/api/company-overview', async (req, res) => {
  try {
    const state = loadPipelineState();
    const subscriptions = await listSubscriptions();
    const revenue = await getRevenueSummary();
    const revenueBySlug = summarizeSubscriptionsByProduct(subscriptions);
    const channelScores = loadChannelScores();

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
          revenueSignal,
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
    const iterationPriority = (await rankPastIterationCandidates(state, today)).map(({ date, priority }) => ({
      date,
      slug: priority.slug,
      name: priority.name,
      score: priority.score,
      breakdown: priority.breakdown,
      reasons: priority.reasons,
      recommendation: priority.recommendation,
      revenue: priority.revenue,
      deployStatus: priority.deployStatus,
      iterateStatus: priority.iterateStatus
    }));

    const totals = products.reduce((acc, product) => {
      acc.products += 1;
      acc.signups += product.signups;
      acc.qualifiedLeads += product.qualifiedLeads;
      acc.pilotInterests += product.pilotInterests;
      acc.revenueProducts += product.revenueSignal && product.revenueSignal.count > 0 ? 1 : 0;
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
      revenue
    });

    res.json({ products, totals, iterationPriority, fetchedAt: new Date().toISOString() });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
