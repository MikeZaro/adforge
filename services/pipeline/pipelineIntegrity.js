const fs = require('fs');
const path = require('path');

const { BASE_DIR } = require('../../shared/config');
const { acceptanceArtifactPathForSpec } = require('../../shared/specAcceptance');
const { buildContractArtifactPathForSpec } = require('../../shared/buildContract');

function hasBuildArtifacts(buildDir) {
  if (!fs.existsSync(buildDir)) return false;
  const files = fs.readdirSync(buildDir, { recursive: true }).map(String);
  const hasCode = files.some((file) => /\.(js|ts|jsx|tsx)$/.test(file));
  const hasDeps = files.some((file) => file === 'package.json' || file === 'requirements.txt');
  return hasCode && hasDeps;
}

function ensureLifecycleState(dayState) {
  if (!dayState.acquisition) {
    dayState.acquisition = {
      status: 'pending',
      channelsReady: false,
      signups: 0,
      qualifiedLeads: 0,
      liveLanding: false,
      lastUpdatedAt: null
    };
  }
  if (!dayState.monetization) {
    dayState.monetization = {
      status: 'pending',
      billingReady: false,
      activeSubscriptions: 0,
      activeMrr: 0,
      paymentFailures: 0,
      lastUpdatedAt: null
    };
  }
  if (!dayState.retention) {
    dayState.retention = {
      status: 'pending',
      supportBacklog: 0,
      churnRiskUsers: 0,
      dormantUsers: 0,
      cancellationRisk: false,
      lastUpdatedAt: null
    };
  }
  if (!dayState.optimization) {
    dayState.optimization = {
      status: 'pending',
      cadence: 'weekly',
      lastReviewedAt: null,
      nextReviewAt: null,
      lastIterationDate: null
    };
  }
}

function syncLifecycleState(dayState) {
  ensureLifecycleState(dayState);

  const now = new Date().toISOString();
  const monitor = dayState.monitor || {};
  const landingPage = dayState.landingPage || {};
  const socialPost = dayState.socialPost || {};
  const billing = dayState.billing || {};
  const iterate = dayState.iterate || {};

  dayState.acquisition.channelsReady = ['complete', 'active', 'drafts_ready'].includes(socialPost.status) || landingPage.status === 'complete';
  dayState.acquisition.liveLanding = landingPage.status === 'complete';
  dayState.acquisition.signups = Number(monitor.signups || 0);
  dayState.acquisition.qualifiedLeads = Number(monitor.qualifiedLeads || 0);
  dayState.acquisition.status = dayState.acquisition.liveLanding
    ? (dayState.acquisition.signups > 0 || dayState.acquisition.channelsReady ? 'active' : 'ready')
    : 'pending';
  dayState.acquisition.lastUpdatedAt = now;

  dayState.monetization.billingReady = !!(billing.stripeProductId && billing.stripePriceId);
  dayState.monetization.activeSubscriptions = Number(billing.activeSubscriptions || 0);
  dayState.monetization.activeMrr = Number(billing.activeMrr || 0);
  dayState.monetization.paymentFailures = Number(billing.paymentFailures || 0);
  dayState.monetization.status = dayState.monetization.billingReady
    ? (dayState.monetization.activeSubscriptions > 0 ? 'active' : 'ready')
    : 'pending';
  dayState.monetization.lastUpdatedAt = now;

  dayState.retention.supportBacklog = Number(billing.supportBacklog || 0);
  dayState.retention.churnRiskUsers = Number(billing.churnRiskUsers || 0);
  dayState.retention.dormantUsers = Number(billing.dormantUsers || 0);
  dayState.retention.cancellationRisk = ['past_due', 'unpaid', 'canceled'].includes(String(billing.lastSubscriptionStatus || '').toLowerCase());
  dayState.retention.status = (
    dayState.retention.supportBacklog > 0 ||
    dayState.retention.churnRiskUsers > 0 ||
    dayState.retention.dormantUsers > 0 ||
    dayState.retention.cancellationRisk
  ) ? 'active' : (dayState.deploy && dayState.deploy.status === 'complete' ? 'monitoring' : 'pending');
  dayState.retention.lastUpdatedAt = now;

  dayState.optimization.lastIterationDate = iterate.lastIterationDate || dayState.optimization.lastIterationDate || null;
  dayState.optimization.lastReviewedAt = iterate.lastIterationDate || dayState.optimization.lastReviewedAt || null;
  if (dayState.optimization.lastReviewedAt) {
    const nextReviewAt = new Date(dayState.optimization.lastReviewedAt);
    nextReviewAt.setDate(nextReviewAt.getDate() + 7);
    dayState.optimization.nextReviewAt = nextReviewAt.toISOString();
  } else {
    dayState.optimization.nextReviewAt = null;
  }
  dayState.optimization.status = iterate.status && iterate.status !== 'pending'
    ? (['waiting', 'waiting_for_signals', 'complete'].includes(iterate.status) ? 'scheduled' : 'active')
    : 'pending';
}

