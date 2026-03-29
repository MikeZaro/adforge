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
const { parseSpecContract: parseSharedSpecContract } = require('../shared/specAcceptance');

const buildDir = process.argv[2];
const specFile = process.argv[3];

if (!buildDir || !fs.existsSync(buildDir)) {
  console.error('Usage: node test-product.js <build-dir> [spec-file]');
  process.exit(1);
}

const {
  parseSpecScenarios, checkResponseQuality, isAiRoute,
  checkXssReflection, checkSqlErrorExposure,
  checkHtmlSemantics, extractInternalLinks, checkFrontendErrorHandling,
  evaluateUxStateCoverage, evaluateAuthBillingCoverage,
  XSS_PAYLOAD, SQL_PAYLOAD
} = require('./test-helpers');

const results = {
  tests: [], passed: 0, failed: 0, warnings: 0,
  errors: [], errorTypes: [], uxWarnings: [],
  specCompliance: { passed: 0, failed: 0, features: [] },
  securityIssues: [],
  timestamp: new Date().toISOString()
};

function log(msg) { console.log(`[test] ${msg}`); }
function pass(name, detail) { results.tests.push({ name, status: 'PASS', detail }); results.passed++; log(`PASS: ${name}`); }
function fail(name, detail, errorType) {
  results.tests.push({ name, status: 'FAIL', detail, errorType: errorType || null });
  results.failed++; log(`FAIL: ${name} — ${detail}`);
  results.errors.push({ name, detail, errorType: errorType || null });
  if (errorType && !results.errorTypes.includes(errorType)) results.errorTypes.push(errorType);
}
function warn(name, detail) {
  results.tests.push({ name, status: 'WARN', detail });
  results.warnings++;
  log(`WARN: ${name} — ${detail}`);
  results.uxWarnings.push({ name, detail });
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
function parseSpecContract(specPath) {
  if (!specPath || !fs.existsSync(specPath)) return { endpoints: [], pages: [], requestBodies: {}, uiControls: [] };
  const content = fs.readFileSync(specPath, 'utf8');
  const endpoints = [];
  const pages = [];
  const requestBodies = {};
  const uiControls = [];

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

  const endpointBlockRegex = /###\s+`(GET|POST|PUT|DELETE|PATCH)\s+([^`]+)`([\s\S]*?)(?=\n###\s+`|\n##\s|$)/g;
  while ((match = endpointBlockRegex.exec(content)) !== null) {
    const method = match[1].toUpperCase();
    const route = match[2].trim();
    const block = match[3];
    const requestMatch = block.match(/Request body:[\s\S]*?```json\s*([\s\S]*?)```/i);
    if (requestMatch) {
      const rawJson = requestMatch[1]
        .replace(/\/\/.*$/gm, '')
        .trim();
      try {
        requestBodies[`${method} ${route}`] = JSON.parse(rawJson);
      } catch (e) {
        // Ignore malformed example JSON and fall back to heuristics.
      }
    }
  }

  const pageRegex = /(?:navigate to|visit)\s+(\/[a-z0-9/_-]+)/gi;
  while ((match = pageRegex.exec(content)) !== null) {
    const page = match[1];
    if (!page.startsWith('/api') && !pages.includes(page)) {
      pages.push(page);
    }
  }

  const htmlPageRegex = /public\/([a-z0-9_-]+)\.html/gi;
  while ((match = htmlPageRegex.exec(content)) !== null) {
    const page = match[1] === 'index' ? '/' : `/${match[1]}`;
    if (!pages.includes(page)) pages.push(page);
  }

  const controlPatterns = [
    /click\s+"([^"]+)"/gi,
    /shows?\s+"([^"]+)"/gi,
    /option to\s+"([^"]+)"/gi,
    /button\s*(?:label)?[:\s]+"([^"]+)"/gi
  ];
  for (const pattern of controlPatterns) {
    while ((match = pattern.exec(content)) !== null) {
      const label = match[1].trim();
      if (label && !uiControls.includes(label)) uiControls.push(label);
    }
  }

  return { endpoints, pages, requestBodies, uiControls };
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
function sampleBody(route, method, specContract) {
  const specKey = `${(method || 'POST').toUpperCase()} ${route}`;
  if (specContract && specContract.requestBodies && specContract.requestBodies[specKey]) {
    return specContract.requestBodies[specKey];
  }

  const generic = {
    name: 'Test User', email: 'test@example.com', title: 'Engineer',
    company: 'TestCorp', message: 'Test message', headline: 'Testing',
    about: 'Test data for automated testing', description: 'Test',
    url: 'https://example.com', posts: [], tags: ['test'], query: 'test'
  };

  const lower = route.toLowerCase();
  if (lower.includes('/api/upload')) {
    return {
      text: '# FAQ\nPassword resets are sent from noreply@example.com within 5 minutes.',
      files: []
    };
  }
  if (lower.includes('/api/generate')) {
    return {
      input: 'Test input',
      query: 'Test query',
      tone: 'professional',
      ticketText: 'Subject: Password reset\n\nI clicked forgot password and no email arrived.'
    };
  }
  if (lower.includes('/api/feedback')) {
    return {
      ticketId: 'test-ticket',
      helpful: true,
      comment: 'Helpful response',
      message: 'General feedback'
    };
  }
  if (lower.includes('/api/waitlist')) {
    return {
      email: 'test@example.com',
      source: 'automated-test'
    };
  }
  return generic;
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
  let homeHtml = '';

  // --- WEB UI VALIDATION (must pass before anything else) ---
  log('Validating web UI at GET /...');
  try {
    const homeRes = await httpReq('GET', `${baseUrl}/`);

    if (homeRes.status !== 200) {
      fail('GET / returns 200', `Got status ${homeRes.status}. The product needs a root page.`);
    } else {
      homeHtml = homeRes.raw || '';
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

      const specContract = parseSharedSpecContract(specFile);
      const lowerControls = (specContract.uiControls || []).map(control => control.toLowerCase());
      const matchedControls = lowerControls.filter(control => html.includes(control));
      const requiredMatches = Math.min(3, lowerControls.length);
      if (requiredMatches > 0) {
        if (matchedControls.length >= requiredMatches) {
          pass('UI reflects spec controls', `${matchedControls.length}/${lowerControls.length} controls found`);
        } else {
          fail('UI reflects spec controls', `Only found ${matchedControls.length}/${lowerControls.length} expected control labels from spec user flows.`);
        }
      }
    }
  } catch (e) {
    fail('GET / reachable', `Could not reach GET /: ${e.message}. Add public/index.html and serve it with express.static.`);
  }

  // --- DISCOVER ALL ROUTES ---
  // Combine routes from spec + source code scanning
  const specContract = parseSharedSpecContract(specFile);
  const specRoutes = specContract.endpoints;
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

  // --- TEST SPEC-DESCRIBED PAGES ---
  for (const page of specContract.pages) {
    try {
      const res = await httpReq('GET', `${baseUrl}${page}`);
      if (res.status === 200 && /<html|<!doctype/i.test(res.raw)) {
        pass(`GET ${page} serves page`, 'HTML page reachable');
      } else if (res.status === 404) {
        fail(`GET ${page} serves page`, 'Spec page not found (404)');
      } else {
        fail(`GET ${page} serves page`, `Unexpected status ${res.status}`);
      }
    } catch (e) {
      fail(`GET ${page} serves page`, `Request error: ${e.message}`);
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
        res = await httpReq(route.method, `${baseUrl}${route.route}`, sampleBody(route.route, route.method, specContract));
      }

      // If 404, try with /api prefix or without it (router mount differences)
      if (res.status === 404) {
        const alt = route.route.startsWith('/api/') ? route.route.replace('/api/', '/') : `/api${route.route}`;
        try {
          const res2 = route.method === 'GET'
            ? await httpReq('GET', `${baseUrl}${alt}`)
            : await httpReq(route.method, `${baseUrl}${alt}`, sampleBody(alt, route.method, specContract));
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

  // =========================================================================
  // NEW TEST PHASES: Feature tests, Response quality, UX, Resilience/Security
  // =========================================================================

  // --- PHASE A: SPEC-DRIVEN FEATURE TESTS ---
  log('\n--- Running spec-driven feature tests ---');
  const scenarios = specFile ? parseSpecScenarios(specFile) : [];
  if (scenarios.length > 0) {
    for (const scenario of scenarios) {
      const scenarioName = `feature: ${scenario.name}`;
      try {
        let lastResponse = null;
        let allStepsOk = true;

        // Execute setup + action steps
        for (const step of scenario.steps) {
          const res = step.method === 'GET'
            ? await httpReq('GET', `${baseUrl}${step.route}`)
            : await httpReq(step.method, `${baseUrl}${step.route}`, step.body);

          if (res.status >= 400) {
            fail(scenarioName, `${step.type} step failed: ${step.method} ${step.route} returned ${res.status}`, 'spec_compliance');
            allStepsOk = false;
            break;
          }
          lastResponse = res;
        }

        if (!allStepsOk || !lastResponse) continue;

        // Run assertions
        const responseText = lastResponse.raw || JSON.stringify(lastResponse.body || '');
        let assertionsPassed = true;

        for (const assertion of scenario.assertions) {
          const checks = assertion.type === 'compound' ? assertion.checks : [assertion];
          for (const check of checks) {
            if (check.type === 'contains') {
              if (!responseText.toLowerCase().includes(check.value.toLowerCase())) {
                fail(scenarioName, `Response does not contain "${check.value}"`, 'spec_compliance');
                assertionsPassed = false;
              }
            } else if (check.type === 'not_contains') {
              if (responseText.toLowerCase().includes(check.value.toLowerCase())) {
                fail(scenarioName, `Response contains "${check.value}" (should not)`, 'spec_compliance');
                assertionsPassed = false;
              }
            } else if (check.type === 'min_length') {
              const dataText = (lastResponse.body && lastResponse.body.data)
                ? JSON.stringify(lastResponse.body.data)
                : responseText;
              if (dataText.length < check.value) {
                fail(scenarioName, `Response length ${dataText.length} < minimum ${check.value}`, 'spec_compliance');
                assertionsPassed = false;
              }
            } else if (check.type === 'status') {
              if (lastResponse.status !== check.value) {
                fail(scenarioName, `Expected status ${check.value}, got ${lastResponse.status}`, 'spec_compliance');
                assertionsPassed = false;
              }
            }
          }
        }

        if (assertionsPassed) {
          pass(scenarioName, 'All assertions passed');
          results.specCompliance.passed++;
        } else {
          results.specCompliance.failed++;
        }
        results.specCompliance.features.push({ name: scenario.name, passed: assertionsPassed });
      } catch (e) {
        fail(scenarioName, `Error: ${e.message}`, 'spec_compliance');
        results.specCompliance.failed++;
        results.specCompliance.features.push({ name: scenario.name, passed: false });
      }
    }
  } else {
    log('No Test Scenarios section found in spec — running auto-generated feature checks');
    // Auto-check: AI-powered POST endpoints should return non-trivial responses
    for (const route of allRoutes) {
      if (route.method !== 'POST' || !isAiRoute(route.route)) continue;
      try {
        const res1 = await httpReq('POST', `${baseUrl}${route.route}`, { input: 'How to reset password', query: 'password reset', text: 'test query about passwords' });
        const res2 = await httpReq('POST', `${baseUrl}${route.route}`, { input: 'Billing dispute process', query: 'billing dispute', text: 'test query about billing' });
        if (res1.status >= 200 && res1.status < 300 && res2.status >= 200 && res2.status < 300) {
          const text1 = res1.raw || '';
          const text2 = res2.raw || '';
          if (text1 === text2 && text1.length > 10) {
            warn(`auto-feature: ${route.route} mock diversity`, 'Same response for different inputs — mock may be static');
          }
          if (text1.length < 50) {
            warn(`auto-feature: ${route.route} response depth`, `Response only ${text1.length} chars — may not be functional`);
          }
        }
      } catch (e) { /* non-critical */ }
    }
  }

  // --- PHASE B: RESPONSE QUALITY CHECKS (on POST route results already collected) ---
  log('\n--- Running response quality checks ---');
  for (const route of allRoutes) {
    if (route.method !== 'POST') continue;
    try {
      const body = sampleBody(route.route, route.method, specContract);
      const res = await httpReq('POST', `${baseUrl}${route.route}`, body);
      if (res.status >= 200 && res.status < 300) {
        const { ok, issues } = checkResponseQuality(res.body || res.raw, route.route, isAiRoute(route.route));
        if (!ok) {
          for (const issue of issues) {
            warn(`response-quality: ${route.route}`, issue);
          }
        }
      }
    } catch (e) { /* non-critical */ }
  }

  // --- PHASE C: UX QUALITY GATE ---
  log('\n--- Running UX quality checks ---');
  try {
    const homeRes = await httpReq('GET', `${baseUrl}/`);
    if (homeRes.status === 200 && homeRes.raw) {
      homeHtml = homeRes.raw;
      // Semantic HTML
      const { issues: htmlIssues } = checkHtmlSemantics(homeRes.raw);
      for (const issue of htmlIssues) {
        warn('ux: semantic HTML', issue);
      }

      // Navigation consistency: check internal links
      const links = extractInternalLinks(homeRes.raw);
      for (const link of links.slice(0, 10)) { // Cap at 10 to stay within time budget
        try {
          const linkUrl = link.startsWith('/') ? `${baseUrl}${link}` : `${baseUrl}/${link}`;
          const linkRes = await httpReq('GET', linkUrl);
          if (linkRes.status === 404) {
            warn('ux: broken link', `Link "${link}" returns 404`);
          }
        } catch (e) { /* skip */ }
      }

      // Check error display element in HTML
      if (!homeRes.raw.match(/class=["'][^"']*error[^"']*["']|id=["']error["']|role=["']alert["']/i)) {
        warn('ux: error display', 'No error display element found in HTML (class="error" or role="alert")');
      }
    }

    // Check frontend JS for error handling and loading states
    const appJsPath = path.join(buildDir, 'public', 'app.js');
    if (fs.existsSync(appJsPath)) {
      const jsSource = fs.readFileSync(appJsPath, 'utf8');
      const jsIssues = checkFrontendErrorHandling(jsSource);
      for (const issue of jsIssues) {
        warn('ux: frontend JS', issue);
      }

      const uxCoverage = evaluateUxStateCoverage(homeHtml, jsSource, specContract.uxStates || []);
      for (const finding of uxCoverage) {
        if (finding.covered) {
          pass(`ux contract: ${finding.state}`, finding.detail);
        } else {
          fail(`ux contract: ${finding.state}`, finding.detail, 'ux_contract');
        }
      }

      const authCoverage = evaluateAuthBillingCoverage(homeHtml, jsSource, specContract.authBillingExpectations || []);
      for (const finding of authCoverage) {
        if (finding.covered) {
          pass(`auth/billing contract: ${finding.expectation}`, finding.detail);
        } else {
          fail(`auth/billing contract: ${finding.expectation}`, finding.detail, 'auth_billing_contract');
        }
      }
    }

    // Empty state check: GET listing endpoints on fresh db
    for (const route of allRoutes) {
      if (route.method !== 'GET' || route.route === '/') continue;
      try {
        const res = await httpReq('GET', `${baseUrl}${route.route}`);
        if (res.status === 200 && res.raw) {
          if (res.raw.trim() === '[]' || res.raw.trim() === '{}') {
            warn('ux: empty state', `${route.route} returns raw ${res.raw.trim()} — should have a wrapper or message`);
          }
        }
      } catch (e) { /* skip */ }
    }
  } catch (e) {
    log(`UX checks error: ${e.message}`);
  }

  // --- PHASE D: RESILIENCE & SECURITY ---
  log('\n--- Running resilience & security tests ---');
  for (const route of allRoutes) {
    if (route.method !== 'POST') continue;
    const routeName = `${route.method} ${route.route}`;

    // XSS reflection check
    try {
      const xssBody = {};
      const fieldNames = ['input', 'text', 'query', 'message', 'name', 'email', 'content', 'body', 'title', 'description'];
      for (const f of fieldNames) xssBody[f] = XSS_PAYLOAD;

      const res = await httpReq('POST', `${baseUrl}${route.route}`, xssBody);
      if (checkXssReflection(res.raw)) {
        fail(`security: XSS ${routeName}`, 'XSS payload reflected in response — sanitize user input', 'security');
        results.securityIssues.push({ route: routeName, type: 'xss_reflection' });
      }
    } catch (e) { /* non-critical */ }

    // SQL injection check
    try {
      const sqlBody = {};
      const fieldNames = ['input', 'text', 'query', 'name', 'id'];
      for (const f of fieldNames) sqlBody[f] = SQL_PAYLOAD;

      const res = await httpReq('POST', `${baseUrl}${route.route}`, sqlBody);
      if (checkSqlErrorExposure(res.raw)) {
        fail(`security: SQL ${routeName}`, 'SQL error exposed in response — use parameterized queries', 'security');
        results.securityIssues.push({ route: routeName, type: 'sql_error_exposure' });
      }
    } catch (e) { /* non-critical */ }

    // 500 on empty body check
    try {
      const res = await httpReq('POST', `${baseUrl}${route.route}`, {});
      if (res.status >= 500) {
        fail(`resilience: empty body ${routeName}`, `Server error 500 on empty body — should return 400`, 'error_handling');
      }
    } catch (e) { /* non-critical */ }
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
  results.summary = `${results.passed} passed, ${results.failed} failed, ${results.warnings} warnings out of ${results.tests.length} tests`;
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
