const fs = require('fs');
const path = require('path');

function readFileSafe(filePath) {
  try {
    return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
  } catch (e) {
    return '';
  }
}

function includesAll(content, patterns) {
  return patterns.every(pattern => content.includes(pattern));
}

function parseSpecContract(specPath) {
  const contract = { endpoints: [], uiKeywords: [] };
  const content = readFileSafe(specPath);
  if (!content) return contract;

  const routeRegex = /\b(GET|POST|PUT|DELETE|PATCH)\s+(\/[^\s,`|)}\]]+)/gi;
  let match;
  while ((match = routeRegex.exec(content)) !== null) {
    const method = match[1].toUpperCase();
    const route = match[2].replace(/`/g, '');
    if (!route.includes(':') && !route.includes('{')) {
      contract.endpoints.push({ method, route });
    }
  }

  const keywordSources = [
    ...Array.from(content.matchAll(/\*\*What:\*\*\s*(.+)/g)).map(m => m[1]),
    ...Array.from(content.matchAll(/- \*\*Purpose:\*\*\s*(.+)/g)).map(m => m[1]),
    ...Array.from(content.matchAll(/Click "([^"]+)"/g)).map(m => m[1]),
    ...Array.from(content.matchAll(/shows? "([^"]+)"/gi)).map(m => m[1])
  ];

  contract.uiKeywords = keywordSources
    .join(' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(word => word.length >= 5)
    .filter((word, index, arr) => arr.indexOf(word) === index)
    .slice(0, 20);

  return contract;
}

function parseSourceRoutes(buildDir) {
  const routes = [];
  const routeRegex = /(?:app|router)\.(get|post|put|delete|patch)\s*\(\s*['"`](\/[^'"`]+)['"`]/gi;

  const walk = (dir) => {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(js|ts)$/.test(entry.name)) {
          const src = readFileSafe(full);
          let match;
          while ((match = routeRegex.exec(src)) !== null) {
            const method = match[1].toUpperCase();
            const route = match[2];
            if (!route.includes(':') && !route.includes('{')) {
              routes.push({ method, route });
            }
          }
          routeRegex.lastIndex = 0;
        }
      }
    } catch (e) {
      return;
    }
  };

  walk(buildDir);
  return routes;
}

function routeExists(sourceRoutes, endpoint) {
  return sourceRoutes.some(route =>
    route.method === endpoint.method && (
      route.route === endpoint.route ||
      route.route === endpoint.route.replace(/^\/api/, '') ||
      `/api${route.route}` === endpoint.route
    )
  );
}

function validateFactoryCompliance(buildDir, options = {}) {
  const findings = [];
  const specContract = parseSpecContract(options.specPath);
  const requiredFiles = [
    'src/index.js',
    'src/auth-server.js',
    'src/routes/api.js',
    'src/routes/waitlist.js',
    'src/middleware/analytics.js',
    'public/index.html',
    'public/app.js',
    'public/style.css',
    'public/auth-client.js',
    '.env.example',
    'package.json'
  ];

  for (const rel of requiredFiles) {
    if (!fs.existsSync(path.join(buildDir, rel))) {
      findings.push({
        severity: 'critical',
        area: 'files',
        message: `Missing required factory file: ${rel}`
      });
    }
  }

  const serverJs = readFileSafe(path.join(buildDir, 'src', 'index.js'));
  const authServerJs = readFileSafe(path.join(buildDir, 'src', 'auth-server.js'));
  const apiJs = readFileSafe(path.join(buildDir, 'src', 'routes', 'api.js'));
  const waitlistJs = readFileSafe(path.join(buildDir, 'src', 'routes', 'waitlist.js'));
  const analyticsJs = readFileSafe(path.join(buildDir, 'src', 'middleware', 'analytics.js'));
  const publicHtml = readFileSafe(path.join(buildDir, 'public', 'index.html'));
  const publicApp = readFileSafe(path.join(buildDir, 'public', 'app.js'));
  const envExample = readFileSafe(path.join(buildDir, '.env.example'));
  const pkg = readFileSafe(path.join(buildDir, 'package.json'));
  const sourceRoutes = parseSourceRoutes(buildDir);

  if (!includesAll(serverJs, [
    'express.static',
    'analyticsMiddleware',
    'authRouter',
    "app.use('/api', apiRoutes)",
    "app.use('/api/waitlist', waitlistRoutes)",
    "app.use('/admin', adminRoutes)"
  ])) {
    findings.push({
      severity: 'critical',
      area: 'server',
      message: 'Server lost required factory mounts for static/app/api/waitlist/admin/analytics.'
    });
  }

  if (!includesAll(serverJs, [
    'authRouter',
    'app.use(authRouter)'
  ])) {
    findings.push({
      severity: 'critical',
      area: 'billing',
      message: 'Server is missing shared auth/billing router mounting.'
    });
  }

  if (!includesAll(authServerJs, [
    "/auth/register",
    "/auth/login",
    "/auth/me",
    '/billing/checkout',
    'PROXY_URL'
  ])) {
    findings.push({
      severity: 'critical',
      area: 'billing',
      message: 'Shared auth server is missing required register/login/me/billing checkout proxy routes.'
    });
  }

  if (!includesAll(apiJs, [
    "router.post('/analytics/track'",
    'track(req, event'
  ])) {
    findings.push({
      severity: 'critical',
      area: 'analytics',
      message: 'API routes are missing the analytics tracking endpoint or helper usage.'
    });
  }

  if (!includesAll(waitlistJs, [
    "router.post('/')",
    "router.get('/count')"
  ])) {
    findings.push({
      severity: 'critical',
      area: 'waitlist',
      message: 'Waitlist routes are missing signup/count endpoints.'
    });
  }

  if (!includesAll(analyticsJs, [
    'function analyticsMiddleware',
    'function track(req, event'
  ])) {
    findings.push({
      severity: 'critical',
      area: 'analytics',
      message: 'Analytics middleware contract is missing.'
    });
  }

  if (!includesAll(publicHtml, [
    'auth-client.js',
    'auth-styles.css',
    'waitlist-banner',
    'window.__MAMBA_SUPPORT',
    'support-widget.js'
  ])) {
    findings.push({
      severity: 'critical',
      area: 'frontend',
      message: 'Frontend is missing required auth, waitlist, or support widget wiring.'
    });
  }

  if (!includesAll(publicHtml, [
    'data-auth-action'
  ])) {
    findings.push({
      severity: 'critical',
      area: 'billing',
      message: 'Frontend is missing auth-aware entrypoint UI for signup/login/upgrade flow.'
    });
  }

  if (!includesAll(publicApp, [
    'function afTrack',
    "fetch('/api/analytics/track'",
    "fetch('/api/waitlist'",
    'waitlist_signup_frontend'
  ])) {
    findings.push({
      severity: 'critical',
      area: 'frontend',
      message: 'Frontend foundation logic for analytics/waitlist was removed.'
    });
  }

  if (!includesAll(publicApp, [
    'window._afAuth.authFetch'
  ])) {
    findings.push({
      severity: 'critical',
      area: 'billing',
      message: 'Frontend is not using the shared auth-aware fetch path for monetized product actions.'
    });
  }

  const authClientJs = readFileSafe(path.join(buildDir, 'public', 'auth-client.js'));
  if (!includesAll(authClientJs, [
    'class AdForgeAuth',
    '/v1/auth/register',
    '/v1/auth/login',
    '/v1/auth/me',
    'res.status === 402',
    '_showPaymentPrompt',
    'addPaymentUrl'
  ])) {
    findings.push({
      severity: 'critical',
      area: 'billing',
      message: 'Auth client is missing the payment-required flow or shared auth endpoints.'
    });
  }

  for (const endpoint of specContract.endpoints) {
    if (!routeExists(sourceRoutes, endpoint)) {
      findings.push({
        severity: 'critical',
        area: 'spec',
        message: `Spec endpoint not implemented in source: ${endpoint.method} ${endpoint.route}`
      });
    }
  }

  const combinedUi = `${publicHtml}\n${publicApp}`.toLowerCase();
  const matchedUiKeywords = specContract.uiKeywords.filter(keyword => combinedUi.includes(keyword));
  if (specContract.uiKeywords.length > 0 && matchedUiKeywords.length < Math.min(3, specContract.uiKeywords.length)) {
    findings.push({
      severity: 'critical',
      area: 'ux',
      message: `Generated UI does not reflect enough of the product-specific spec language. Matched ${matchedUiKeywords.length}/${specContract.uiKeywords.length} product cues.`
    });
  }

  if (!includesAll(envExample, [
    'PORT=',
    'OPENAI_BASE_URL=',
    'ADFORGE_PROXY_URL=',
    'ADMIN_SECRET=',
    'WAITLIST_MODE=',
    'MAMBA_DASHBOARD_URL='
  ])) {
    findings.push({
      severity: 'critical',
      area: 'env',
      message: '.env.example is missing required factory environment variables.'
    });
  }

  try {
    const pkgJson = JSON.parse(pkg || '{}');
    const deps = pkgJson.dependencies || {};
    const requiredDeps = ['better-sqlite3', 'cors', 'dotenv', 'express', 'openai', 'uuid'];
    for (const dep of requiredDeps) {
      if (!deps[dep]) {
        findings.push({
          severity: 'critical',
          area: 'deps',
          message: `Missing required factory dependency: ${dep}`
        });
      }
    }

    if (!pkgJson.scripts || !pkgJson.scripts.start) {
      findings.push({
        severity: 'critical',
        area: 'billing',
        message: 'package.json is missing a start script required for deployable monetized products.'
      });
    }
  } catch (e) {
    findings.push({
      severity: 'critical',
      area: 'deps',
      message: `package.json is not valid JSON: ${e.message}`
    });
  }

  const critical = findings.filter(finding => finding.severity === 'critical');
  const warnings = findings.filter(finding => finding.severity !== 'critical');

  const report = [
    '# Factory Compliance Report',
    '',
    critical.length === 0 ? '## Verdict\nPASS' : '## Verdict\nFAIL',
    '',
    '## Findings',
    ...(findings.length === 0
      ? ['- All required product-factory capabilities are present.']
      : findings.map(finding => `- [${finding.severity.toUpperCase()}] ${finding.area}: ${finding.message}`))
  ].join('\n');

  return {
    passed: critical.length === 0,
    critical,
    warnings,
    findings,
    report
  };
}

module.exports = { validateFactoryCompliance };
