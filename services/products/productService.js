const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { BASE_DIR } = require('../../shared/config');

const runningBuilds = {};
let nextPort = 3001;

function startBuild(dir) {
  const buildDir = path.join(BASE_DIR, 'builds', dir);
  if (!fs.existsSync(buildDir)) return { error: 'Build not found' };

  // If already running, return existing info
  if (runningBuilds[dir] && runningBuilds[dir].process) {
    try {
      process.kill(runningBuilds[dir].pid, 0); // Check if alive
      return { running: true, port: runningBuilds[dir].port, url: `http://localhost:${runningBuilds[dir].port}` };
    } catch (e) {
      // Process died, clean up
      delete runningBuilds[dir];
    }
  }

  const port = nextPort++;
  const pkgPath = path.join(buildDir, 'package.json');

  // Install deps if needed
  if (fs.existsSync(pkgPath) && !fs.existsSync(path.join(buildDir, 'node_modules'))) {
    try {
      require('child_process').execSync('npm install', { cwd: buildDir, timeout: 120000, stdio: 'pipe' });
    } catch (e) {
      console.error(`[product] npm install failed for ${dir}:`, e.message.substring(0, 200));
    }
  }

  // Update .env with port
  const envPath = path.join(buildDir, '.env');
  if (fs.existsSync(envPath)) {
    let env = fs.readFileSync(envPath, 'utf8');
    env = env.replace(/PORT=\d+/, `PORT=${port}`);
    fs.writeFileSync(envPath, env);
  } else {
    fs.writeFileSync(envPath, `PORT=${port}\n`);
  }

  // Start the app
  const logFile = path.join(buildDir, 'run.log');
  const logStream = fs.createWriteStream(logFile, { flags: 'w' });

  const child = spawn('node', ['.'], {
    cwd: buildDir,
    env: { ...process.env, PORT: String(port), NODE_ENV: 'development' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: false
  });

  child.stdout.pipe(logStream);
  child.stderr.pipe(logStream);

  runningBuilds[dir] = {
    process: child,
    pid: child.pid,
    port,
    startTime: new Date().toISOString(),
    logFile
  };

  child.on('exit', (code) => {
    console.log(`[product] ${dir} exited with code ${code}`);
    if (runningBuilds[dir]) {
      runningBuilds[dir].process = null;
      runningBuilds[dir].exitCode = code;
    }
  });

  return { running: true, port, url: `http://localhost:${port}`, pid: child.pid };
}

function stopBuild(dir) {
  const info = runningBuilds[dir];
  if (!info || !info.pid) return { running: false };

  try {
    // Windows: use taskkill to kill process tree
    if (process.platform === 'win32') {
      require('child_process').execSync(`taskkill /PID ${info.pid} /T /F`, { stdio: 'ignore' });
    } else {
      process.kill(-info.pid, 'SIGTERM');
    }
  } catch (e) { /* already dead */ }

  delete runningBuilds[dir];
  return { running: false };
}

function getBuildRunStatus(dir) {
  const info = runningBuilds[dir];
  if (!info) return { running: false };

  let alive = false;
  try { process.kill(info.pid, 0); alive = true; } catch (e) {}

  const result = {
    running: alive,
    port: info.port,
    url: `http://localhost:${info.port}`,
    pid: info.pid,
    startTime: info.startTime,
    uptime: alive ? Math.floor((Date.now() - new Date(info.startTime).getTime()) / 1000) : 0
  };

  // Include last 20 log lines
  if (info.logFile && fs.existsSync(info.logFile)) {
    try {
      const log = fs.readFileSync(info.logFile, 'utf8');
      result.log = log.split('\n').slice(-20).join('\n');
    } catch (e) {}
  }

  return result;
}

function listBuildFiles(dir) {
  const buildDir = path.join(BASE_DIR, 'builds', dir);
  if (!fs.existsSync(buildDir)) return { exists: false, files: [] };

  const files = [];
  function walk(d, prefix) {
    const entries = fs.readdirSync(d, { withFileTypes: true });
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), rel);
      else {
        const stat = fs.statSync(path.join(d, e.name));
        files.push({ path: rel, size: stat.size });
      }
    }
  }
  walk(buildDir, '');
  return { exists: true, files, count: files.length };
}

function readBuildFile(dir, filePath) {
  const fullPath = path.join(BASE_DIR, 'builds', dir, filePath);
  if (!fs.existsSync(fullPath)) return null;
  return fs.readFileSync(fullPath, 'utf8');
}

module.exports = { startBuild, stopBuild, getBuildRunStatus, listBuildFiles, readBuildFile };
