const fs = require('fs');
const path = require('path');
const { parseSpecContract } = require('../../shared/specAcceptance');
const { readBuildContract, validateBuildContract } = require('../../shared/buildContract');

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

function matchesAll(content, patterns) {
  return patterns.every((pattern) => pattern.test(content));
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
            routes.push({ method, route });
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

function normalizeRoutePath(route = '') {
  return String(route || '').replace(/:[^/]+/g, '__param__');
}

function routeMatchesContract(sourceRoutes, endpoint) {
  const expected = normalizeRoutePath(endpoint.path || endpoint.route || '');
  const method = String(endpoint.method || '').toUpperCase();
  return sourceRoutes.some((route) => {
    const actual = normalizeRoutePath(route.route);
    return route.method === method && (
      actual === expected ||
      actual === expected.replace(/^\/api/, '') ||
      `/api${actual}` === expected
    );
  });
}

function summarizeContractDrift(findings = []) {
  const summary = {
    missingRoutes: [],
    missingEntities: [],
    missingUiStates: [],
    missingUiElements: [],
    otherIssues: []
  };

  for (const finding of findings) {
    if (!finding || finding.area !== 'contract') continue;
    const message = String(finding.message || '');

    let match = message.match(/Build contract route not implemented:\s*(.+)$/i);
    if (match) {
      summary.missingRoutes.push(match[1].trim());
      continue;
    }

    match = message.match(/Build contract entity not clearly represented in schema:\s*(.+)$/i);
    if (match) {
      summary.missingEntities.push(match[1].trim());
      continue;
    }

    match = message.match(/Build contract UI state missing:\s*(.+)$/i);
    if (match) {
      summary.missingUiStates.push(match[1].trim());
      continue;
    }

    match = message.match(/Build contract UI element missing.*:\s*(.+)$/i);
    if (match) {
      summary.missingUiElements.push(match[1].trim());
      continue;
    }

    summary.otherIssues.push(message);
  }

  for (const key of Object.keys(summary)) {
    summary[key] = Array.from(new Set(summary[key]));
  }

  return summary;
}

function buildContractStatusReport(buildContract, driftSummary, passed) {
  const requiredRoutes = Array.isArray(buildContract && buildContract.requiredApiRoutes)
    ? buildContract.requiredApiRoutes.map((route) => `${route.method} ${route.path}`)
    : [];
  const requiredEntities = Array.isArray(buildContract && buildContract.requiredEntities)
    ? buildContract.requiredEntities.map((entity) => entity.name || entity.displayName).filter(Boolean)
    : [];
  const requiredUiStates = Array.isArray(buildContract && buildContract.requiredUiStates)
    ? buildContract.requiredUiStates
    : [];
  const requiredModules = Array.isArray(buildContract && buildContract.requiredModules)
    ? buildContract.requiredModules
    : [];

  const lines = [
    '# Contract Status Report',
    '',
    `## Verdict`,
    passed ? 'PASS' : 'FAIL',
    '',
    '## Build Contract',
    `- Archetype: ${(buildContract && buildContract.archetype) || 'unknown'}`,
    `- Product: ${(buildContract && buildContract.productName) || 'unknown'}`,
    `- Required routes: ${requiredRoutes.length}`,
    `- Required entities: ${requiredEntities.length}`,
    `- Required UI states: ${requiredUiStates.length}`,
    `- Required modules: ${requiredModules.length}`,
    '',
    '## Required Routes',
    ...(requiredRoutes.length ? requiredRoutes.map((item) => `- ${item}`) : ['- none']),
    '',
    '## Required Entities',
    ...(requiredEntities.length ? requiredEntities.map((item) => `- ${item}`) : ['- none']),
    '',
    '## Required UI States',
    ...(requiredUiStates.length ? requiredUiStates.map((item) => `- ${item}`) : ['- none']),
    '',
    '## Required Modules',
    ...(requiredModules.length ? requiredModules.map((item) => `- ${item}`) : ['- none']),
    '',
    '## Drift Summary',
    ...(driftSummary.missingRoutes.length ? driftSummary.missingRoutes.map((item) => `- Missing route: ${item}`) : ['- Missing route: none']),
    ...(driftSummary.missingEntities.length ? driftSummary.missingEntities.map((item) => `- Missing entity: ${item}`) : ['- Missing entity: none']),
    ...(driftSummary.missingUiStates.length ? driftSummary.missingUiStates.map((item) => `- Missing UI state: ${item}`) : ['- Missing UI state: none']),
    ...(driftSummary.missingUiElements.length ? driftSummary.missingUiElements.map((item) => `- Missing UI element: ${item}`) : ['- Missing UI element: none']),
    ...(driftSummary.otherIssues.length ? driftSummary.otherIssues.map((item) => `- Other issue: ${item}`) : ['- Other issue: none']),
    ''
  ];

  return lines.join('\n');
}

function validateFactoryCompliance(buildDir, options = {}) {
  const findings = [];
  const specContract = parseSpecContract(options.specPath);
  const buildContract = options.buildContractPath
    ? readBuildContract(options.buildContractPath)
    : null;
  if (buildContract) {
    const contractValidation = validateBuildContract(buildContract);
    if (!contractValidation.valid) {
      findings.push({
        severity: 'critical',
        area: 'contract',
        message: `Build contract invalid: ${contractValidation.issues.join('; ')}`
      });
    }
  }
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
  const dbJs = readFileSafe(path.join(buildDir, 'src', 'models', 'db.js'));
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

  if (!matchesAll(waitlistJs, [
    /router\.post\(\s*['"`]\/['"`]/,
    /router\.get\(\s*['"`]\/count['"`]/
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

  if (buildContract) {
    for (const endpoint of (buildContract.requiredApiRoutes || [])) {
      if (!routeMatchesContract(sourceRoutes, endpoint)) {
        findings.push({
          severity: 'critical',
          area: 'contract',
          message: `Build contract route not implemented: ${endpoint.method} ${endpoint.path}`
        });
      }
    }

    for (const page of (buildContract.requiredPages || [])) {
      const requiredElements = Array.isArray(page.requiredElements) ? page.requiredElements : [];
      for (const element of requiredElements) {
        const probes = {
          hero: /hero/i,
          'main-form': /main-form/i,
          'loading-state': /loading/i,
          'error-state': /error/i,
          'result-state': /results|result/i,
          'stats-summary': /stats|summary/i
        };
        const pattern = probes[element];
        if (pattern && !pattern.test(`${publicHtml}\n${publicApp}`)) {
          findings.push({
            severity: 'critical',
            area: 'contract',
            message: `Build contract UI element missing for ${page.path}: ${element}`
          });
        }
      }
    }

    for (const entity of (buildContract.requiredEntities || [])) {
      const entityName = String(entity.name || '');
      if (entityName && !dbJs.toLowerCase().includes(entityName.toLowerCase())) {
        findings.push({
          severity: 'warning',
          area: 'contract',
          message: `Build contract entity not clearly represented in schema: ${entityName}`
        });
      }
    }

    const combinedUi = `${publicHtml}\n${publicApp}`.toLowerCase();
    for (const state of (buildContract.requiredUiStates || [])) {
      const uiStatePatterns = {
        default_ready: /form|submit|input|start|generate|create|upload/,
        loading: /loading|spinner|busy|processing/,
        empty: /empty|no .*yet|no saved|no results|nothing yet/,
        error: /error|retry|try again|alert/,
        success_result: /result|success|complete|summary|output/
      };
      const pattern = uiStatePatterns[state];
      if (pattern && !pattern.test(combinedUi)) {
        findings.push({
          severity: 'critical',
          area: 'contract',
          message: `Build contract UI state missing: ${state}`
        });
      }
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
  const contractDriftSummary = summarizeContractDrift(findings);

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

  const contractStatus = buildContract
    ? {
        summary: contractDriftSummary,
        report: buildContractStatusReport(buildContract, contractDriftSummary, critical.length === 0),
        json: {
          passed: critical.length === 0,
          archetype: buildContract.archetype || null,
          productName: buildContract.productName || null,
          requiredRoutes: Array.isArray(buildContract.requiredApiRoutes)
            ? buildContract.requiredApiRoutes.map((route) => `${route.method} ${route.path}`)
            : [],
          requiredEntities: Array.isArray(buildContract.requiredEntities)
            ? buildContract.requiredEntities.map((entity) => entity.name || entity.displayName).filter(Boolean)
            : [],
          requiredUiStates: Array.isArray(buildContract.requiredUiStates) ? buildContract.requiredUiStates : [],
          requiredModules: Array.isArray(buildContract.requiredModules) ? buildContract.requiredModules : [],
          drift: contractDriftSummary
        }
      }
    : null;

  return {
    passed: critical.length === 0,
    critical,
    warnings,
    findings,
    report,
    contractStatus
  };
}

module.exports = { validateFactoryCompliance };
