const express = require('express');
const fs = require('fs');
const path = require('path');
const { requireDashboardAdmin } = require('../middleware/adminAuth');
const { loadPipelineState, savePipelineState, getPipelineDayState, getLastPipelineCheck } = require('../../services/pipeline/pipelineState');
const {
  normalizeWaitlistData,
  normalizeWaitlistEntry,
  summarizeWaitlist
} = require('../../services/integrations/waitlistService');

const BASE_DIR = path.join(__dirname, '..', '..');
const WAITLIST_DIR = path.join(BASE_DIR, 'products', 'waitlists');

const router = express.Router();

function updateMonitorDemandFields(dayState, waitlist) {
  if (!dayState.monitor) dayState.monitor = { status: 'pending', signups: 0, threshold: 50 };
  const summary = summarizeWaitlist(waitlist);
  dayState.monitor.signups = waitlist.length;
  dayState.monitor.qualifiedLeads = summary.qualified;
}

// GET /api/pipeline
router.get('/api/pipeline', (req, res) => {
  try {
    const state = loadPipelineState();
    const today = new Date().toISOString().split('T')[0];
    res.json({
      today: state[today] || null,
      date: today,
      allDays: Object.keys(state).sort().reverse(),
      lastCheck: getLastPipelineCheck()
    });
  } catch (error) {
    res.json({ error: error.message });
  }
});

// GET /api/pipeline/:date
router.get('/api/pipeline/:date', (req, res) => {
  try {
    const state = loadPipelineState();
    res.json(state[req.params.date] || null);
  } catch (error) {
    res.json({ error: error.message });
  }
});

