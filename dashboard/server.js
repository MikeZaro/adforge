// ============================================================================
// MAMBA DASHBOARD — Bootstrap Server
// ============================================================================
// This file only wires things together. All logic lives in services/ and routes/.

const express = require('express');
const path = require('path');
const { PORT, BASE_DIR } = require('../shared/config');
const { validateDashboardSecurityConfig, reportSecurityConfig } = require('../shared/securityConfig');

// --- Services ---
const { initEmail } = require('../services/integrations/emailService');
const { initSheets } = require('../services/integrations/sheetsService');
const { initStripe } = require('../services/integrations/stripeService');
const { loadAgentState, activeAgents, executeOpenClaw, updateAgentStatus, getAllAgentRuns } = require('../services/agents/agentState');
const { spawnAgent } = require('../services/agents/agentService');
const { checkPipeline, runSelfImprovement } = require('../services/pipeline/pipelineService');
const { recordError } = require('../services/selfmod/errorTracker');
const { checkPostRestart } = require('../services/selfmod/selfPatcher');
const { logRuntimeDiagnostics } = require('../services/integrations/runtimeDiagnostics');

// --- Error tracking: wrap console.error to feed the anomaly detector ---
const _origError = console.error;
console.error = (...args) => {
  _origError(...args);
  try { recordError('console', args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')); } catch (e) { /* never let tracking break things */ }
};

// --- Express app ---
const app = express();
app.use((req, res, next) => {
  if (req.path === '/api/stripe/webhook') return next();
  return express.json()(req, res, next);
});
app.use(express.urlencoded({ extended: true }));

// --- Static files ---
app.get('/favicon.ico', (req, res) => res.status(204).end());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/builds', express.static(path.join(BASE_DIR, 'builds')));
app.use('/products', express.static(path.join(BASE_DIR, 'products')));
app.use('/legal', express.static(path.join(BASE_DIR, 'legal')));

// --- Routes ---
const statusRoutes = require('./routes/status');
const pipelineRoutes = require('./routes/pipeline');
const agentsRoutes = require('./routes/agents');
const productsRoutes = require('./routes/products');
const contentRoutes = require('./routes/content');
const skillsRoutes = require('./routes/skills');
const waitlistRoutes = require('./routes/waitlist');
const stripeRoutes = require('./routes/stripe');
const selfmodRoutes = require('./routes/selfmod');
const feedbackRoutes = require('./routes/feedback');
const distributionRoutes = require('./routes/distribution');
const companyRoutes = require('./routes/company');
const supportRoutes = require('./routes/support');
const abtestRoutes = require('./routes/abtest');
const socialRoutes = require('./routes/social');

// Init routes that need service dependencies
const services = {
  activeAgents, executeOpenClaw, updateAgentStatus, spawnAgent, getAllAgentRuns,
  sendConfirmationEmail: require('../services/integrations/emailService').sendConfirmationEmail,
  appendToSheet: require('../services/integrations/sheetsService').appendToSheet,
  runSelfImprovement, checkPipeline,
};

if (agentsRoutes.init) agentsRoutes.init(services);
if (skillsRoutes.init) skillsRoutes.init({ ...services, app });
if (waitlistRoutes.init) waitlistRoutes.init(services);
if (stripeRoutes.init) stripeRoutes.init(services);
if (supportRoutes.init) supportRoutes.init(services);

// Mount all routes
app.use(statusRoutes);
app.use(pipelineRoutes);
app.use(agentsRoutes);
app.use(productsRoutes);
app.use(contentRoutes);
app.use(skillsRoutes);
app.use(waitlistRoutes);
app.use(stripeRoutes);
app.use(selfmodRoutes);
app.use(feedbackRoutes);
app.use(distributionRoutes);
app.use(companyRoutes);
app.use(supportRoutes);
app.use(abtestRoutes);
app.use(socialRoutes);

// Blog route — serves SEO-optimized blog posts per product
app.get('/blog/:slug', (req, res) => {
  try {
    const { serveBlogPost } = require('../services/pipeline/blogGenerator');
    const html = serveBlogPost(req.params.slug);
    if (!html) return res.status(404).send('Blog post not found');
    res.type('html').send(html);
  } catch (e) { res.status(500).send('Error loading blog post'); }
});

// Serve widget/telemetry scripts for cross-origin loading by deployed products
app.use('/static', (req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  next();
}, express.static(path.join(BASE_DIR, 'templates')));

// --- Startup ---
async function start() {
  const automationEnabled = process.env.MAMBA_AUTOMATION === '1';

  reportSecurityConfig('dashboard', validateDashboardSecurityConfig(), console);

  // Initialize integrations (graceful fallback)
  initEmail();
  initSheets();
  initStripe();

  // Load persisted agent state
  loadAgentState();

  // Check if recovering from a self-patch restart
  try { checkPostRestart(); } catch (e) { /* non-critical */ }

  if (automationEnabled) {
    // Run initial pipeline check
    try {
      await checkPipeline();
    } catch (err) {
      console.error('[startup] Initial pipeline check failed:', err.message);
    }

    // Start background scheduler
    const { startScheduler } = require('../scheduler/index');
    startScheduler(services);
  }

  // Listen
  app.listen(PORT, () => {
    console.log(`\n=== MAMBA DASHBOARD ===`);
    console.log(`  http://localhost:${PORT}`);
    console.log(`  Pipeline: ${automationEnabled ? 'enabled (embedded mode)' : 'disabled (UI-only mode)'}`);
    console.log(`  Research → Spec → Build+Research → Debug (fully autonomous)`);
    logRuntimeDiagnostics(console);
    console.log(`API endpoints:`);
    console.log(`  GET  /api/status - System status`);
    console.log(`  GET  /api/pipeline - Pipeline progress`);
    console.log(`  GET  /api/research - Market research reports`);
    console.log(`  GET  /api/agents - Agent statuses`);
    console.log(`  POST /api/spawn/:type - Spawn agent (debugger, coder, researcher, writer)`);
    console.log();
  });
}

// --- Graceful shutdown (saves state before exit, critical for PM2) ---
const fs = require('fs');
async function gracefulShutdown(signal) {
  console.log(`[mamba] ${signal} received, saving state...`);
  try {
    const { savePipelineState, loadPipelineState } = require('../services/pipeline/pipelineState');
    const { saveAgentState } = require('../services/agents/agentState');
    savePipelineState(loadPipelineState());
    saveAgentState();
    fs.writeFileSync(
      path.join(__dirname, 'last-shutdown.json'),
      JSON.stringify({ signal, time: new Date().toISOString(), clean: true })
    );
  } catch (e) { console.error('[mamba] State save failed:', e.message); }
  console.log('[mamba] State saved. Exiting.');
  process.exit(0);
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

start().catch(err => {
  console.error('Failed to start:', err);
  process.exit(1);
});
