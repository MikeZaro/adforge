const fs = require('fs');
const { PIPELINE_STATE_FILE } = require('../../shared/paths');
const { ensureLifecycleState } = require('./pipelineIntegrity');

let lastPipelineCheck = null;

function loadPipelineState() {
  try {
    if (fs.existsSync(PIPELINE_STATE_FILE)) {
      return JSON.parse(fs.readFileSync(PIPELINE_STATE_FILE, 'utf8'));
    }
  } catch (error) {
    console.error('Failed to load pipeline state:', error);
  }
  return {};
}

function savePipelineState(state) {
  try {
    fs.writeFileSync(PIPELINE_STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch (error) {
    console.error('Failed to save pipeline state:', error);
  }
}

function getPipelineDayState(state, date) {
  if (!state[date]) {
    state[date] = {
      // Phase 1: Validate (cheap)
      research: { status: 'pending' },
      marketingPlan: { status: 'pending' },
      landingPage: { status: 'pending' },
      content: { status: 'pending' },
      socialPost: { status: 'pending' },
      // Phase 2: Monitor waitlist
      monitor: {
        status: 'pending', signups: 0, threshold: 50,
        demandScore: 0, scoreThreshold: 60,
        pageViews: 0, uniquePageViews: 0, qualifiedLeads: 0,
        repliesOrClicks: 0, pilotInterests: 0, bookedCalls: 0,
        scoreBreakdown: null,
        minSignups: 10,
        minConversionRate: 0.05,
        minHighIntentResponses: 3,
        minQualifiedLeads: 2,
        reviewStatus: null,
        reviewReasons: [],
        reviewedAt: null,
        pageviewSessions: {},
        // Landing page analytics (populated by optimizer)
        scrollDepthAvg: 0,
        formViewRate: 0,
        ctaClickRate: 0,
        avgTimeOnPage: 0,
        topDropOffSection: null
      },
      // Phase 3: Build (expensive, only after validation)
      spec: { status: 'pending' },
      build: { status: 'pending' },
      debug: { status: 'pending' },
      // Phase 4: Ship
      deploy: { status: 'pending' },
      // Phase 5: Iterate (continuous — phases: intensive/active/maintenance)
      iterate: { status: 'pending', iteration: 0, phase: 'intensive', lastIterationDate: null, waitingSince: null, metricsSnapshot: null },
      // Content iteration tracking
      contentIteration: { status: 'pending', iteration: 0, lastIteratedAt: null },
      // Marketing asset iteration (landing page, ad copy, A/B application)
      marketingIteration: {
        landing: { status: 'pending', iteration: 0, lastIteratedAt: null },
        adCopy: { status: 'pending', iteration: 0, lastIteratedAt: null },
        abApply: { status: 'pending', lastAppliedAt: null, appliedTests: [] }
      },
      // Outcome tracking (feeds back into research quality)
      outcomes: {
        demandValidated: null,
        buildSucceeded: null,
        deployed: null,
        signupCount: 0,
        failureReason: null
      },
      acquisition: {
        status: 'pending',
        channelsReady: false,
        signups: 0,
        qualifiedLeads: 0,
        liveLanding: false,
        lastUpdatedAt: null
      },
      monetization: {
        status: 'pending',
        billingReady: false,
        activeSubscriptions: 0,
        activeMrr: 0,
        paymentFailures: 0,
        lastUpdatedAt: null
      },
      retention: {
        status: 'pending',
        supportBacklog: 0,
        churnRiskUsers: 0,
        dormantUsers: 0,
        cancellationRisk: false,
        lastUpdatedAt: null
      },
      optimization: {
        status: 'pending',
        cadence: 'weekly',
        lastReviewedAt: null,
        nextReviewAt: null,
        lastIterationDate: null
      },
      // Funnel stage tracking
      funnelStage: 'research',
      funnelStageChangedAt: null,
      batchIndex: 0,
      batchSourceDate: null,
      validationWindowDays: 14,
      culledAt: null,
      cullReason: null
    };
  }
  // Ensure funnel fields exist on older state entries
  const ds = state[date];
  if (!ds.funnelStage) ds.funnelStage = inferFunnelStage(ds);
  if (ds.funnelStageChangedAt === undefined) ds.funnelStageChangedAt = null;
  if (ds.batchIndex === undefined) ds.batchIndex = 0;
  if (ds.batchSourceDate === undefined) ds.batchSourceDate = null;
  if (ds.validationWindowDays === undefined) ds.validationWindowDays = 14;
  if (ds.culledAt === undefined) ds.culledAt = null;
  if (ds.cullReason === undefined) ds.cullReason = null;
  ensureLifecycleState(ds);
  return ds;
}

/**
 * Infer funnel stage from existing step statuses (backward compatibility).
 */
function inferFunnelStage(dayState) {
  if (dayState.funnelStage && dayState.funnelStage !== 'research') return dayState.funnelStage;
  if (dayState.iterate && ['complete', 'running', 'reviewing', 'improving', 'waiting', 'review_next', 'waiting_for_signals'].includes(dayState.iterate.status)) return 'iterate';
  if (dayState.deploy && dayState.deploy.status === 'complete') return 'deploy';
  if (dayState.spec && dayState.spec.status !== 'pending') return 'build';
  if (dayState.landingPage && dayState.landingPage.status === 'complete') return 'validate';
  if (dayState.research && dayState.research.status === 'complete') return 'validate';
  return 'research';
}

/**
 * Get compound batch key for a date + index.
 */
function getBatchKey(date, index) {
  return index === 0 ? date : `${date}-${index + 1}`;
}

/**
 * Get all batch keys that share a research date.
 */
function getBatchKeysForDate(date, state) {
  const keys = [];
  if (state[date]) keys.push(date);
  for (let i = 2; i <= 10; i++) {
    const key = `${date}-${i}`;
    if (state[key]) keys.push(key);
    else break;
  }
  return keys;
}

function updatePipelineStep(state, date, step, data) {
  if (!state[date]) getPipelineDayState(state, date);
  Object.assign(state[date][step], data);
  savePipelineState(state);
}

function getLastPipelineCheck() { return lastPipelineCheck; }
function setLastPipelineCheck(time) { lastPipelineCheck = time; }

module.exports = {
  loadPipelineState,
  savePipelineState,
  getPipelineDayState,
  updatePipelineStep,
  getLastPipelineCheck,
  setLastPipelineCheck,
  inferFunnelStage,
  getBatchKey,
  getBatchKeysForDate
};
