const express = require('express');
const fs = require('fs');
const path = require('path');
const { loadPipelineState, getLastPipelineCheck } = require('../../services/pipeline/pipelineState');
const { WORKER_STATUS_FILE } = require('../../shared/paths');

const BASE_DIR = path.join(__dirname, '..', '..');

const router = express.Router();

// GET /api/status
router.get('/api/status', (req, res) => {
  try {
    const missionPath = path.join(BASE_DIR, 'MAMBA-MISSION.md');
    const soulPath = path.join(BASE_DIR, 'SOUL.md');
    const exists = fs.existsSync(missionPath) && fs.existsSync(soulPath);

    const today = new Date().toISOString().split('T')[0];
    const pipelineState = loadPipelineState();
    const dayPipeline = pipelineState[today] || null;
    let worker = { status: 'unknown', online: false };
    if (fs.existsSync(WORKER_STATUS_FILE)) {
      try {
        const workerData = JSON.parse(fs.readFileSync(WORKER_STATUS_FILE, 'utf8'));
        const updatedAt = workerData.updatedAt ? new Date(workerData.updatedAt).getTime() : 0;
        worker = {
          ...workerData,
          online: !!updatedAt && (Date.now() - updatedAt < 90000)
        };
      } catch (e) { /* ignore */ }
    }

    res.json({
      status: 'online',
      lastCheck: new Date().toISOString(),
      exists: exists,
      message: exists ? 'Mamba control plane is operational' : 'Mamba control-plane configuration missing',
      pipeline: dayPipeline,
      lastPipelineCheck: getLastPipelineCheck(),
      worker
    });
  } catch (error) {
    res.json({ status: 'error', message: error.message });
  }
});

// GET /api/learnings
router.get('/api/learnings', (req, res) => {
  try {
    const errorsPath = path.join(BASE_DIR, '.learnings', 'ERRORS.md');
    const learningsPath = path.join(BASE_DIR, '.learnings', 'LEARNINGS.md');

    let errors = { total: 0, pending: 0, critical: 0, high: 0 };
    let learnings = { total: 0, pending: 0, resolved: 0, promoted: 0 };

    // Count errors - skip template section (everything before first --- separator after templates)
    if (fs.existsSync(errorsPath)) {
      const content = fs.readFileSync(errorsPath, 'utf8');
      const parts = content.split(/^---$/m);
      const actualContent = parts.length > 1 ? parts.slice(-1)[0] : '';

      errors.total = (actualContent.match(/##\s+\[ERR-\d{8}-/g) || []).length;
      errors.pending = (actualContent.match(/Status\*\*:\s*pending/g) || []).length;
      errors.critical = (actualContent.match(/Priority\*\*:\s*critical/g) || []).length;
      errors.high = (actualContent.match(/Priority\*\*:\s*high/g) || []).length;
    }

    // Count learnings - skip template section
    if (fs.existsSync(learningsPath)) {
      const content = fs.readFileSync(learningsPath, 'utf8');
      const parts = content.split(/^---$/m);
      const actualContent = parts.length > 1 ? parts.slice(-1)[0] : '';

      learnings.total = (actualContent.match(/##\s+\[LRN-\d{8}-/g) || []).length;
      learnings.pending = (actualContent.match(/Status\*\*:\s*pending/g) || []).length;
      learnings.resolved = (actualContent.match(/Status\*\*:\s*resolved/g) || []).length;
      learnings.promoted = (actualContent.match(/Status\*\*:\s*promoted/g) || []).length;
    }

    res.json({ errors, learnings });
  } catch (error) {
    res.json({ error: error.message });
  }
});

// GET /api/logs
router.get('/api/logs', (req, res) => {
  try {
    const memoryDir = path.join(BASE_DIR, 'memory');
    const files = fs.readdirSync(memoryDir)
      .filter(f => f.match(/^\d{4}-\d{2}-\d{2}\.md$/))
      .sort()
      .reverse()
      .slice(0, 3);

    const logs = {};
    files.forEach(file => {
      const content = fs.readFileSync(path.join(memoryDir, file), 'utf8');
      logs[file] = {
        path: file,
        lines: content.split('\n').length,
        preview: content.split('\n').slice(0, 5).join('\n')
      };
    });

    res.json({ logs, count: Object.keys(logs).length });
  } catch (error) {
    res.json({ error: error.message });
  }
});

// GET /api/health — Enhanced for PM2 monitoring
router.get('/api/health', (req, res) => {
  try {
    const memUsage = process.memoryUsage();
    const uptimeSeconds = process.uptime();
    const lastCheck = getLastPipelineCheck();
    const hour = new Date().getHours();
    const withinOperatingHours = hour >= 6 && hour <= 22;

    // Pipeline state readable check
    let pipelineReadable = false;
    try {
      loadPipelineState();
      pipelineReadable = true;
    } catch (e) { /* not readable */ }

    // Health determination
    const checks = {
      uptime: uptimeSeconds > 10,
      memory: memUsage.rss < 400 * 1024 * 1024,
      pipelineState: pipelineReadable,
      recentCheck: !withinOperatingHours || !lastCheck ||
        (Date.now() - new Date(lastCheck).getTime() < 10 * 60 * 1000)
    };

    const healthy = Object.values(checks).every(Boolean);

    const stats = {
      healthy,
      checks,
      timestamp: new Date().toISOString(),
      memory: memUsage,
      uptime: uptimeSeconds,
      pm2: !!process.env.pm_id,
      files: {
        soul: fs.existsSync(path.join(BASE_DIR, 'SOUL.md')),
        mission: fs.existsSync(path.join(BASE_DIR, 'MAMBA-MISSION.md')),
        agents: fs.existsSync(path.join(BASE_DIR, 'AGENTS.md')),
        memory: fs.existsSync(path.join(BASE_DIR, 'MEMORY.md')),
        learnings_dir: fs.existsSync(path.join(BASE_DIR, '.learnings'))
      }
    };

    res.status(healthy ? 200 : 503).json(stats);
  } catch (error) {
    res.status(503).json({ healthy: false, error: error.message });
  }
});

// GET /api/daily-summary
router.get('/api/daily-summary', (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];
    const logPath = path.join(BASE_DIR, 'memory', `${today}.md`);

    let summary = null;
    if (fs.existsSync(logPath)) {
      const content = fs.readFileSync(logPath, 'utf8');
      summary = {
        date: today,
        content: content,
        wordCount: content.split(/\s+/).length,
        sections: (content.match(/^## /gm) || []).length
      };
    }

    res.json({ summary });
  } catch (error) {
    res.json({ error: error.message });
  }
});

// GET /api/sheets-health
router.get('/api/sheets-health', async (req, res) => {
  try {
    const { checkSheetsHealth } = require('../../services/integrations/sheetsService');
    const health = await checkSheetsHealth();
    res.json(health);
  } catch (error) {
    res.json({ error: error.message });
  }
});

// GET /api/stripe-health
router.get('/api/stripe-health', async (req, res) => {
  try {
    const { checkStripeHealth } = require('../../services/integrations/stripeService');
    const health = await checkStripeHealth();
    res.json(health);
  } catch (error) {
    res.json({ error: error.message });
  }
});

module.exports = router;