function reconcileArtifactState(date, dayState) {
  const slug = dayState.slug || (dayState.spec && dayState.spec.slug) || null;
  if (!slug) {
    syncLifecycleState(dayState);
    return dayState;
  }

  const productDir = path.join(BASE_DIR, 'products', `${date}-${slug}`);
  const buildDir = path.join(BASE_DIR, 'builds', `${date}-${slug}`);
  const specPath = path.join(BASE_DIR, 'mvp', `${date}-spec.md`);
  const marketingPlanPath = path.join(productDir, 'MARKETING-PLAN.md');
  const landingIndexPath = path.join(productDir, 'landing', 'index.html');
  const contentPlanPath = path.join(productDir, 'content', 'CONTENT-PLAN.md');
  const deployReportPath = path.join(buildDir, 'DEPLOY-REPORT.md');

  if (dayState.productBrief && !dayState.productBrief.file) {
    dayState.productBrief.file = `products/${date}-${slug}/PRODUCT-BRIEF.md`;
  }

  if (fs.existsSync(marketingPlanPath)) {
    const content = fs.readFileSync(marketingPlanPath, 'utf8');
    if (content.includes('## Launch Channels')) {
      dayState.marketingPlan = {
        ...(dayState.marketingPlan || {}),
        status: 'complete',
        file: `products/${date}-${slug}/MARKETING-PLAN.md`
      };
    }
  }

  if (fs.existsSync(landingIndexPath)) {
    dayState.landingPage = {
      ...(dayState.landingPage || {}),
      status: 'complete',
      dir: `products/${date}-${slug}/landing`,
      liveUrl: (dayState.landingPage && dayState.landingPage.liveUrl) || `/products/${date}-${slug}/landing/index.html`
    };
  }

  if (fs.existsSync(contentPlanPath)) {
    const content = fs.readFileSync(contentPlanPath, 'utf8');
    if (content.includes('## Content Complete')) {
      dayState.content = {
        ...(dayState.content || {}),
        status: 'complete',
        file: `products/${date}-${slug}/content/CONTENT-PLAN.md`
      };
    }
  }

  if (fs.existsSync(specPath)) {
    const content = fs.readFileSync(specPath, 'utf8');
    if (content.includes('## Core Features')) {
      const acceptancePath = acceptanceArtifactPathForSpec(specPath);
      const buildContractPath = buildContractArtifactPathForSpec(specPath);
      dayState.spec = {
        ...(dayState.spec || {}),
        status: 'complete',
        file: `mvp/${date}-spec.md`,
        acceptanceFile: fs.existsSync(acceptancePath) ? `mvp/${path.basename(acceptancePath)}` : (dayState.spec && dayState.spec.acceptanceFile) || null,
        buildContractFile: fs.existsSync(buildContractPath) ? `mvp/${path.basename(buildContractPath)}` : (dayState.spec && dayState.spec.buildContractFile) || null
      };
    }
  }

  if (hasBuildArtifacts(buildDir)) {
    dayState.build = {
      ...(dayState.build || {}),
      status: 'complete',
      dir: `builds/${date}-${slug}`
    };
  }

  if (fs.existsSync(deployReportPath)) {
    const content = fs.readFileSync(deployReportPath, 'utf8');
    if (content.includes('## Live URL')) {
      const urlMatch = content.match(/Live URL[:\s]*\n\s*(https?:\/\/[^\s]+)/i);
      dayState.deploy = {
        ...(dayState.deploy || {}),
        status: 'complete',
        file: `builds/${date}-${slug}/DEPLOY-REPORT.md`,
        liveUrl: urlMatch ? urlMatch[1] : (dayState.deploy && dayState.deploy.liveUrl) || null
      };
    }
  }

  syncLifecycleState(dayState);
  return dayState;
}