// POST /api/pipeline/:date/approve
router.post('/api/pipeline/:date/approve', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) {
      return res.status(404).json({ error: 'No pipeline for this date' });
    }
    state[date].approved = true;
    state[date].approvedAt = new Date().toISOString();
    state[date].skipped = false;
    savePipelineState(state);
    console.log(`[pipeline] ${date} APPROVED by user — build will start on next check`);
    res.json({ approved: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/pipeline/:date/skip
router.post('/api/pipeline/:date/skip', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) {
      return res.status(404).json({ error: 'No pipeline for this date' });
    }
    state[date].skipped = true;
    state[date].skipReason = 'Skipped by user';
    savePipelineState(state);
    console.log(`[pipeline] ${date} SKIPPED by user`);
    res.json({ skipped: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/pipeline/:date/approve-deploy
router.post('/api/pipeline/:date/approve-deploy', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    state[date].approvedForDeploy = true;
    state[date].approvedForDeployAt = new Date().toISOString();
    savePipelineState(state);
    console.log(`[pipeline] ${date} APPROVED FOR DEPLOY by user`);
    res.json({ approved: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/pipeline/:date/force-build
router.post('/api/pipeline/:date/force-build', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!state[date].monitor) state[date].monitor = { status: 'pending', signups: 0, threshold: 50 };
    state[date].monitor.forceBuild = true;
    savePipelineState(state);
    console.log(`[pipeline] ${date} FORCE BUILD by user`);
    res.json({ forced: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/pipeline/:date/review-approve — approve an edge-case review
router.post('/api/pipeline/:date/review-approve', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!state[date].monitor) return res.status(400).json({ error: 'No monitor state' });
    if (state[date].monitor.status !== 'needs_review') {
      return res.status(400).json({ error: 'Not in review state' });
    }
    state[date].monitor.reviewStatus = 'approved';
    state[date].monitor.reviewedAt = new Date().toISOString();
    savePipelineState(state);
    console.log(`[pipeline] ${date} REVIEW APPROVED by user — gate will pass on next check`);
    res.json({ reviewApproved: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/pipeline/:date/review-reject — reject an edge-case review
router.post('/api/pipeline/:date/review-reject', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!state[date].monitor) return res.status(400).json({ error: 'No monitor state' });
    state[date].monitor.reviewStatus = 'rejected';
    state[date].monitor.reviewedAt = new Date().toISOString();
    state[date].skipped = true;
    state[date].skipReason = 'Rejected during manual review';
    savePipelineState(state);
    console.log(`[pipeline] ${date} REVIEW REJECTED by user — idea skipped`);
    res.json({ reviewRejected: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/pipeline/:date/feedback
router.post('/api/pipeline/:date/feedback', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    const { feedback } = req.body;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!feedback) return res.status(400).json({ error: 'feedback field required' });

    const slug = state[date].slug || (state[date].spec ? state[date].spec.slug : null);
    if (!slug) return res.status(400).json({ error: 'No product slug' });

    const feedbackFile = path.join(BASE_DIR, 'builds', `${date}-${slug}`, 'FEEDBACK.md');
    const existing = fs.existsSync(feedbackFile) ? fs.readFileSync(feedbackFile, 'utf8') : `# User Feedback: ${state[date].topProduct || slug}\n\n`;
    const entry = `## Feedback — ${new Date().toISOString()}\n${feedback}\n\n`;
    fs.writeFileSync(feedbackFile, existing + entry);

    console.log(`[feedback] ${date}: User feedback received (${feedback.slice(0, 50)}...)`);
    res.json({ saved: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/pipeline/:date/iterate-pause
router.post('/api/pipeline/:date/iterate-pause', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!state[date].iterate) state[date].iterate = { status: 'pending', iteration: 0 };
    state[date].iterate.status = 'paused';
    savePipelineState(state);
    console.log(`[iterate] ${date}: Paused by user`);
    res.json({ paused: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/pipeline/:date/iterate-resume
router.post('/api/pipeline/:date/iterate-resume', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!state[date].iterate) state[date].iterate = { status: 'pending', iteration: 0 };
    state[date].iterate.status = 'review_next';
    savePipelineState(state);
    console.log(`[iterate] ${date}: Resumed by user`);
    res.json({ resumed: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/pipeline/:date/post-now
router.post('/api/pipeline/:date/post-now', requireDashboardAdmin, express.json(), async (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    const dayState = getPipelineDayState(state, date);
    if (!dayState.slug) return res.status(400).json({ error: 'No product slug' });

    // Reset posted array if force flag
    if (req.body && req.body.force) {
      dayState.socialPost.posted = [];
      dayState.socialPost.status = 'active';
    }

    // Note: checkAndPostSocial would need to be imported from the pipeline service
    // For now, save state and return current status
    savePipelineState(state);
    res.json({ posted: dayState.socialPost.posted || [], status: dayState.socialPost.status });
  } catch (error) {
    console.error('[social] Manual post error:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// POST /api/pipeline/:date/signups
router.post('/api/pipeline/:date/signups', express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!state[date].monitor) state[date].monitor = { status: 'pending', signups: 0, threshold: 50 };
    state[date].monitor.signups = req.body.count || 0;
    savePipelineState(state);
    res.json({ signups: state[date].monitor.signups, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/pipeline/:date/pageview — increment page view count
router.post('/api/pipeline/:date/pageview', express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!state[date].monitor) state[date].monitor = { status: 'pending', signups: 0, threshold: 50 };
    state[date].monitor.pageViews = (state[date].monitor.pageViews || 0) + (req.body.count || 1);
    savePipelineState(state);
    res.json({ pageViews: state[date].monitor.pageViews, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/pipeline/:date/email-engagement — track reply or click
router.post('/api/pipeline/:date/email-engagement', express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    const { email, type } = req.body;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!email || !type) return res.status(400).json({ error: 'email and type (reply|click) required' });
    if (!state[date].monitor) state[date].monitor = { status: 'pending', signups: 0, threshold: 50 };

    // Update waitlist entry
    const slug = state[date].slug;
    if (slug) {
        const wlFile = path.join(WAITLIST_DIR, `${slug}.json`);
        if (fs.existsSync(wlFile)) {
        const waitlist = normalizeWaitlistData(JSON.parse(fs.readFileSync(wlFile, 'utf8'))).emails;
          const entry = waitlist.find(w => w.email === email);
          if (entry) {
            const alreadyMarked = (type === 'reply' && entry.replied) || (type === 'click' && entry.clicked);
            if (!alreadyMarked) {
              if (type === 'reply') entry.replied = true;
              if (type === 'click') entry.clicked = true;
              state[date].monitor.repliesOrClicks = (state[date].monitor.repliesOrClicks || 0) + 1;
            }
            const normalized = waitlist.map(normalizeWaitlistEntry);
            updateMonitorDemandFields(state[date], normalized);
            fs.writeFileSync(wlFile, JSON.stringify(normalized, null, 2), 'utf8');
          }
        }
      }

      savePipelineState(state);
      console.log(`[demand] ${date}: Email ${type} from ${email}`);
      res.json({ repliesOrClicks: state[date].monitor.repliesOrClicks, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/pipeline/:date/pilot-interest — track pilot interest signal
router.post('/api/pipeline/:date/pilot-interest', express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    const { email } = req.body;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!email) return res.status(400).json({ error: 'email required' });
    if (!state[date].monitor) state[date].monitor = { status: 'pending', signups: 0, threshold: 50 };

    // Update waitlist entry
    const slug = state[date].slug;
    if (slug && email) {
      const wlFile = path.join(WAITLIST_DIR, `${slug}.json`);
      if (fs.existsSync(wlFile)) {
        const waitlist = normalizeWaitlistData(JSON.parse(fs.readFileSync(wlFile, 'utf8'))).emails;
        const entry = waitlist.find(w => w.email === email);
        if (entry) {
          if (!entry.pilotInterest) {
            entry.pilotInterest = true;
            state[date].monitor.pilotInterests = (state[date].monitor.pilotInterests || 0) + 1;
          }
          const normalized = waitlist.map(normalizeWaitlistEntry);
          updateMonitorDemandFields(state[date], normalized);
          fs.writeFileSync(wlFile, JSON.stringify(normalized, null, 2), 'utf8');
        }
      }
    }

    savePipelineState(state);
    console.log(`[demand] ${date}: Pilot interest from ${email || 'unknown'}`);
    res.json({ pilotInterests: state[date].monitor.pilotInterests, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/pipeline/:date/booked-call — track booked demo/call
router.post('/api/pipeline/:date/booked-call', express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    const { email } = req.body;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!email) return res.status(400).json({ error: 'email required' });
    if (!state[date].monitor) state[date].monitor = { status: 'pending', signups: 0, threshold: 50 };

    // Update waitlist entry
    const slug = state[date].slug;
    if (slug && email) {
      const wlFile = path.join(WAITLIST_DIR, `${slug}.json`);
      if (fs.existsSync(wlFile)) {
        const waitlist = normalizeWaitlistData(JSON.parse(fs.readFileSync(wlFile, 'utf8'))).emails;
        const entry = waitlist.find(w => w.email === email);
        if (entry) {
          if (!entry.bookedCall) {
            entry.bookedCall = true;
            state[date].monitor.bookedCalls = (state[date].monitor.bookedCalls || 0) + 1;
          }
          const normalized = waitlist.map(normalizeWaitlistEntry);
          updateMonitorDemandFields(state[date], normalized);
          fs.writeFileSync(wlFile, JSON.stringify(normalized, null, 2), 'utf8');
        }
      }
    }

    savePipelineState(state);
    console.log(`[demand] ${date}: Booked call from ${email || 'unknown'}`);
    res.json({ bookedCalls: state[date].monitor.bookedCalls, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ================================================================
// FUNNEL ENDPOINTS
// ================================================================

// GET /api/funnel/summary — products grouped by funnel stage
router.get('/api/funnel/summary', (req, res) => {
  try {
    const state = loadPipelineState();
    const stages = { research: [], validate: [], build: [], deploy: [], iterate: [], graveyard: [] };

    for (const [key, ds] of Object.entries(state)) {
      if (!ds || !ds.slug) continue;
      const stage = ds.funnelStage || 'research';
      if (!stages[stage]) stages[stage] = [];
      stages[stage].push({
        key,
        slug: ds.slug,
        name: ds.topProduct || ds.slug,
        score: ds.topScore || 0,
        demandScore: ds.monitor && ds.monitor.demandScore || 0,
        signups: ds.monitor && ds.monitor.signups || 0,
        funnelStage: stage,
        funnelStageChangedAt: ds.funnelStageChangedAt,
        batchIndex: ds.batchIndex || 0,
        culledAt: ds.culledAt,
        cullReason: ds.cullReason,
        liveUrl: ds.deploy && ds.deploy.liveUrl || null
      });
    }

    const counts = {};
    for (const [stage, items] of Object.entries(stages)) {
      counts[stage] = items.length;
    }

    const funnelConfig = require('../../services/pipeline/pipelineService').loadFunnelConfig();
    const activeDeploys = (stages.deploy || []).length + (stages.iterate || []).length;

    res.json({ stages, counts, activeDeploys, maxDeploys: funnelConfig.maxRenderDeploys || 5 });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/pipeline/:date/promote — manually promote validate → build
router.post('/api/pipeline/:date/promote', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'Not found' });
    if (state[date].funnelStage !== 'validate') return res.status(400).json({ error: 'Product not in validate stage' });

    state[date].funnelStage = 'build';
    state[date].funnelStageChangedAt = new Date().toISOString();
    state[date].approved = true;
    savePipelineState(state);
    console.log(`[funnel] MANUALLY PROMOTED: ${state[date].topProduct || date}`);
    res.json({ promoted: true, date, stage: 'build' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/pipeline/:date/cull — manually cull any product
router.post('/api/pipeline/:date/cull', requireDashboardAdmin, express.json(), async (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'Not found' });

    const ds = state[date];
    // If deployed, teardown Render
    if (ds.deploy && ds.deploy.status === 'complete' && ds.deploy.renderServiceId) {
      try {
        const { suspendRenderService } = require('../../services/integrations/deployService');
        await suspendRenderService(ds.deploy.renderServiceId);
        ds.deploy.suspendedAt = new Date().toISOString();
      } catch (e) { console.error('[funnel] Render suspend failed:', e.message); }
    }

    ds.funnelStage = 'graveyard';
    ds.funnelStageChangedAt = new Date().toISOString();
    ds.culledAt = new Date().toISOString();
    ds.cullReason = req.body.reason || 'manual_cull';
    savePipelineState(state);
    console.log(`[funnel] MANUALLY CULLED: ${ds.topProduct || date}`);
    res.json({ culled: true, date });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
