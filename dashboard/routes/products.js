const express = require('express');
const fs = require('fs');
const path = require('path');
const { requireDashboardAdmin } = require('../middleware/adminAuth');

const BASE_DIR = path.join(__dirname, '..', '..');

const router = express.Router();

// In-memory tracking of running builds
const runningBuilds = {};
let nextPort = 3001;

// POST /api/builds/:dir/start
router.post('/api/builds/:dir/start', requireDashboardAdmin, express.json(), (req, res) => {
  const dir = req.params.dir;
  const buildDir = path.join(BASE_DIR, 'builds', dir);

  if (!fs.existsSync(buildDir)) {
    return res.status(404).json({ error: 'Build not found' });
  }

  if (runningBuilds[dir]) {
    return res.json({ running: true, port: runningBuilds[dir].port, url: `http://localhost:${runningBuilds[dir].port}` });
  }

  const port = nextPort++;
  const pkgPath = path.join(buildDir, 'package.json');

  // Update .env with the assigned port
  const envPath = path.join(buildDir, '.env');
  if (fs.existsSync(envPath)) {
    let envContent = fs.readFileSync(envPath, 'utf8');
    envContent = envContent.replace(/^PORT=.*/m, `PORT=${port}`);
    fs.writeFileSync(envPath, envContent, 'utf8');
  } else {
    fs.writeFileSync(envPath, `PORT=${port}\n`, 'utf8');
  }

  const { spawn } = require('child_process');

  // Run npm start with the port override
  const child = spawn('npm', ['start'], {
    cwd: buildDir,
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: true
  });

  const logLines = [];
  child.stdout.on('data', (data) => {
    const line = data.toString();
    logLines.push(line);
    if (logLines.length > 100) logLines.shift();
  });
  child.stderr.on('data', (data) => {
    logLines.push(data.toString());
    if (logLines.length > 100) logLines.shift();
  });

  child.on('exit', (code) => {
    console.log(`[launcher] ${dir} exited with code ${code}`);
    delete runningBuilds[dir];
  });

  child.on('error', (err) => {
    console.error(`[launcher] ${dir} error:`, err.message);
    delete runningBuilds[dir];
  });

  runningBuilds[dir] = { pid: child.pid, port, process: child, logLines, startTime: new Date().toISOString() };

  console.log(`[launcher] Started ${dir} on port ${port} (PID: ${child.pid})`);
  res.json({ running: true, port, url: `http://localhost:${port}`, pid: child.pid });
});

// POST /api/builds/:dir/stop
router.post('/api/builds/:dir/stop', requireDashboardAdmin, express.json(), (req, res) => {
  const dir = req.params.dir;
  const entry = runningBuilds[dir];

  if (!entry) {
    return res.json({ running: false });
  }

  try {
    // Kill the process tree on Windows
    const { execSync } = require('child_process');
    execSync(`taskkill /PID ${entry.pid} /T /F`, { stdio: 'ignore' });
  } catch (e) {
    try { entry.process.kill(); } catch (e2) { /* ignore */ }
  }

  delete runningBuilds[dir];
  console.log(`[launcher] Stopped ${dir}`);
  res.json({ running: false });
});

// GET /api/builds/:dir/run-status
router.get('/api/builds/:dir/run-status', (req, res) => {
  const dir = req.params.dir;
  const entry = runningBuilds[dir];

  if (!entry) {
    return res.json({ running: false });
  }

  res.json({
    running: true,
    port: entry.port,
    url: `http://localhost:${entry.port}`,
    pid: entry.pid,
    uptime: Math.floor((Date.now() - new Date(entry.startTime).getTime()) / 1000),
    log: entry.logLines.slice(-20).join('')
  });
});

// GET /api/builds/:dir
router.get('/api/builds/:dir', (req, res) => {
  try {
    const buildDir = path.join(BASE_DIR, 'builds', req.params.dir);
    if (!fs.existsSync(buildDir)) {
      return res.json({ files: [], exists: false });
    }

    function listFiles(dir, prefix) {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      let files = [];
      for (const entry of entries) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (entry.name === 'node_modules' || entry.name === '.git') continue;
          files = files.concat(listFiles(path.join(dir, entry.name), rel));
        } else {
          const stat = fs.statSync(path.join(dir, entry.name));
          files.push({ path: rel, size: stat.size });
        }
      }
      return files;
    }

    const files = listFiles(buildDir, '');
    res.json({ files, exists: true, count: files.length });
  } catch (error) {
    res.json({ error: error.message, files: [] });
  }
});

// GET /api/builds/:dir/file
router.get('/api/builds/:dir/file', (req, res) => {
  try {
    const filePath = path.join(BASE_DIR, 'builds', req.params.dir, req.query.path || '');
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found' });
    }
    const content = fs.readFileSync(filePath, 'utf8');
    res.json({ content, path: req.query.path });
  } catch (error) {
    res.json({ error: error.message });
  }
});

module.exports = router;