function reconcilePipelineState(state) {
  for (const [date, dayState] of Object.entries(state || {})) {
    if (!dayState || typeof dayState !== 'object') continue;
    reconcileArtifactState(date, dayState);
  }
  return state;
}

function buildStageRequirementSummary(dayState) {
  const steps = [
    {
      key: 'marketingPlan',
      ready: dayState.marketingPlan && dayState.marketingPlan.status === 'complete',
      blocker: 'Missing marketing plan artifact'
    },
    {
      key: 'landingPage',
      ready: dayState.landingPage && dayState.landingPage.status === 'complete',
      blocker: 'Landing page not generated yet'
    },
    {
      key: 'content',
      ready: dayState.content && dayState.content.status === 'complete',
      blocker: 'Launch content package not generated yet'
    },
    {
      key: 'spec',
      ready: dayState.spec && dayState.spec.status === 'complete',
      blocker: 'MVP spec contract missing'
    },
    {
      key: 'build',
      ready: dayState.build && dayState.build.status === 'complete',
      blocker: 'Build output not produced yet'
    },
    {
      key: 'debug',
      ready: dayState.debug && dayState.debug.status === 'complete',
      blocker: 'Test/debug verification not complete'
    },
    {
      key: 'deploy',
      ready: dayState.deploy && dayState.deploy.status === 'complete',
      blocker: 'Deploy report or live URL missing'
    },
    {
      key: 'acquisition',
      ready: dayState.acquisition && ['ready', 'active'].includes(dayState.acquisition.status),
      blocker: 'Acquisition loop is not live yet'
    },
    {
      key: 'monetization',
      ready: dayState.monetization && ['ready', 'active'].includes(dayState.monetization.status),
      blocker: 'Billing product/price is not ready yet'
    },
    {
      key: 'retention',
      ready: dayState.retention && ['monitoring', 'active'].includes(dayState.retention.status),
      blocker: 'Retention monitoring is not configured yet'
    },
    {
      key: 'optimization',
      ready: dayState.optimization && ['scheduled', 'active'].includes(dayState.optimization.status),
      blocker: 'Weekly optimization cadence is not scheduled yet'
    }
  ];

  const details = steps.map((step) => ({
    key: step.key,
    ready: !!step.ready,
    blocker: step.ready ? null : step.blocker
  }));

  return {
    readyCount: details.filter((item) => item.ready).length,
    total: details.length,
    blockers: details.filter((item) => !item.ready).map((item) => item.blocker),
    details
  };
}

function buildVerificationSummary(dayState) {
  const deploy = dayState.deploy || {};
  const billing = dayState.billing || {};
  const verificationHistory = Array.isArray(deploy.verificationHistory) ? deploy.verificationHistory : [];
  const latestVerification = verificationHistory.length ? verificationHistory[verificationHistory.length - 1] : null;
  const latestOutcome = latestVerification && latestVerification.outcome ? String(latestVerification.outcome) : null;

  let deployVerificationStatus = 'missing';
  if (latestOutcome === 'passed') deployVerificationStatus = 'passed';
  else if (latestOutcome === 'failed') deployVerificationStatus = 'failed';
  else if (latestOutcome === 'weak') deployVerificationStatus = 'weak';
  else if (deploy.verificationResultFile || deploy.verificationRunFile || deploy.verificationRunAt) deployVerificationStatus = 'pending';

  const billingMetadataReady = !!(billing.stripeProductId && billing.stripePriceId);
  const billingVerificationStatus = billingMetadataReady
    ? ((Number(billing.activeSubscriptions || 0) > 0 || Number(billing.activeMrr || 0) > 0) ? 'active' : 'ready')
    : 'missing';

  return {
    deployVerificationStatus,
    deployVerificationReady: deployVerificationStatus === 'passed',
    deployVerificationNeedsAttention: ['failed', 'weak', 'missing'].includes(deployVerificationStatus),
    billingVerificationStatus,
    billingVerificationReady: billingVerificationStatus === 'ready' || billingVerificationStatus === 'active',
    billingVerificationNeedsAttention: billingVerificationStatus === 'missing'
  };
}

module.exports = {
  ensureLifecycleState,
  syncLifecycleState,
  reconcileArtifactState,
  reconcilePipelineState,
  buildStageRequirementSummary,
  buildVerificationSummary
};
