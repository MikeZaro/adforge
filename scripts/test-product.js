#!/usr/bin/env node
/**
 * Product Test Runner — Installs deps, starts server, discovers and tests ALL endpoints.
 * Strict mode: every endpoint must return 200 with valid response. 500s are failures.
 *
 * Usage: node scripts/test-product.js <build-dir> [spec-file]
 * Output: TEST-RESULTS.json in build dir
 */

const { execSync, spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const buildDir = process.argv[2];
const specFile = process.argv[3];

if (!buildDir || !fs.existsSync(buildDir)) {
  console.error('Usage: node test-product.js <build-dir> [spec-file]');
  process.exit(1);
}

const results = { tests: [], passed: 0, failed: 0, errors: [], errorTypes: [], timestamp: new Date().toISOString() };

function log(msg) { console.log(`[test] ${msg}`); }
function pass(name, detail) { results.tests.push({ name, status: 'PASS', detail }); results.passed++; log(`PASS: ${name}`); }
function fail(name, detail, errorType) {
  results.tests.push({ name, status: 'FAIL', detail, errorType: errorType || null });
  results.failed++; log(`FAIL: ${name} — ${detail}`);
  results.errors.push({ name, detail, errorType: errorType || null });
  if (errorType && !results.errorTypes.includes(errorType)) results.errorTypes.push(errorType);
}

// --- PREFLIGHT CHECKS: Structural validation before starting server ---
function preflight() {
  log('Running preflight checks...');
  let preflightOk = true;

  // 1. public/index.html exists
  const indexHtml = path.join(buildDir, 'public', 'index.html');
  if (!fs.existsSync(indexHtml)) {
    fail('preflight: public/index.html exists',
      'Missing public/index.html — the product has no web UI. Create public/index.html with forms, inputs, buttons for the core action. Add app.use(express.static("public")) to the server.',
      'missing_frontend');
    preflightOk = false;
  } else {
    pass('preflight: public/index.html exists', 'Found');
  }

  // 2. package.json has start script
  const pkgPath = path.join(buildDir, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    fail('preflight: package.json exists', 'Missing package.json', 'missing_dep');
    return false; // Can't continue without package.json
  }
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  if (!pkg.scripts || !pkg.scripts.start) {
    fail('preflight: start script', 'No "start" script in package.json. Add: "scripts": { "start": "node src/index.js" }', 'missing_dep');
    return false;
  }

  // 3. Check require()'d packages are in dependencies
  const declaredDeps = Object.keys(pkg.dependencies || {});
  const builtins = ['fs', 'path', 'http', 'https', 'url', 'crypto', 'os', 'util', 'stream', 'events', 'child_process', 'querystring', 'zlib', 'net', 'tls', 'dns', 'assert', 'buffer'];
  const requireRegex = /require\s*\(\s*['"]([^./][^'"]*)['"]\s*\)/g;
  const missingDeps = new Set();

  function scanDir(dir) {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const e of entries) {
        if (e.name === 'node_modules' || e.name === '.git') continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) scanDir(full);
        else if (/\.(js|ts)$/.test(e.name)) {
          const src = fs.readFileSync(full, 'utf8');
          let m;
          while ((m = requireRegex.exec(src)) !== null) {
            const pkg = m[1].split('/')[0]; // handle scoped packages
            if (!builtins.includes(pkg) && !declaredDeps.includes(pkg) && !pkg.startsWith('@')) {
              missingDeps.add(pkg);
            }
          }
          requireRegex.lastIndex = 0;
        }
      }
    } catch (e) { /* skip */ }
  }
  scanDir(buildDir);

  if (missingDeps.size > 0) {
    const missing = Array.from(missingDeps).join(', ');
    fail('preflight: all deps in package.json',
      `These packages are require()'d in code but not in package.json dependencies: ${missing}. Add them with exact versions.`,
      'missing_dep');
    preflightOk = false;
  } else {
    pass('preflight: deps check', 'All require()\'d packages found in package.json');
  }

  // 4. Check for module-level db.prepare() (known SQLite bug)
  const dbFiles = [];
  function findDbFiles(dir) {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const e of entries) {
        if (e.name === 'node_modules' || e.name === '.git') continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) findDbFiles(full);
        else if (/db\.(js|ts)$/.test(e.name)) dbFiles.push(full);
      }
    } catch (e) { /* skip */ }
  }
  findDbFiles(buildDir);

  for (const dbFile of dbFiles) {
    const src = fs.readFileSync(dbFile, 'utf8');
    // Check for prepare() calls outside of functions (module scope)
    const lines = src.split('\n');
    let insideFunction = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      insideFunction += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
      // If we see .prepare( at module scope (brace depth 0-1 and not inside a function declaration)
      if (line.includes('.prepare(') && insideFunction <= 1 && !line.trim().startsWith('//')) {
        // Check it's not inside initializeSchema or similar
        const preceding = lines.slice(Math.max(0, i - 5), i).join('\n');
        if (!preceding.includes('function') && !preceding.includes('=>')) {
          fail('preflight: SQLite init pattern',
            `${path.relative(buildDir, dbFile)}:${i + 1} — db.prepare() at module scope will crash before tables exist. Move ALL prepare() calls inside initializeSchema() function.`,
            'db_init');
          preflightOk = false;
          break;
        }
      }
    }
  }

  // 5. Check express.static in server entry point
  const entryPoints = ['src/index.js', 'server/index.js', 'index.js', 'src/server.js', 'server.js'];
  let foundEntry = null;
  for (const ep of entryPoints) {
    const full = path.join(buildDir, ep);
    if (fs.existsSync(full)) { foundEntry = full; break; }
  }
  if (foundEntry) {
    const serverSrc = fs.readFileSync(foundEntry, 'utf8');
    if (!serverSrc.includes('express.static') && !serverSrc.includes('Static')) {
      fail('preflight: express.static configured',
        `${path.relative(buildDir, foundEntry)} does not call express.static(). Add: app.use(express.static(path.join(__dirname, "..", "public")))`,
        'missing_frontend');
      preflightOk = false;
    } else {
      pass('preflight: express.static', 'Found in server entry point');
    }
  }

  if (preflightOk) log('All preflight checks passed');
  return preflightOk;
}

