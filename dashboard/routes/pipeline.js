const express = require('express');
const fs = require('fs');
const path = require('path');
const { loadPipelineState, savePipelineState, getPipelineDayState, getLastPipelineCheck } = require('../../services/pipeline/pipelineState');

const BASE_DIR = path.join(__dirname, '..', '..');

const router = express.Router();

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
router.post('/api/pipeline/:date/approve', express.json(), (req, res) => {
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
router.post('/api/pipeline/:date/skip', express.json(), (req, res) => {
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
router.post('/api/pipeline/:date/approve-deploy', express.json(), (req, res) => {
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
router.post('/api/pipeline/:date/force-build', express.json(), (req, res) => {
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

// POST /api/pipeline/:date/feedback
router.post('/api/pipeline/:date/feedback', express.json(), (req, res) => {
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
router.post('/api/pipeline/:date/iterate-pause', express.json(), (req, res) => {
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
router.post('/api/pipeline/:date/iterate-resume', express.json(), (req, res) => {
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
router.post('/api/pipeline/:date/post-now', express.json(), async (req, res) => {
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

module.exports = router;
