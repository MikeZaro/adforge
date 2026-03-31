const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { validateFactoryCompliance } = require('../services/pipeline/factoryCompliance');

function write(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function runFactoryComplianceBuildContractTest() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adforge-factory-compliance-'));
  const buildDir = path.join(tempDir, 'build');
  const specPath = path.join(tempDir, '2026-03-30-spec.md');
  const buildContractPath = path.join(tempDir, '2026-03-30-build-contract.json');

  write(specPath, `# MVP Spec: QueuePilot

## Core Features (MVP)

### Feature 1: Intake Queue
- **What:** Intake queue for operational work

### Feature 2: Review Summary
- **What:** Review summary for routed items

## API Design

### \`POST /api/intake\`
- **Purpose:** Create item

### \`GET /api/items\`
- **Purpose:** List items
`);

  write(buildContractPath, JSON.stringify({
    archetype: 'internal_workflow_app',
    requiredPages: [
      { path: '/', requiredElements: ['hero', 'main-form', 'loading-state', 'error-state', 'result-state'] },
      { path: '/admin', requiredElements: ['stats-summary'] }
    ],
    requiredApiRoutes: [
      { method: 'POST', path: '/api/intake' },
      { method: 'GET', path: '/api/items' },
      { method: 'GET', path: '/api/items/:id' },
      { method: 'POST', path: '/api/items/:id/review' }
    ],
    requiredEntities: [
      { name: 'workflow_item' },
      { name: 'workflow_event' }
    ],
    requiredModules: ['auth', 'billing', 'waitlist', 'analytics', 'admin_stats'],
    requiredUiStates: ['default_ready', 'loading', 'empty', 'error', 'success_result'],
    deliveryRules: { mustServeInteractiveRootPage: true }
  }, null, 2));

  write(path.join(buildDir, 'src', 'index.js'), `
    const express = require('express');
    const app = express();
    app.use(express.static('public'));
    app.use(analyticsMiddleware);
    app.use(authRouter);
    app.use('/api', apiRoutes);
    app.use('/api/waitlist', waitlistRoutes);
    app.use('/admin', adminRoutes);
  `);
  write(path.join(buildDir, 'src', 'auth-server.js'), `
    router.post('/auth/register');
    router.post('/auth/login');
    router.get('/auth/me');
    router.post('/billing/checkout');
    const PROXY_URL = 'x';
  `);
  write(path.join(buildDir, 'src', 'routes', 'api.js'), `
    router.post('/analytics/track', (req, res) => { track(req, event); });
    router.post('/intake', () => {});
    router.get('/items', () => {});
    router.get('/items/:id', () => {});
    router.post('/items/:id/review', () => {});
  `);
  write(path.join(buildDir, 'src', 'routes', 'waitlist.js'), `
    router.post('/', express.json(), (req, res) => {});
    router.get('/count', (req, res) => {});
  `);
  write(path.join(buildDir, 'src', 'middleware', 'analytics.js'), `
    function analyticsMiddleware(req,res,next){ next(); }
    function track(req, event) {}
  `);
  write(path.join(buildDir, 'src', 'models', 'db.js'), `
    CREATE TABLE workflow_item (id TEXT);
    CREATE TABLE workflow_event (id TEXT);
  `);
  write(path.join(buildDir, 'public', 'index.html'), `
    <html><body>
    <section class="hero"></section>
    <h1>QueuePilot Intake Queue</h1>
    <form id="main-form"></form>
    <div id="loading"></div>
    <div id="results"></div>
    <div id="error"></div>
    <div class="stats-summary">Review Summary</div>
    <script src="auth-client.js"></script>
    <link rel="stylesheet" href="auth-styles.css">
    <div id="waitlist-banner"></div>
    <script>window.__MAMBA_SUPPORT = {}</script>
    <script src="support-widget.js"></script>
    <button data-auth-action>Auth</button>
    </body></html>
  `);
  write(path.join(buildDir, 'public', 'app.js'), `
    function afTrack() {}
    fetch('/api/analytics/track');
    fetch('/api/waitlist');
    const msg = 'waitlist_signup_frontend loading no results yet try again summary output';
    window._afAuth = { authFetch() {} };
    window._afAuth.authFetch('/api/intake');
  `);
  write(path.join(buildDir, 'public', 'style.css'), 'body{}');
  write(path.join(buildDir, 'public', 'auth-client.js'), `
    class AdForgeAuth {}
    fetch('/v1/auth/register');
    fetch('/v1/auth/login');
    fetch('/v1/auth/me');
    if (res.status === 402) {}
    function _showPaymentPrompt() {}
    const addPaymentUrl = '/billing';
  `);
  write(path.join(buildDir, '.env.example'), `
    PORT=3000
    OPENAI_BASE_URL=x
    ADFORGE_PROXY_URL=x
    ADMIN_SECRET=x
    WAITLIST_MODE=1
    MAMBA_DASHBOARD_URL=x
  `);
  write(path.join(buildDir, 'package.json'), JSON.stringify({
    scripts: { start: 'node src/index.js' },
    dependencies: {
      'better-sqlite3': '1',
      cors: '1',
      dotenv: '1',
      express: '1',
      openai: '1',
      uuid: '1'
    }
  }));

  const result = validateFactoryCompliance(buildDir, { specPath, buildContractPath });
  assert.equal(result.passed, true, result.report);
  assert.ok(result.contractStatus);
  assert.equal(result.contractStatus.json.archetype, 'internal_workflow_app');
  assert.ok(Array.isArray(result.contractStatus.json.requiredRoutes));
  assert.match(result.contractStatus.report, /Contract Status Report/);

  fs.rmSync(tempDir, { recursive: true, force: true });
}

module.exports = {
  runFactoryComplianceBuildContractTest
};
