const express = require('express');
const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { loadPipelineState } = require('../../services/pipeline/pipelineState');
const { listSubscriptions } = require('../../services/integrations/stripeService');
const { normalizeWaitlistData } = require('../../services/integrations/waitlistService');

const router = express.Router();
const WAITLIST_DIR = path.join(BASE_DIR, 'products', 'waitlists');

let revenueCache = { fetchedAt: 0, data: { count: 0, mrr: 0 } };

const STEPS = ['research', 'marketingPlan', 'landingPage', 'content', 'monitor', 'spec', 'build', 'debug', 'deploy', 'iterate'];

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
    const revenue = await getRevenueSummary();

    const products = Object.entries(state)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, day]) => {
        const slug = day.slug || (day.spec && day.spec.slug) || null;
        const waitlist = loadWaitlist(slug);
        const sourceCounts = countBySource(waitlist);
        const signups = waitlist.length;
        const pilotInterests = day.monitor && day.monitor.pilotInterests || waitlist.filter(w => w.pilotInterest).length;
        const bookedCalls = day.monitor && day.monitor.bookedCalls || waitlist.filter(w => w.bookedCall).length;
        const progress = computeProgress(day);

        return {
          date,
          slug,
          name: day.topProduct || (slug ? slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : date),
          topScore: day.topScore || 0,
          demandScore: day.monitor && day.monitor.demandScore || 0,
          currentStep: getCurrentStep(day),
          progress,
          progressTotal: STEPS.length,
          status: day.skipped ? 'skipped' : (day.deploy && day.deploy.status === 'complete' ? 'deployed' : (day.monitor && day.monitor.status) || 'pending'),
          buildStatus: buildStatus(day),
          deployStatus: deployStatus(day),
          signups,
          pageViews: day.monitor && day.monitor.pageViews || 0,
          pilotInterests,
          bookedCalls,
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

    const totals = products.reduce((acc, product) => {
      acc.products += 1;
      acc.signups += product.signups;
      acc.pilotInterests += product.pilotInterests;
      acc.bookedCalls += product.bookedCalls;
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
      pilotInterests: 0,
      bookedCalls: 0,
      revenue
    });

    res.json({ products, totals, fetchedAt: new Date().toISOString() });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
