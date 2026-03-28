const fs = require('fs');
const { PIPELINE_STATE_FILE } = require('../../shared/paths');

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
      // Outcome tracking (feeds back into research quality)
      outcomes: {
        demandValidated: null,
        buildSucceeded: null,
        deployed: null,
        signupCount: 0,
        failureReason: null
      }
    };
  }
  return state[date];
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
  setLastPipelineCheck
};