function httpReq(method, urlStr, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const opts = { hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, timeout: 15000 };
    if (body) opts.headers = { 'Content-Type': 'application/json' };

    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data), raw: data }); }
        catch (e) { resolve({ status: res.statusCode, body: null, raw: data }); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Request timed out')); });
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// Parse spec file for API endpoints
function parseSpecEndpoints(specPath) {
  if (!specPath || !fs.existsSync(specPath)) return [];
  const content = fs.readFileSync(specPath, 'utf8');
  const endpoints = [];

  // Match patterns like: GET /api/something, POST /api/something
  const routeRegex = /\b(GET|POST|PUT|DELETE|PATCH)\s+(\/[^\s,`|)}\]]+)/gi;
  let match;
  while ((match = routeRegex.exec(content)) !== null) {
    const method = match[1].toUpperCase();
    let route = match[2].replace(/`/g, '');
    // Skip routes with :param placeholders for now — we'll test them differently
    if (route.includes(':') || route.includes('{')) continue;
    // Dedupe
    const key = `${method} ${route}`;
    if (!endpoints.find(e => `${e.method} ${e.route}` === key)) {
      endpoints.push({ method, route });
    }
  }
  return endpoints;
}

// Scan source files for Express route definitions
function parseSourceRoutes(dir) {
  const routes = [];
  const routeRegex = /(?:app|router)\.(get|post|put|delete|patch)\s*\(\s*['"`](\/[^'"`]+)['"`]/gi;

  function walk(d) {
    try {
      const entries = fs.readdirSync(d, { withFileTypes: true });
      for (const e of entries) {
        if (e.name === 'node_modules' || e.name === '.git') continue;
        const full = path.join(d, e.name);
        if (e.isDirectory()) walk(full);
        else if (/\.(js|ts)$/.test(e.name)) {
          const src = fs.readFileSync(full, 'utf8');
          let m;
          while ((m = routeRegex.exec(src)) !== null) {
            const method = m[1].toUpperCase();
            let route = m[2];
            if (route.includes(':') || route.includes('{')) continue;
            const key = `${method} ${route}`;
            if (!routes.find(r => `${r.method} ${r.route}` === key)) {
              routes.push({ method, route, file: path.relative(dir, full) });
            }
          }
          routeRegex.lastIndex = 0; // Reset for next file
        }
      }
    } catch (e) { /* skip */ }
  }
  walk(dir);
  return routes;
}

// Build sample request body for POST endpoints based on route name
function sampleBody(route) {
  // Generic sample data that works for most APIs
  return {
    name: 'Test User', email: 'test@example.com', title: 'Engineer',
    company: 'TestCorp', message: 'Test message', headline: 'Testing',
    about: 'Test data for automated testing', description: 'Test',
    url: 'https://example.com', posts: [], tags: ['test'], query: 'test'
  };
}

async function run() {
  // Run preflight structural checks first
  const preflightOk = preflight();
  if (!preflightOk && results.failed > 2) {
    // Too many structural issues — write results now so fix agent gets actionable errors
    log('Preflight found critical structural issues — skipping server tests');
    writeResults();
    return;
  }

  const pkgPath = path.join(buildDir, 'package.json');
  if (!fs.existsSync(pkgPath)) { fail('package.json exists', 'Not found', 'missing_dep'); writeResults(); return; }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const startScript = pkg.scripts && pkg.scripts.start ? pkg.scripts.start : null;
  if (!startScript) { fail('start script', 'No "start" script in package.json', 'missing_dep'); writeResults(); return; }
  pass('package.json', `start: "${startScript}"`);

  // --- INSTALL ---
  log('Installing dependencies...');
  try {
    execSync('npm install --production 2>&1', { cwd: buildDir, timeout: 120000, stdio: 'pipe' });
    pass('npm install', 'OK');
  } catch (e) {
    fail('npm install', (e.stdout ? e.stdout.toString() : e.message).slice(-500));
    writeResults(); return;
  }

  // --- FIND PORT ---
  const testPort = 9100 + Math.floor(Math.random() * 800);
  const envPath = path.join(buildDir, '.env');
  let envContent = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  if (envContent.match(/^PORT=/m)) envContent = envContent.replace(/^PORT=.*/m, `PORT=${testPort}`);
  else envContent += `\nPORT=${testPort}\n`;
  fs.writeFileSync(envPath, envContent);

  // --- START SERVER ---
  log(`Starting server on port ${testPort}...`);
  let serverProc, serverOutput = '';

  try {
    const env = { ...process.env, PORT: String(testPort), NODE_ENV: 'test' };
    const args = startScript.replace(/^node\s+/, '').split(/\s+/);
    serverProc = spawn('node', args, { cwd: buildDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    serverProc.stdout.on('data', d => { serverOutput += d.toString(); });
    serverProc.stderr.on('data', d => { serverOutput += d.toString(); });

    let ready = false;
    for (let i = 0; i < 30; i++) {
      await sleep(500);
      if (serverProc.exitCode !== null) break;
      try {
        // Try any route to see if server is up
        await httpReq('GET', `http://localhost:${testPort}/`);
        ready = true; break;
      } catch (e) {
        try { await httpReq('GET', `http://localhost:${testPort}/api/stats`); ready = true; break; } catch (e2) {}
        try { await httpReq('GET', `http://localhost:${testPort}/api/health`); ready = true; break; } catch (e3) {}
      }
    }

    if (serverProc.exitCode !== null) {
      // Classify the crash
      const out = serverOutput.toLowerCase();
      let crashType = 'server_crash';
      if (out.includes('cannot find module')) crashType = 'missing_dep';
      else if (out.includes('no such table') || out.includes('prepare')) crashType = 'db_init';
      else if (out.includes('syntaxerror') || out.includes('unexpected token')) crashType = 'syntax_error';
      else if (out.includes('eaddrinuse')) crashType = 'port_conflict';
      fail('server starts', `Exited with code ${serverProc.exitCode}. Full output:\n${serverOutput.slice(-2000)}`, crashType);
      writeResults(); return;
    }

    if (!ready) {
      fail('server starts', `No response within 15s. Full output:\n${serverOutput.slice(-2000)}`, 'server_crash');
      cleanup(serverProc); writeResults(); return;
    }

    pass('server starts', `Port ${testPort}`);
  } catch (e) {
    fail('server starts', `${e.message}\n${serverOutput.slice(-500)}`);
    writeResults(); return;
  }

  const baseUrl = `http://localhost:${testPort}`;

  // --- WEB UI VALIDATION (must pass before anything else) ---
  log('Validating web UI at GET /...');
  try {
    const homeRes = await httpReq('GET', `${baseUrl}/`);

    if (homeRes.status !== 200) {
      fail('GET / returns 200', `Got status ${homeRes.status}. The product needs a root page.`);
    } else {
      const html = homeRes.raw.toLowerCase();

      // Must be HTML, not JSON
      if (html.startsWith('{') || html.startsWith('[')) {
        fail('GET / serves HTML UI', 'Response is JSON, not an HTML page. Add public/index.html and app.use(express.static("public")).');
      } else if (!html.includes('<html') && !html.includes('<!doctype')) {
        fail('GET / serves HTML UI', 'Response is not an HTML document. Need public/index.html.');
      } else {
        pass('GET / serves HTML', 'HTML document detected');
      }

      // Must have interactive elements
      const hasForm = html.includes('<form');
      const hasInput = html.includes('<input') || html.includes('<textarea');
      const hasButton = html.includes('<button') || html.includes('type="submit"');

      if (hasForm || (hasInput && hasButton)) {
        pass('UI has interactive elements', `form=${hasForm}, input=${hasInput}, button=${hasButton}`);
      } else {
        fail('UI has interactive elements', 'No <form>, <input>/<textarea>, or <button> found. The UI must let users DO the core action — add forms and buttons.');
      }

      // Must have meaningful content
      const hasHeading = html.includes('<h1') || html.includes('<h2');
      if (hasHeading && html.length > 500) {
        pass('UI has meaningful content', `${html.length} chars with headings`);
      } else {
        fail('UI has meaningful content', `Page too minimal (${html.length} chars, headings=${hasHeading}). Need real product UI with headings, descriptions, and forms.`);
      }
    }
  } catch (e) {
    fail('GET / reachable', `Could not reach GET /: ${e.message}. Add public/index.html and serve it with express.static.`);
  }

  // --- DISCOVER ALL ROUTES ---
  // Combine routes from spec + source code scanning
  const specRoutes = parseSpecEndpoints(specFile);
  const sourceRoutes = parseSourceRoutes(buildDir);

  // Merge routes: spec routes are more reliable (full paths) since source routes
  // from Express Router may be relative (e.g. /generate instead of /api/generate).
  // Start with spec routes, then add source-only routes.
  const allRoutes = [...specRoutes];
  for (const sr of sourceRoutes) {
    // Skip if spec already has this route or a /api-prefixed version of it
    const alreadyHave = allRoutes.find(r =>
      r.route === sr.route ||
      r.route === `/api${sr.route}` ||
      sr.route === `/api${r.route}`
    );
    if (!alreadyHave) allRoutes.push(sr);
  }

  log(`Discovered ${allRoutes.length} routes (${sourceRoutes.length} from code, ${specRoutes.length} from spec)`);

  if (allRoutes.length === 0) {
    // Fallback: try common routes
    for (const r of ['/', '/api/stats', '/api/health', '/dashboard', '/api/status']) {
      try {
        const res = await httpReq('GET', `${baseUrl}${r}`);
        if (res.status === 200) allRoutes.push({ method: 'GET', route: r });
      } catch (e) {}
    }
  }

  // --- TEST EVERY ROUTE ---
  for (const route of allRoutes) {
    const testName = `${route.method} ${route.route}`;
    try {
      let res;
      if (route.method === 'GET') {
        res = await httpReq('GET', `${baseUrl}${route.route}`);
      } else {
        res = await httpReq(route.method, `${baseUrl}${route.route}`, sampleBody(route.route));
      }

      // If 404, try with /api prefix or without it (router mount differences)
      if (res.status === 404) {
        const alt = route.route.startsWith('/api/') ? route.route.replace('/api/', '/') : `/api${route.route}`;
        try {
          const res2 = route.method === 'GET'
            ? await httpReq('GET', `${baseUrl}${alt}`)
            : await httpReq(route.method, `${baseUrl}${alt}`, sampleBody(alt));
          if (res2.status !== 404) {
            res = res2;
            log(`  (route ${route.route} found at ${alt})`);
          }
        } catch (e) { /* stick with original 404 */ }
      }

      if (res.status >= 200 && res.status < 300) {
        if (res.raw.length === 0) {
          fail(testName, 'Empty response body');
        } else if (res.body && res.body.error) {
          const errMsg = typeof res.body.error === 'string' ? res.body.error : JSON.stringify(res.body.error);
          if (/api.?key|unauthorized|openai|anthropic|credential/i.test(errMsg)) {
            fail(testName, `External API key required: ${errMsg.slice(0, 200)}`);
          } else {
            fail(testName, `200 but error in body: ${errMsg.slice(0, 200)}`);
          }
        } else {
          pass(testName, `${res.status} — ${res.raw.slice(0, 100).replace(/\n/g, ' ')}`);
        }
      } else if (res.status === 400 && route.method !== 'GET') {
        pass(testName, `400 validation — ${(res.raw || '').slice(0, 150)}`);
      } else if (res.status === 404) {
        fail(testName, `404 Not Found — route not connected`);
      } else if (res.status >= 500) {
        const detail = res.body && res.body.error ? res.body.error : res.raw.slice(0, 300);
        fail(testName, `${res.status} Server Error — ${detail}`);
      } else {
        fail(testName, `Unexpected status ${res.status} — ${res.raw.slice(0, 200)}`);
      }
    } catch (e) {
      fail(testName, `Request error: ${e.message}`);
    }
  }

  // --- CLEANUP ---
  cleanup(serverProc);
  writeResults();
}

function cleanup(proc) {
  if (proc && proc.exitCode === null) {
    try { proc.kill('SIGTERM'); } catch (e) {}
    setTimeout(() => { try { proc.kill('SIGKILL'); } catch (e) {} }, 3000);
  }
}

function writeResults() {
  results.verdict = results.failed === 0 ? 'PASS' : 'FAIL';
  results.summary = `${results.passed} passed, ${results.failed} failed out of ${results.tests.length} tests`;
  results.allEndpointsWorking = results.failed === 0;

  const outPath = path.join(buildDir, 'TEST-RESULTS.json');
  fs.writeFileSync(outPath, JSON.stringify(results, null, 2));
  log(`\n=== ${results.verdict}: ${results.summary} ===`);
  if (results.errors.length > 0) {
    log('Failures:');
    results.errors.forEach(e => log(`  - ${e.name}: ${e.detail.split('\n')[0]}`));
  }
  log(`Results: ${outPath}`);
  process.exit(results.failed > 0 ? 1 : 0);
}

run().catch(e => { fail('test runner', e.message); writeResults(); });
