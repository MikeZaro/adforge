const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = 3000;
const BASE_DIR = path.join(__dirname, '..');

app.use(express.static(path.join(__dirname, 'public')));

// API: Get Mamba status
app.get('/api/status', (req, res) => {
  try {
    const missionPath = path.join(BASE_DIR, 'MAMBA-MISSION.md');
    const soulPath = path.join(BASE_DIR, 'SOUL.md');
    const exists = fs.existsSync(missionPath) && fs.existsSync(soulPath);
    
    res.json({
      status: 'online',
      lastCheck: new Date().toISOString(),
      exists: exists,
      message: exists ? 'Mamba is operational' : 'Mamba configuration missing'
    });
  } catch (error) {
    res.json({ status: 'error', message: error.message });
  }
});

// API: Get learnings status
app.get('/api/learnings', (req, res) => {
  try {
    const errorsPath = path.join(BASE_DIR, '.learnings', 'ERRORS.md');
    const learningsPath = path.join(BASE_DIR, '.learnings', 'LEARNINGS.md');
    
    let errors = { total: 0, pending: 0, critical: 0, high: 0 };
    let learnings = { total: 0, pending: 0, resolved: 0, promoted: 0 };
    
    // Count errors
    if (fs.existsSync(errorsPath)) {
      const content = fs.readFileSync(errorsPath, 'utf8');
      errors.total = (content.match(/##\s+\[ERR-/g) || []).length;
      errors.pending = (content.match(/Status\*\*:\s*pending/g) || []).length;
      errors.critical = (content.match(/Priority\*\*:\s*critical/g) || []).length;
      errors.high = (content.match(/Priority\*\*:\s*high/g) || []).length;
    }
    
    // Count learnings
    if (fs.existsSync(learningsPath)) {
      const content = fs.readFileSync(learningsPath, 'utf8');
      learnings.total = (content.match(/##\s+\[LRN-/g) || []).length;
      learnings.pending = (content.match(/Status\*\*:\s*pending/g) || []).length;
      learnings.resolved = (content.match(/Status\*\*:\s*resolved/g) || []).length;
      learnings.promoted = (content.match(/Status\*\*:\s*promoted/g) || []).length;
    }
    
    res.json({ errors, learnings });
  } catch (error) {
    res.json({ error: error.message });
  }
});

// API: Get recent logs
app.get('/api/logs', (req, res) => {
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

// API: Get system health
app.get('/api/health', (req, res) => {
  try {
    const stats = {
      timestamp: new Date().toISOString(),
      memory: process.memoryUsage(),
      uptime: process.uptime(),
      files: {
        soul: fs.existsSync(path.join(BASE_DIR, 'SOUL.md')),
        mission: fs.existsSync(path.join(BASE_DIR, 'MAMBA-MISSION.md')),
        agents: fs.existsSync(path.join(BASE_DIR, 'AGENTS.md')),
        memory: fs.existsSync(path.join(BASE_DIR, 'MEMORY.md')),
        learnings_dir: fs.existsSync(path.join(BASE_DIR, '.learnings'))
      }
    };
    
    res.json(stats);
  } catch (error) {
    res.json({ error: error.message });
  }
});

// API: Get daily summary
app.get('/api/daily-summary', (req, res) => {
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

app.listen(PORT, () => {
  console.log(`Mamba Dashboard running at http://localhost:${PORT}`);
});
