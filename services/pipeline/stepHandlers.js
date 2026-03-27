const fs = require('fs');
const path = require('path');
const { exec, execSync } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

const { BASE_DIR, TASKS_DIR } = require('../../shared/config');
const { walkDir } = require('../../shared/fsUtils');
const { parseTopPainPoint } = require('../../shared/parseUtils');
const { spawnAgent } = require('../agents/agentService');
const { updateAgentStatus } = require('../agents/agentState');
const { getPipelineDayState, savePipelineState } = require('./pipelineState');
const { getEmailConfig } = require('../integrations/emailService');

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
}

function safeWriteJson(filePath, data) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function snapshotBuildFiles(buildDir) {
  const snapshot = {};
  const walk = (dir, prefix = '') => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (['node_modules', '.git', 'package-lock.json', 'TEST-RESULTS.json'].includes(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, rel);
      else if (/\.(js|ts|jsx|tsx|json|html|css|env|md|txt|ya?ml)$/.test(entry.name)) {
        snapshot[rel] = fs.readFileSync(full, 'utf8');
      }
    }
  };
  walk(buildDir);
  return snapshot;
}

function restoreBuildSnapshot(buildDir, snapshot) {
  if (!snapshot) return;
  const expected = new Set(Object.keys(snapshot));

  const walk = (dir, prefix = '') => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (['node_modules', '.git', 'package-lock.json', 'TEST-RESULTS.json'].includes(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, rel);
        try {
          if (fs.readdirSync(full).length === 0) fs.rmdirSync(full);
        } catch (e) {}
      } else if (!expected.has(rel) && /\.(js|ts|jsx|tsx|json|html|css|env|md|txt|ya?ml)$/.test(entry.name)) {
        fs.unlinkSync(full);
      }
    }
  };

  walk(buildDir);

  for (const [rel, content] of Object.entries(snapshot)) {
    const full = path.join(buildDir, rel);
    ensureDir(path.dirname(full));
    fs.writeFileSync(full, content, 'utf8');
  }
}

function saveIterationSnapshot(buildDir, iter) {
  safeWriteJson(path.join(buildDir, '.mamba-iteration-snapshot.json'), {
    iteration: iter.iteration,
    capturedAt: new Date().toISOString(),
    files: snapshotBuildFiles(buildDir)
  });
}

function restoreIterationSnapshot(buildDir) {
  const file = path.join(buildDir, '.mamba-iteration-snapshot.json');
  if (!fs.existsSync(file)) return false;
  try {
    const snapshot = JSON.parse(fs.readFileSync(file, 'utf8'));
    restoreBuildSnapshot(buildDir, snapshot.files || {});
    return true;
  } catch (e) {
    return false;
  }
}

function getDeployReportPaths(buildDir) {
  return {
    report: path.join(buildDir, 'DEPLOY-REPORT.md'),
    meta: path.join(buildDir, 'DEPLOY-META.json')
  };
}

function writeDeployArtifacts(buildDir, productName, payload) {
  const { report, meta } = getDeployReportPaths(buildDir);
  const notes = (payload.notes || []).map((note) => `- ${note}`).join('\n');
  fs.writeFileSync(report, `# Deploy Report: ${productName}

## Platform
Render (Web Service)

## Live URL
${payload.liveUrl}

## GitHub Repo
${payload.githubRepo}

## Status
${payload.statusText}

## Notes
${notes}
`, 'utf8');
  safeWriteJson(meta, payload);
}

async function runCommand(cmd, options = {}) {
  try {
    const result = await execPromise(cmd, options);
    return { ok: true, stdout: result.stdout || '', stderr: result.stderr || '' };
  } catch (e) {
    return { ok: false, stdout: e.stdout || '', stderr: e.stderr || '', error: e };
  }
}
const { getChannelIntelligence } = require('./channelScoring');
const { getMessageIntelligence } = require('./messageBank');

// ============================================================================
// PIPELINE STEP 1: MARKET RESEARCH
// ============================================================================

async function checkAndSpawnResearch(today, state) {
  const reportPath = path.join(BASE_DIR, 'research', `${today}-pain-points.md`);
  const dayState = getPipelineDayState(state, today);

  // Check completion by file existence + content validation
  if (fs.existsSync(reportPath)) {
    const content = fs.readFileSync(reportPath, 'utf8');
    if (content.includes('## Pain Point #1')) {
      dayState.research.status = 'complete';
      dayState.research.file = `research/${today}-pain-points.md`;
      return 'complete';
    }
  }

  if (dayState.research.status === 'running') return 'running';
  if (dayState.research.status === 'failed') return 'failed';

  // Ensure dir exists
  const researchDir = path.join(BASE_DIR, 'research');
  if (!fs.existsSync(researchDir)) fs.mkdirSync(researchDir, { recursive: true });

  const taskPrompt = `You are the Market Researcher agent. Your mission: find 5 real pain points today that can become autonomous AI-powered products.

CRITICAL: Read these files first:
1. agents/market-researcher/AGENT.md — Your full protocol and output format
2. .learnings/LEARNINGS.md — Past research insights to build on
3. .learnings/ERRORS.md — Dead-end sources to avoid

Then check for previous research files:
- ls research/ — See what's already been researched. DO NOT duplicate past pain points.

Your output MUST be written to: research/${today}-pain-points.md

Follow the AGENT.md protocol exactly:
1. Search Reddit, Twitter/X, Indie Hackers, Product Hunt, Google Trends
2. Filter: real problem, painful enough to pay, AI-solvable, fully automatable
3. Deep dive top 5: market size, current solutions, AI feasibility, revenue model
4. Score and rank each 1-10
5. Write structured report to research/${today}-pain-points.md
6. Log useful research methods to .learnings/LEARNINGS.md

IMPORTANT:
- No human input. You operate fully autonomously.
- Be specific. "Invoice follow-up automation for freelancers" not "business automation."
- Every pain point needs real evidence from real sources.
- Diversity across industries. Don't cluster.

Go.`;

  const runId = await spawnAgent(`market-research-${today}`, 'claude-sonnet-4-6', 1200, taskPrompt, 'researcher');
  if (runId) {
    dayState.research.status = 'running';
    dayState.research.startTime = new Date().toISOString();
    dayState.research.runId = runId;
    console.log(`[pipeline] Research spawned for ${today}`);
  }
  return 'spawned';
}

// ============================================================================
// PIPELINE STEP 2: WRITE MVP SPEC
// ============================================================================

async function checkAndSpawnSpec(today, state) {
  const specPath = path.join(BASE_DIR, 'mvp', `${today}-spec.md`);
  const dayState = getPipelineDayState(state, today);

  // Check completion
  if (fs.existsSync(specPath)) {
    const content = fs.readFileSync(specPath, 'utf8');
    if (content.includes('## Core Features')) {
      dayState.spec.status = 'complete';
      dayState.spec.file = `mvp/${today}-spec.md`;
      return 'complete';
    }
  }

  if (dayState.spec.status === 'running') return 'running';
  if (dayState.spec.status === 'failed') return 'failed';

  // Parse top pain point from research
  const researchPath = path.join(BASE_DIR, 'research', `${today}-pain-points.md`);
  const topPP = parseTopPainPoint(researchPath);
  if (!topPP) {
    console.warn(`[pipeline] No valid pain point found in research for ${today}`);
    return 'skip';
  }

  dayState.spec.productName = topPP.productName;
  dayState.spec.slug = topPP.slug;

  // Ensure mvp/ dir exists
  const mvpDir = path.join(BASE_DIR, 'mvp');
  if (!fs.existsSync(mvpDir)) fs.mkdirSync(mvpDir, { recursive: true });

  const taskPrompt = `You are the Writer agent — MVP Spec Architect. Your mission: create a detailed, buildable MVP specification.

MANDATORY PRODUCT FORMAT — READ THIS FIRST:
The product MUST be a WEB APPLICATION served over HTTP. This is non-negotiable:
- GET / must serve public/index.html — a full interactive UI (forms, buttons, inputs)
- The user opens a URL in their browser and immediately uses the product. Zero setup.
- Frontend is vanilla HTML/CSS/JS in a public/ folder — NO build step, NO frameworks
- The server entry point MUST include: app.use(express.static('public'))
- NEVER spec a Chrome extension, browser extension, CLI tool, desktop app, or mobile app
- NEVER require the user to install anything — they just visit a URL
- If the pain point mentions "LinkedIn", "browser scraping", or similar: the web app should let users PASTE text or ENTER data into a form — NOT scrape via extension
- The public/index.html must be the ACTUAL PRODUCT — not a dashboard or stats page. It must let users DO the core action (input data → get results)

CRITICAL: Read these files first:
1. agents/writer/AGENT.md — Your full protocol and output format
2. research/${today}-pain-points.md — Today's research (focus on Pain Point #1: ${topPP.productName})
3. .learnings/LEARNINGS.md — Past insights

The top pain point is: ${topPP.productName} (Score: ${topPP.score}/10)

Here is the full pain point data:
${topPP.fullBlock}

Your output MUST be written to: mvp/${today}-spec.md

Requirements:
- Product name, problem statement, target users, one-liner
- 3-5 core MVP features (buildable in a single coding session)
- Tech stack: Node.js/Express + SQLite + vanilla HTML/CSS/JS frontend in public/
- File structure MUST include public/index.html, public/style.css, public/app.js
- API design with all endpoints, request/response bodies
- Data model with all entities and fields
- Success criteria checklist (testable by automated tests)
- The success criteria MUST include: "GET / returns interactive HTML page with forms"

Be specific and opinionated. The Coder agent will read this spec and build it literally.
No human input. Fully autonomous.

Go.`;

  const runId = await spawnAgent(`writer-${today}`, 'claude-sonnet-4-6', 900, taskPrompt, 'writer', 'low');
  if (runId) {
    dayState.spec.status = 'running';
    dayState.spec.startTime = new Date().toISOString();
    dayState.spec.runId = runId;
    console.log(`[pipeline] Writer spawned for ${today}: ${topPP.productName}`);
  }
  return 'spawned';
}

// ============================================================================
// PIPELINE STEP 3: BUILD + TECH RESEARCH (PARALLEL)
// ============================================================================

async function checkAndSpawnBuildAndResearch(today, state) {
  const dayState = getPipelineDayState(state, today);
  const slug = dayState.spec.slug;
  if (!slug) return 'skip';

  const buildDir = path.join(BASE_DIR, 'builds', `${today}-${slug}`);
  const specPath = path.join(BASE_DIR, 'mvp', `${today}-spec.md`);
  const techResearchPath = path.join(BASE_DIR, 'mvp', `${today}-tech-research.md`);

  // Check build completion: dir exists with code files
  if (fs.existsSync(buildDir)) {
    const files = fs.readdirSync(buildDir, { recursive: true }).map(String);
    const hasCode = files.some(f => /\.(js|ts|py|jsx|tsx)$/.test(f));
    const hasDeps = files.some(f => f === 'package.json' || f === 'requirements.txt');
    if (hasCode && hasDeps) {
      dayState.build.status = 'complete';
      dayState.build.dir = `builds/${today}-${slug}`;
      return 'complete';
    }
  }

  if (dayState.build.status === 'running') return 'running';
  if (dayState.build.status === 'failed') return 'failed';

  // Ensure builds/ dir exists
  if (!fs.existsSync(path.join(BASE_DIR, 'builds'))) {
    fs.mkdirSync(path.join(BASE_DIR, 'builds'), { recursive: true });
  }

  const productName = dayState.spec.productName || slug;

  // SPAWN TECH RESEARCHER (parallel with coder)
  if (!dayState.techResearch) dayState.techResearch = { status: 'pending' };
  if (dayState.techResearch.status === 'pending') {
    const researchTask = `You are the Researcher agent doing tech stack research for an MVP build.

CRITICAL: Read these files first:
1. agents/researcher/AGENT.md — Your protocol
2. mvp/${today}-spec.md — The MVP specification for ${productName}

Your mission: Research the specific APIs, libraries, and implementation patterns needed to build this MVP.

For each external API or library in the spec:
1. Find the official documentation URL
2. Find a working code example (Node.js preferred)
3. Note any gotchas, rate limits, or auth requirements
4. Find the npm package name and latest version

Write your findings to: mvp/${today}-tech-research.md

Format:
# Tech Research: ${productName}

## Library/API 1: <name>
- **Docs:** <URL>
- **Install:** \`npm install <package>\`
- **Example:** <working code snippet>
- **Gotchas:** <any issues to watch for>

[Repeat for each library/API]

## Recommended Patterns
- <Architecture patterns that fit this product>

Be fast and focused. The Coder agent needs this info NOW.
No human input. Fully autonomous.

Go.`;

    const resRunId = await spawnAgent(`tech-research-${today}`, 'claude-sonnet-4-6', 600, researchTask, null, 'low');
    if (resRunId) {
      dayState.techResearch.status = 'running';
      dayState.techResearch.startTime = new Date().toISOString();
      dayState.techResearch.runId = resRunId;
      console.log(`[pipeline] Tech researcher spawned for ${today}`);
    }
  }

  // Check tech research completion
  if (fs.existsSync(techResearchPath)) {
    dayState.techResearch.status = 'complete';
  }

  // COPY SCAFFOLD TEMPLATE into build directory
  const scaffoldDir = path.join(BASE_DIR, 'templates', 'mvp-scaffold');
  if (fs.existsSync(scaffoldDir) && !fs.existsSync(buildDir)) {
    console.log(`[pipeline] Copying scaffold template to ${buildDir}`);
    const copyRecursive = (src, dest) => {
      if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
      const entries = fs.readdirSync(src, { withFileTypes: true });
      for (const entry of entries) {
        const srcPath = path.join(src, entry.name);
        const destPath = path.join(dest, entry.name);
        if (entry.isDirectory()) copyRecursive(srcPath, destPath);
        else fs.copyFileSync(srcPath, destPath);
      }
    };
    copyRecursive(scaffoldDir, buildDir);
  }

  // SPAWN CODER (parallel with researcher)
  const techResearchNote = fs.existsSync(techResearchPath)
    ? `5. mvp/${today}-tech-research.md — Tech research with API docs and examples (READ THIS)`
    : `Note: Tech research may still be in progress at mvp/${today}-tech-research.md — check if it exists and use it. If not, use web_search for API docs.`;

  const coderTask = `You are the Coder agent. Your mission: build a complete, working MVP from the spec.

CRITICAL: Read these files first:
1. agents/coder/AGENT.md — Your protocol and scaffold usage guide
2. mvp/${today}-spec.md — The MVP specification (follow this EXACTLY)
3. .learnings/ERRORS.md — Known issues to avoid (especially SQLite init and import ordering)
${techResearchNote}

SCAFFOLD: A starter template has been copied to builds/${today}-${slug}/
It includes: src/index.js (Express server with analytics + admin + waitlist wired up), src/models/db.js (SQLite with foundation tables + correct init),
src/routes/api.js (router with analytics track endpoint), src/routes/admin.js (admin panel API), src/routes/waitlist.js (waitlist API),
src/middleware/analytics.js (auto-tracking), public/ (HTML/CSS/JS with auth + waitlist + analytics), public/admin.html (admin dashboard),
package.json (base deps), .env.example, .gitignore, and auth files.

BUILT-IN SAAS FEATURES (already working — do NOT rebuild):
- Admin panel at /admin.html (protected by ADMIN_SECRET env var) — user management, analytics, waitlist, conversion funnel
- Analytics auto-tracks every /api/* request. Use track(req, 'event', {props}) from src/middleware/analytics.js for custom events
- Waitlist at /api/waitlist — shows banner on homepage for non-logged-in users. WAITLIST_MODE=true for pre-launch
- Auth client shows usage badge (free calls remaining / Pro) and upgrade nudge automatically
- Foundation tables: users_local, waitlist, analytics_events, admin_log — available for product-specific queries

YOUR JOB: Customize the scaffold — do NOT recreate files from scratch. Specifically:
1. Edit src/models/db.js — Add product-specific tables BELOW the "PRODUCT-SPECIFIC TABLES" comment. Keep foundation tables + lazy-init pattern intact.
2. Edit src/routes/api.js — Replace example routes with the spec's API endpoints. Keep the /analytics/track route and db module import pattern (not destructured).
3. Edit public/index.html — Replace placeholder content with the product's real UI, forms, and copy. Keep auth script/style links AND the waitlist banner section.
4. Edit public/app.js — Replace the PRODUCT-SPECIFIC LOGIC section with actual API calls. Keep the foundation section at the top (analytics + waitlist).
5. Edit public/style.css — Add product-specific styles on top of the base dark theme.
6. Edit package.json — Add any additional dependencies the spec requires (use exact versions). Keep existing base deps.
7. Add any additional service files (src/services/*.js) the spec requires.
8. Create .env from .env.example, adding any product-specific env vars. Keep ADMIN_SECRET and WAITLIST_MODE.

KNOWN BUG PREVENTION (these have caused failures before — DO NOT repeat):
- SQLite: NEVER create prepared statements at module scope. They MUST be inside initializeSchema() AFTER tables exist.
- Imports: NEVER destructure db exports at import time (const { statements } = require(...)). Use: const db = require('./models/db') and access db.statements inside functions.
- Frontend: public/index.html MUST exist with <form>, <input>, and <button> elements. GET / must serve HTML, not JSON.
- Proxy: Initialize OpenAI with: new OpenAI({ baseURL: process.env.OPENAI_BASE_URL || 'http://localhost:4000', apiKey: 'proxy' })
- Mock mode: If proxy unreachable, return realistic sample data so the product works offline for testing.
- Port: Always use process.env.PORT || 3000 (never hardcode).

SELF-CHECK before finishing:
[ ] public/index.html has forms, inputs, buttons for the core action
[ ] package.json lists ALL require()'d packages with exact versions
[ ] express.static serves public/ directory
[ ] SQLite uses initializeSchema() with lazy statements (no module-level prepare)
[ ] OpenAI uses proxy baseURL, never asks users for API keys
[ ] Auth files are linked in HTML (<script src="auth-client.js"> and <link href="auth-styles.css">)
[ ] npm install && npm start will work (no missing deps, no syntax errors)

No human input. Fully autonomous. Build it all.

Go.`;

  const coderRunId = await spawnAgent(`coder-${today}`, 'claude-sonnet-4-6', 2400, coderTask, 'coder');
  if (coderRunId) {
    dayState.build.status = 'running';
    dayState.build.startTime = new Date().toISOString();
    dayState.build.runId = coderRunId;
    dayState.build.dir = `builds/${today}-${slug}`;
    console.log(`[pipeline] Coder spawned for ${today}: ${productName}`);
  }
  return 'spawned';
}

// ============================================================================
// PIPELINE STEP 4: TEST -> FIX -> ITERATE
// ============================================================================

async function checkAndSpawnDebug(today, state) {
  const dayState = getPipelineDayState(state, today);
  const slug = dayState.spec.slug;
  if (!slug) return 'skip';

  const buildDir = path.join(BASE_DIR, 'builds', `${today}-${slug}`);
  const debugReport = path.join(buildDir, 'DEBUG-REPORT.md');
  const testResults = path.join(buildDir, 'TEST-RESULTS.json');

  // Check completion — need both passing tests AND debug report
  if (fs.existsSync(testResults) && fs.existsSync(debugReport)) {
    try {
      const tr = JSON.parse(fs.readFileSync(testResults, 'utf8'));
      const dr = fs.readFileSync(debugReport, 'utf8');
      if (tr.verdict === 'PASS' && dr.includes('## Overall Verdict')) {
        dayState.debug.status = 'complete';
        dayState.debug.file = `builds/${today}-${slug}/DEBUG-REPORT.md`;
        dayState.debug.testResults = tr.summary;
        return 'complete';
      }
    } catch (e) { /* continue */ }
  }

  if (dayState.debug.status === 'running') return 'running';
  if (dayState.debug.status === 'failed') return 'failed';

  const productName = dayState.spec.productName || slug;
  const iteration = dayState.debug.iteration || 0;
  const maxIterations = 20;

  dayState.debug.status = 'running';
  dayState.debug.iteration = iteration + 1;
  dayState.debug.startTime = new Date().toISOString();
  savePipelineState(state);

  console.log(`[pipeline] Debug iteration ${iteration + 1}/${maxIterations} for ${today}: ${productName}`);

  // --- PHASE A: Run automated tests ---
  console.log(`[pipeline] Running tests for ${productName}...`);
  updateAgentStatus('debugger', {
    runId: `tester-${today}`, status: 'running',
    startTime: new Date().toISOString(), label: `tester-${today}`,
    task: `Testing: ${productName} (iteration ${iteration + 1})`, context: null
  });

  try {
    const { stdout, stderr } = await execPromise(
      `node "${path.join(BASE_DIR, 'scripts', 'test-product.js')}" "${buildDir}" "${path.join(BASE_DIR, 'mvp', `${today}-spec.md`)}"`,
      { cwd: BASE_DIR, timeout: 180000 }
    );
    console.log(`[pipeline] Tests passed for ${today}!`);
    console.log(stdout.split('\n').slice(-5).join('\n'));

    // Tests passed — write a summary debug report
    const tr = JSON.parse(fs.readFileSync(testResults, 'utf8'));
    const reportContent = `# Debug Report: ${productName}
**Date:** ${today}
**Test Runner** — Iteration ${iteration + 1}

## Test Results
${tr.tests.map(t => `- **${t.status}** ${t.name}${t.detail ? ` — ${t.detail}` : ''}`).join('\n')}

## Summary
${tr.summary}

## Overall Verdict
**${tr.verdict}**

All automated tests passed. Product is operational.
`;
    fs.writeFileSync(debugReport, reportContent);
    dayState.debug.status = 'complete';
    dayState.debug.file = `builds/${today}-${slug}/DEBUG-REPORT.md`;
    dayState.debug.testResults = tr.summary;
    updateAgentStatus('debugger', null);
    savePipelineState(state);
    console.log(`[pipeline] Debug COMPLETE for ${today}: ${tr.summary}`);
    return 'complete';

  } catch (testErr) {
    // Tests failed — read the results and spawn a fix agent
    console.log(`[pipeline] Tests failed for ${today} (iteration ${iteration + 1}), spawning fix agent...`);

    let failureDetails = 'Tests failed.';
    if (fs.existsSync(testResults)) {
      try {
        const tr = JSON.parse(fs.readFileSync(testResults, 'utf8'));
        failureDetails = `${tr.summary}\n\nFailed tests:\n${tr.errors.map(e => `- ${e.name}: ${e.detail}`).join('\n')}`;
      } catch (e) { /* use default */ }
    } else {
      failureDetails = testErr.stdout ? testErr.stdout.toString().slice(-1000) : testErr.message;
    }

    // List source files for the fix agent (local walkDir with custom filter)
    let sourceFiles = [];
    try {
      const walkDirLocal = (dir, prefix = '') => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
          if (e.name === 'node_modules' || e.name === '.git' || e.name === 'package-lock.json' || e.name === 'TEST-RESULTS.json') continue;
          const rel = prefix ? `${prefix}/${e.name}` : e.name;
          if (e.isDirectory()) walkDirLocal(path.join(dir, e.name), rel);
          else if (/\.(js|ts|jsx|tsx|json|html|css|env)$/.test(e.name)) sourceFiles.push(rel);
        }
      };
      walkDirLocal(buildDir);
    } catch (e) { /* ignore */ }

    const fileList = sourceFiles.map((f, i) => `${i + 1}. builds/${today}-${slug}/${f}`).join('\n');

    // Classify the error type for targeted fix hints
    const errorHints = [];
    const fl = failureDetails.toLowerCase();
    if (fl.includes('no <form') || fl.includes('not html') || fl.includes('not an html') || fl.includes('returns json')) {
      errorHints.push('ERROR TYPE: missing_frontend — The product has no web UI.\n  FIX: Create public/index.html with forms/inputs/buttons. Add app.use(express.static("public")) to server. Reference templates/mvp-scaffold/public/ for correct structure.');
    }
    if (fl.includes('no such table') || fl.includes('prepare') || fl.includes('not initialized')) {
      errorHints.push('ERROR TYPE: db_init — SQLite prepared statements created before tables exist.\n  FIX: Move ALL db.prepare() calls inside initializeSchema() AFTER CREATE TABLE. Use lazy getters. Reference templates/mvp-scaffold/src/models/db.js for correct pattern.');
    }
    if (fl.includes('cannot find module') || fl.includes('module not found')) {
      errorHints.push('ERROR TYPE: missing_dep — A required npm package is not in package.json.\n  FIX: Add the missing package to package.json dependencies with an exact version.');
    }
    if (fl.includes('404') && fl.includes('route not connected')) {
      errorHints.push('ERROR TYPE: route_404 — Route defined but not mounted.\n  FIX: Check app.use() calls in src/index.js. Ensure router is mounted at the correct prefix (e.g., app.use("/api", apiRoutes)).');
    }
    if (fl.includes('api key') || fl.includes('unauthorized') || fl.includes('openai')) {
      errorHints.push('ERROR TYPE: api_key — External API key required for testing.\n  FIX: Add mock/fallback mode. If OPENAI_BASE_URL is unreachable or returns error, return realistic sample data.');
    }
    if (fl.includes('eaddrinuse')) {
      errorHints.push('ERROR TYPE: port_conflict — Port already in use.\n  FIX: Ensure server uses process.env.PORT || 3000. Never hardcode port.');
    }
    if (fl.includes('syntaxerror') || fl.includes('unexpected token')) {
      errorHints.push('ERROR TYPE: syntax_error — JavaScript syntax error prevents server from starting.\n  FIX: Check the stack trace for file and line number. Common causes: missing comma, unmatched bracket, bad template literal.');
    }
    const errorClassification = errorHints.length > 0
      ? `\n## ERROR CLASSIFICATION:\n${errorHints.join('\n\n')}\n`
      : '';

    const fixTask = `You are the Fix Agent. The ${productName} MVP failed automated testing. Your job: read the failures, read the code, fix the bugs.

## TEST FAILURES (iteration ${iteration + 1}/${maxIterations}):
${failureDetails}
${errorClassification}
## REFERENCE: The correct base patterns are in templates/mvp-scaffold/ — read those files if unsure about the right approach:
- templates/mvp-scaffold/src/index.js — Server setup, static serving, auth mounting, analytics, admin + waitlist routes
- templates/mvp-scaffold/src/models/db.js — SQLite lazy-init pattern (the #1 source of bugs) + foundation tables
- templates/mvp-scaffold/src/routes/api.js — Router pattern with correct db import + analytics track endpoint
- templates/mvp-scaffold/src/routes/admin.js — Admin panel API (do not modify)
- templates/mvp-scaffold/src/routes/waitlist.js — Waitlist API (do not modify)
- templates/mvp-scaffold/src/middleware/analytics.js — Analytics auto-tracking
- templates/mvp-scaffold/public/index.html — HTML structure with auth + waitlist integration

## SPEC:
Read mvp/${today}-spec.md for what the product should do.

## SOURCE FILES (read these, DO NOT read images or binary files):
${fileList}

## YOUR MISSION:
1. Read the test failures and error classification above
2. Read the relevant source files to understand the bug
3. FIX the code by editing files directly
4. Focus on making the failing tests pass — don't rewrite everything
5. If unsure about the correct pattern, read the scaffold reference files listed above

DO NOT run shell commands. Only read and edit files.
DO NOT read image files (png, jpg, ico, svg).

Go.`;

    // Reset status to pending so next pipeline check re-runs tests
    dayState.debug.status = 'pending';
    dayState.debug.lastFailure = failureDetails;
    savePipelineState(state);

    const runId = await spawnAgent(`fixer-${today}-${iteration + 1}`, 'claude-sonnet-4-6', 900, fixTask, 'debugger');
    if (runId) {
      dayState.debug.status = 'running';
      dayState.debug.runId = runId;
      dayState.debug.fixAgent = `fixer-${today}-${iteration + 1}`;
      savePipelineState(state);
      console.log(`[pipeline] Fix agent spawned for ${today} (iteration ${iteration + 1})`);
    }
    return 'fixing';
  }
}

// ============================================================================
// PIPELINE: MARKETING PLAN (audience, messaging, channels)
// ============================================================================

async function checkAndSpawnMarketing(today, state) {
  const dayState = getPipelineDayState(state, today);
  const slug = dayState.slug;
  if (!slug) return 'skip';

  const planDir = path.join(BASE_DIR, 'products', `${today}-${slug}`);
  const planFile = path.join(planDir, 'MARKETING-PLAN.md');

  if (fs.existsSync(planFile)) {
    const content = fs.readFileSync(planFile, 'utf8');
    if (content.includes('## Launch Channels')) {
      dayState.marketingPlan.status = 'complete';
      dayState.marketingPlan.file = `products/${today}-${slug}/MARKETING-PLAN.md`;
      return 'complete';
    }
  }

  if (dayState.marketingPlan.status === 'running') return 'running';
  if (dayState.marketingPlan.status === 'failed') return 'failed';

  const productName = dayState.topProduct || slug;

  // Ensure products dir
  if (!fs.existsSync(planDir)) fs.mkdirSync(planDir, { recursive: true });

  const task = `You are the Marketing agent. Your mission: create a marketing plan for ${productName}.

CRITICAL: Read these files first:
1. agents/marketing/AGENT.md — Your protocol
2. research/${today}-pain-points.md — Pain point evidence, audience, market data

DO NOT use web_search. All data is in the research file.

Write to: products/${today}-${slug}/MARKETING-PLAN.md

Include:
- Target audience (who exactly, where they hang out online)
- Key messaging (headline, subheadline, pain statement, 3 feature bullets)
- Launch channels ranked by ROI (Reddit subs, Twitter hashtags, HN, LinkedIn)
- Validation criteria (signup targets, conversion benchmarks, kill criteria)

Be specific. Use real stats from the research. This plan drives everything that follows.

${(() => {
  const channelIntel = getChannelIntelligence();
  return channelIntel ? `\n## DISTRIBUTION INTELLIGENCE (from past launches)\n${channelIntel}\nUse this data to rank channels — prioritize what actually converts over assumptions.\n` : '';
})()}
Go.`;

  const runId = await spawnAgent(`marketing-plan-${today}`, 'claude-sonnet-4-6', 900, task, 'marketing', 'low');
  if (runId) {
    dayState.marketingPlan.status = 'running';
    dayState.marketingPlan.startTime = new Date().toISOString();
    dayState.marketingPlan.runId = runId;
    console.log(`[pipeline] Marketing plan spawned for ${today}: ${productName}`);
  }
  return 'spawned';
}

// ============================================================================
// PIPELINE: LANDING PAGE (waitlist HTML — deployed to validate demand)
// ============================================================================

async function checkAndSpawnLandingPage(today, state) {
  const dayState = getPipelineDayState(state, today);
  const slug = dayState.slug;
  if (!slug) return 'skip';

  const productDir = path.join(BASE_DIR, 'products', `${today}-${slug}`);
  const landingDir = path.join(productDir, 'landing');
  const indexFile = path.join(landingDir, 'index.html');

  if (fs.existsSync(indexFile)) {
    dayState.landingPage.status = 'complete';
    dayState.landingPage.dir = `products/${today}-${slug}/landing`;
    // Set local preview URL (Render deploy will update with live URL later)
    if (!dayState.landingPage.liveUrl) {
      dayState.landingPage.liveUrl = `/products/${today}-${slug}/landing/index.html`;
    }
    return 'complete';
  }

  if (dayState.landingPage.status === 'running') return 'running';
  if (dayState.landingPage.status === 'failed') return 'failed';

  const productName = dayState.topProduct || slug;

  const task = `You are the Marketing agent. Your mission: build a waitlist landing page for ${productName}.

CRITICAL: Read these files first:
1. agents/marketing/AGENT.md — Your protocol
2. products/${today}-${slug}/MARKETING-PLAN.md — The marketing plan (messaging, audience)
3. research/${today}-pain-points.md — Pain point data and stats

DO NOT use web_search.

Create ALL files in: products/${today}-${slug}/landing/

Required files:
1. products/${today}-${slug}/landing/index.html — Landing page with:
   - Hero: headline from marketing plan, subheadline, CTA button
   - Problem section: the pain in the user's words
   - Solution section: 3 feature cards
   - Social proof: stats from research
   - Waitlist form: email input (name="email") + submit. Form action="/api/waitlist/${slug}" method="POST"
   - Footer
2. products/${today}-${slug}/landing/style.css — Dark theme, modern, responsive
3. products/${today}-${slug}/landing/thank-you.html — Confirmation page

The HTML must be REAL and deployable. Actual copy, not placeholders.
Mobile responsive. No JS frameworks.

Go.`;

  const runId = await spawnAgent(`landing-${today}`, 'claude-sonnet-4-6', 900, task, 'marketing', 'low');
  if (runId) {
    dayState.landingPage.status = 'running';
    dayState.landingPage.startTime = new Date().toISOString();
    dayState.landingPage.runId = runId;
    console.log(`[pipeline] Landing page spawned for ${today}: ${productName}`);
  }
  return 'spawned';
}

// ============================================================================
// PIPELINE STEP 6: CONTENT — Social Media Launch Posts
// ============================================================================

async function checkAndSpawnContent(today, state) {
  const dayState = getPipelineDayState(state, today);
  const slug = dayState.slug;
  if (!slug) return 'skip';

  const productDir = path.join(BASE_DIR, 'products', `${today}-${slug}`);
  const contentDir = path.join(productDir, 'content');
  const contentReport = path.join(contentDir, 'CONTENT-PLAN.md');

  if (fs.existsSync(contentReport)) {
    const content = fs.readFileSync(contentReport, 'utf8');
    if (content.includes('## Content Complete')) {
      dayState.content.status = 'complete';
      dayState.content.file = `products/${today}-${slug}/content/CONTENT-PLAN.md`;
      return 'complete';
    }
  }

  if (dayState.content.status === 'running') return 'running';
  if (dayState.content.status === 'failed') return 'failed';

  const productName = dayState.topProduct || slug;
  const landingUrl = dayState.landingPage.liveUrl || `http://localhost:3000/products/${today}-${slug}/landing/index.html`;

  const contentTask = `You are the Content agent. Create ready-to-post social media content for the ${productName} waitlist launch.

CRITICAL: Read these files first:
1. agents/content/AGENT.md — Your protocol
2. products/${today}-${slug}/MARKETING-PLAN.md — Target audience and messaging
3. research/${today}-pain-points.md — Pain point stats and evidence

The landing page URL is: ${landingUrl}

DO NOT use web_search.

Create ALL files in: products/${today}-${slug}/content/

Required:
1. products/${today}-${slug}/content/twitter-threads.md — 3 threads (launch, problem-focused, behind-the-scenes)
2. products/${today}-${slug}/content/reddit-posts.md — 3 posts (r/SaaS, r/entrepreneur, niche sub)
3. products/${today}-${slug}/content/linkedin-post.md — 1 professional post
4. products/${today}-${slug}/content/hacker-news.md — 1 Show HN post
5. products/${today}-${slug}/content/CONTENT-PLAN.md — Posting schedule with "## Content Complete"

Use REAL copy. Voice: solo founder solving their own problem. Include the landing page URL in CTAs.

${(() => {
  const channelIntel = getChannelIntelligence();
  const messageIntel = getMessageIntelligence();
  let intel = '';
  if (channelIntel) intel += `\n## DISTRIBUTION INTELLIGENCE (from past launches)\n${channelIntel}\nAllocate more content to high-converting channels. Deprioritize low-performers.\n`;
  if (messageIntel) intel += `\n## WINNING MESSAGES (reuse/adapt these patterns)\n${messageIntel}\nAdapt these hooks and angles for this product. Don't copy verbatim — match the pattern.\n`;
  return intel;
})()}
Go.`;

  const runId = await spawnAgent(`content-${today}`, 'claude-sonnet-4-6', 900, contentTask, 'content', 'low');
  if (runId) {
    dayState.content.status = 'running';
    dayState.content.startTime = new Date().toISOString();
    dayState.content.runId = runId;
    console.log(`[pipeline] Content spawned for ${today}: ${productName}`);
  }
  return 'spawned';
}

// ============================================================================
// PIPELINE: DEPLOY — Push product to Render (direct, no agent needed)
// ============================================================================

async function checkAndSpawnDeploy(today, state) {
  const dayState = getPipelineDayState(state, today);
  const slug = dayState.slug;
  if (!slug) return 'skip';

  const buildDir = path.join(BASE_DIR, 'builds', `${today}-${slug}`);
  const { report: deployReport, meta: deployMeta } = getDeployReportPaths(buildDir);

  if (fs.existsSync(deployReport)) {
    const content = fs.readFileSync(deployReport, 'utf8');
    if (content.includes('## Live URL')) {
      dayState.deploy.status = 'complete';
      dayState.deploy.file = `builds/${today}-${slug}/DEPLOY-REPORT.md`;
      const urlMatch = content.match(/Live URL[:\s]*\n\s*(https?:\/\/[^\s]+)/i);
      if (urlMatch) dayState.deploy.liveUrl = urlMatch[1];
      if (fs.existsSync(deployMeta)) {
        try {
          const meta = JSON.parse(fs.readFileSync(deployMeta, 'utf8'));
          if (meta.githubRepo) dayState.deploy.githubRepo = meta.githubRepo;
        } catch (e) {}
      }
      return 'complete';
    }
  }

  if (dayState.deploy.status === 'running') return 'running';
  if (dayState.deploy.status === 'complete') return 'complete';
  if (dayState.deploy.status === 'failed') return 'failed';

  const productName = dayState.topProduct || slug;

  dayState.deploy.status = 'running';
  dayState.deploy.startTime = new Date().toISOString();
  savePipelineState(state);

  const emailConfig = getEmailConfig();
  const ghToken = emailConfig ? emailConfig.github_token : null;
  const ghUser = emailConfig ? emailConfig.github_username : null;
  const renderKey = emailConfig ? emailConfig.render_api_key : null;
  const renderOwner = emailConfig ? emailConfig.render_owner_id : null;

  if (!ghToken || !renderKey) {
    console.error('[deploy] Missing GitHub token or Render API key');
    dayState.deploy.status = 'failed';
    return 'failed';
  }

  const repoName = slug.substring(0, 40);

  try {
    // 1. Create .gitignore if missing
    const gitignorePath = path.join(buildDir, '.gitignore');
    if (!fs.existsSync(gitignorePath)) {
      fs.writeFileSync(gitignorePath, 'node_modules/\n.env\ndata/\n*.log\n', 'utf8');
    }

    // 2. Create render.yaml
    fs.writeFileSync(path.join(buildDir, 'render.yaml'), `services:
  - type: web
    name: ${repoName}
    runtime: node
    buildCommand: npm install
    startCommand: npm start
    envVars:
      - key: NODE_ENV
        value: production
      - key: PORT
        value: 10000
`, 'utf8');

    // 3. Create GitHub repo
    console.log(`[deploy] Creating GitHub repo: ${repoName}`);
    const createRepoRes = await execPromise(
      `curl -s --ssl-no-revoke -X POST -H "Authorization: Bearer ${ghToken}" -H "Accept: application/vnd.github+json" https://api.github.com/user/repos -d "{\\"name\\":\\"${repoName}\\",\\"private\\":false,\\"auto_init\\":false}"`
    );
    const repoData = JSON.parse(createRepoRes.stdout);
    const repoAlreadyExists = Array.isArray(repoData.errors)
      && repoData.errors.some((err) => String(err.message || '').toLowerCase().includes('name already exists on this account'));
    if (!repoData.clone_url && !repoData.full_name && repoData.errors && !repoAlreadyExists) {
      throw new Error(`GitHub repo creation failed: ${JSON.stringify(repoData.errors)}`);
    }
    const repoUrl = repoData.clone_url || `https://github.com/${ghUser}/${repoName}.git`;
    console.log(`[deploy] GitHub repo: ${repoUrl}`);

    // 4. Init git, add, commit, push
    const cmds = [
      `git init`,
      `git add -A`,
      `git commit -m "Initial deploy from Mamba pipeline"`,
      `git branch -M main`,
      `git remote remove origin`,
      `git remote add origin https://${ghUser}:${ghToken}@github.com/${ghUser}/${repoName}.git`,
      `git push -u origin main`
    ];

    for (const cmd of cmds) {
      const res = await runCommand(cmd, { cwd: buildDir, timeout: 60000 });
      const remoteRemoveNoop = cmd === 'git remote remove origin' && !res.ok;
      if (!res.ok && !remoteRemoveNoop) {
        throw new Error(`Git command failed: ${cmd}\n${(res.stderr || res.stdout || res.error.message).trim().slice(0, 500)}`);
      }
    }
    console.log(`[deploy] Code pushed to GitHub`);

    // 5. Create Render web service from the repo
    console.log(`[deploy] Creating Render service...`);
    const renderBody = JSON.stringify({
      type: 'web_service',
      name: repoName,
      ownerId: renderOwner,
      repo: `https://github.com/${ghUser}/${repoName}`,
      autoDeploy: 'yes',
      branch: 'main',
      runtime: 'node',
      buildCommand: 'npm install',
      startCommand: 'npm start',
      envVars: [
        { key: 'NODE_ENV', value: 'production' },
        { key: 'PORT', value: '10000' }
      ],
      plan: 'free'
    });

    const renderRes = await execPromise(
      `curl -s --ssl-no-revoke -X POST -H "Authorization: Bearer ${renderKey}" -H "Content-Type: application/json" https://api.render.com/v1/services -d '${renderBody.replace(/'/g, "'\\''")}'`
    );

    let liveUrl = `https://${repoName}.onrender.com`;
    let renderData = null;
    try {
      renderData = JSON.parse(renderRes.stdout);
      const renderError = renderData.message || renderData.error;
      const renderAlreadyExists = String(renderError || '').toLowerCase().includes('already exists');
      if (renderError && !renderAlreadyExists) {
        throw new Error(renderError);
      }
      if (renderData.service && renderData.service.serviceDetails && renderData.service.serviceDetails.url) {
        liveUrl = renderData.service.serviceDetails.url;
      }
      console.log(`[deploy] Render service created: ${liveUrl}`);
    } catch (e) {
      throw new Error(`Render service creation failed: ${e.message}. Response: ${renderRes.stdout.substring(0, 300)}`);
    }

    // 6. Write deploy report
    const report = `# Deploy Report: ${productName}

## Platform
Render (Web Service)

## Live URL
${liveUrl}

## GitHub Repo
https://github.com/${ghUser}/${repoName}

## Status
Deployed successfully. Render will auto-build from the GitHub repo.

## Notes
- render.yaml auto-generated
- Auto-deploy enabled — push to main to redeploy
- Free tier — may spin down after inactivity
`;
    writeDeployArtifacts(buildDir, productName, {
      liveUrl,
      githubRepo: `https://github.com/${ghUser}/${repoName}`,
      statusText: 'Deployed successfully. Render will auto-build from the GitHub repo.',
      notes: [
        'render.yaml auto-generated',
        'Auto-deploy enabled - push to main to redeploy',
        'Free tier - may spin down after inactivity'
      ],
      renderServiceId: renderData && renderData.service ? renderData.service.id : null,
      createdAt: new Date().toISOString()
    });

    dayState.deploy.status = 'complete';
    dayState.deploy.liveUrl = liveUrl;
    dayState.deploy.githubRepo = `https://github.com/${ghUser}/${repoName}`;
    dayState.deploy.file = `builds/${today}-${slug}/DEPLOY-REPORT.md`;
    console.log(`[deploy] Complete: ${productName} → ${liveUrl}`);
    return 'complete';

  } catch (e) {
    console.error(`[deploy] Failed for ${today}:`, e.message);
    dayState.deploy.status = 'failed';
    dayState.deploy.error = e.message;
    return 'failed';
  }
}

// ============================================================================
// PIPELINE: ITERATE — Review -> Improve -> Test -> Redeploy loop
// ============================================================================

async function checkAndSpawnIterate(today, state) {
  const dayState = getPipelineDayState(state, today);
  const slug = dayState.slug || (dayState.spec ? dayState.spec.slug : null);
  if (!slug) return 'skip';

  const buildDir = path.join(BASE_DIR, 'builds', `${today}-${slug}`);
  const reviewReport = path.join(buildDir, 'REVIEW-REPORT.md');
  const changelog = path.join(buildDir, 'CHANGELOG.md');
  const feedback = path.join(buildDir, 'FEEDBACK.md');
  const productName = dayState.topProduct || (dayState.spec ? dayState.spec.productName : slug);

  if (!dayState.iterate) dayState.iterate = { status: 'pending', iteration: 0 };
  const iter = dayState.iterate;
  const maxIterations = 10;

  if (iter.status === 'complete' || iter.status === 'paused') return iter.status;

  // --- STATE: pending / review_next -> spawn review agent ---
  if (iter.status === 'pending' || iter.status === 'review_next') {
    if (iter.iteration >= maxIterations) {
      iter.status = 'complete';
      iter.reason = `Completed ${maxIterations} improvement iterations`;
      console.log(`[iterate] ${today}: Complete after ${maxIterations} iterations`);
      return 'complete';
    }

    // Clean up old review report so we get a fresh one
    try { fs.unlinkSync(reviewReport); } catch (e) {}

    // List source files (local walkDir with custom filter including .md files)
    let sourceFiles = [];
    try {
      const walkDirReview = (dir, prefix = '') => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
          if (['node_modules', '.git', 'package-lock.json', 'TEST-RESULTS.json'].includes(e.name)) continue;
          const rel = prefix ? `${prefix}/${e.name}` : e.name;
          if (e.isDirectory()) walkDirReview(path.join(dir, e.name), rel);
          else if (/\.(js|ts|jsx|tsx|json|html|css|env|md)$/.test(e.name)) sourceFiles.push(rel);
        }
      };
      walkDirReview(buildDir);
    } catch (e) {}
    const fileList = sourceFiles.map(f => `- builds/${today}-${slug}/${f}`).join('\n');

    const changelogContent = fs.existsSync(changelog) ? fs.readFileSync(changelog, 'utf8') : 'No changes yet.';

    // Ensure feedback is freshly aggregated before review
    try {
      const { aggregateFeedbackForSlug } = require('../feedback/feedbackAggregator');
      aggregateFeedbackForSlug(slug, today);
    } catch (e) { /* non-critical */ }

    const feedbackContent = fs.existsSync(feedback) ? fs.readFileSync(feedback, 'utf8') : 'No user feedback yet.';

    const reviewTask = `You are the Product Review Agent. Analyze this deployed product and identify concrete improvements.

## PRODUCT: ${productName}
## ITERATION: ${iter.iteration + 1}/${maxIterations}

Read these files:
1. mvp/${today}-spec.md — What the product should do
2. builds/${today}-${slug}/TEST-RESULTS.json — Current test results (if exists)

## CHANGELOG (what's already been improved):
${changelogContent}

## USER FEEDBACK:
${feedbackContent}

## SOURCE FILES (read these):
${fileList}

DO NOT read image files or binary files. DO NOT run shell commands.

## EVALUATE:
- Does the UI look professional? (layout, spacing, typography, colors, dark theme)
- Is error handling robust? (bad input, empty states, loading states)
- Are there missing features from the spec that users need?
- Would a real user find this easy and intuitive?
- Are there UX issues? (confusing flow, missing labels, no feedback on actions)
- Is the code clean? (duplicated logic, unused code, inconsistent patterns)

## OUTPUT:
Write to: builds/${today}-${slug}/REVIEW-REPORT.md

If improvements exist, write:
## Improvements
1. [HIGH] {file}: {what to change} — {why this matters to users}
2. [MED] {file}: {what to change} — {why}
...

If the product is solid and user feedback is addressed, write:
## No Improvements Needed
Product meets quality standards. All user feedback addressed.

Prioritize user feedback first, then UX issues, then code quality.
Go.`;

    const runId = await spawnAgent(`reviewer-${today}-${iter.iteration + 1}`, 'claude-sonnet-4-6', 900, reviewTask, 'debugger');
    if (runId) {
      iter.status = 'reviewing';
      iter.startTime = new Date().toISOString();
      iter.runId = runId;
      savePipelineState(state);
      console.log(`[iterate] ${today}: Review agent spawned (iteration ${iter.iteration + 1})`);
    }
    return 'reviewing';
  }

  // --- STATE: reviewing -> check for review output ---
  if (iter.status === 'reviewing') {
    if (!fs.existsSync(reviewReport)) return 'reviewing'; // still running

    const content = fs.readFileSync(reviewReport, 'utf8');

    if (content.includes('## No Improvements Needed')) {
      iter.status = 'complete';
      iter.reason = 'Review agent found no more improvements needed';
      updateAgentStatus('debugger', null);
      console.log(`[iterate] ${today}: No more improvements needed. Complete.`);
      return 'complete';
    }

    // Parse ALL improvements
    const impRegex = /\d+\.\s*\*{0,2}\[(?:HIGH|MED|LOW)\]\*{0,2}\s*([^\n]+)/g;
    const improvements = [];
    let impMatch;
    while ((impMatch = impRegex.exec(content)) !== null) {
      improvements.push(impMatch[1].trim());
    }

    if (improvements.length === 0) {
      iter.status = 'complete';
      iter.reason = 'Could not parse improvements from review';
      updateAgentStatus('debugger', null);
      return 'complete';
    }

    // Filter out improvements about binary files (icons, images) that agents can't handle
    const actionable = improvements.filter(imp => !/icon|\.png|\.jpg|\.svg|\.ico|image|binary/i.test(imp));
    const toFix = actionable.length > 0 ? actionable : improvements;

    iter.currentImprovement = toFix.map((imp, i) => `${i + 1}. ${imp}`).join('\n');
    saveIterationSnapshot(buildDir, iter);
    console.log(`[iterate] ${today}: ${toFix.length} improvements found, fixing all at once`);

    // Spawn improve agent (local walkDir with custom filter excluding REVIEW-REPORT.md)
    let sourceFiles = [];
    try {
      const walkDirImprove = (dir, prefix = '') => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
          if (['node_modules', '.git', 'package-lock.json', 'TEST-RESULTS.json', 'REVIEW-REPORT.md'].includes(e.name)) continue;
          const rel = prefix ? `${prefix}/${e.name}` : e.name;
          if (e.isDirectory()) walkDirImprove(path.join(dir, e.name), rel);
          else if (/\.(js|ts|jsx|tsx|json|html|css|env)$/.test(e.name)) sourceFiles.push(rel);
        }
      };
      walkDirImprove(buildDir);
    } catch (e) {}
    const fileList = sourceFiles.map(f => `- builds/${today}-${slug}/${f}`).join('\n');

    const improveTask = `You are the Improvement Agent. Fix ALL of the following issues in ${productName}.

## YOUR TASKS (fix ALL of these):
${iter.currentImprovement}

## FULL REVIEW REPORT:
${content}

## SOURCE FILES (read and edit these):
${fileList}

## RULES:
1. Fix EVERY issue listed above — not just one
2. Don't break existing functionality
3. Keep the same architecture and patterns
4. If adding UI changes, maintain the existing design language
5. DO NOT run shell commands. Only read and edit files.
6. DO NOT read image or binary files — skip any task about icons/images.
7. Skip improvements about Chrome extension files — this is a web app.

Go.`;

    const runId = await spawnAgent(`improver-${today}-${iter.iteration + 1}`, 'claude-sonnet-4-6', 900, improveTask, 'debugger');
    if (runId) {
      iter.status = 'improving';
      iter.startTime = new Date().toISOString();
      iter.runId = runId;
      savePipelineState(state);
      console.log(`[iterate] ${today}: Improve agent spawned (iteration ${iter.iteration + 1})`);
    }
    return 'improving';
  }

  // --- STATE: improving -> check if done, then test ---
  if (iter.status === 'improving') {
    // Check if agent finished by looking at the log
    const logFile = path.join(TASKS_DIR, `improver-${today}-${iter.iteration + 1}.log`);
    if (!fs.existsSync(logFile)) return 'improving';
    const logContent = fs.readFileSync(logFile, 'utf8');
    if (!logContent.includes('EXIT_CODE=')) return 'improving'; // still running

    console.log(`[iterate] ${today}: Improve agent done, running tests...`);
    iter.status = 'testing';
    iter.fixAttempts = 0;
    savePipelineState(state);

    // Run tests immediately
    updateAgentStatus('debugger', {
      runId: `iterate-test-${today}`, status: 'running',
      startTime: new Date().toISOString(), label: `iterate-test-${today}`,
      task: `Testing after improvement (iteration ${iter.iteration + 1})`, context: null
    });

    try {
      await execPromise(
        `node "${path.join(BASE_DIR, 'scripts', 'test-product.js')}" "${buildDir}" "${path.join(BASE_DIR, 'mvp', `${today}-spec.md`)}"`,
        { cwd: BASE_DIR, timeout: 180000 }
      );
      console.log(`[iterate] ${today}: Tests PASS after improvement`);
      iter.status = 'redeploying';
      savePipelineState(state);
    } catch (e) {
      console.log(`[iterate] ${today}: Tests FAIL after improvement, spawning fix agent...`);
      iter.fixAttempts = (iter.fixAttempts || 0) + 1;

      if (iter.fixAttempts > 3) {
        // Give up on this improvement, revert and move on
        console.log(`[iterate] ${today}: Fix attempts exhausted, skipping this improvement`);
        const restored = restoreIterationSnapshot(buildDir);
        if (!restored) console.log(`[iterate] ${today}: No snapshot available to restore`);
        iter.status = 'review_next';
        iter.iteration++;
        savePipelineState(state);
        updateAgentStatus('debugger', null);
        return 'review_next';
      }

      // Read test failures and spawn fix agent
      const testResults = path.join(buildDir, 'TEST-RESULTS.json');
      let failureDetails = 'Tests failed after improvement.';
      if (fs.existsSync(testResults)) {
        try {
          const tr = JSON.parse(fs.readFileSync(testResults, 'utf8'));
          failureDetails = `${tr.summary}\n\nFailed:\n${tr.errors.map(e => `- ${e.name}: ${e.detail}`).join('\n')}`;
        } catch (e2) {}
      }

      // Local walkDir for fix agent file listing
      let sourceFiles = [];
      try {
        const walkDirFix = (dir, prefix = '') => {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const e of entries) {
            if (['node_modules', '.git', 'package-lock.json'].includes(e.name)) continue;
            const rel = prefix ? `${prefix}/${e.name}` : e.name;
            if (e.isDirectory()) walkDirFix(path.join(dir, e.name), rel);
            else if (/\.(js|ts|jsx|tsx|json|html|css|env)$/.test(e.name)) sourceFiles.push(rel);
          }
        };
        walkDirFix(buildDir);
      } catch (e2) {}

      const fixTask = `You are the Fix Agent. Tests broke after an improvement. Fix the code.

## FAILURES:
${failureDetails}

## SOURCE FILES:
${sourceFiles.map(f => `- builds/${today}-${slug}/${f}`).join('\n')}

Fix the failing tests. DO NOT run shell commands. Only read and edit files.
Go.`;

      await spawnAgent(`iterate-fix-${today}-${iter.iteration + 1}-${iter.fixAttempts}`, 'claude-sonnet-4-6', 600, fixTask, 'debugger');
      iter.status = 'improving'; // will re-check on next cycle
      savePipelineState(state);
    }
    return 'testing';
  }

  // --- STATE: redeploying -> git push ---
  if (iter.status === 'redeploying') {
    const improvement = iter.currentImprovement || 'improvement';
    iter.iteration++;
    const version = `v${iter.iteration}`;

    // Update changelog
    const changelogEntry = `## ${version} — ${new Date().toISOString().split('T')[0]}\n- ${improvement}\n\n`;
    const existingChangelog = fs.existsSync(changelog) ? fs.readFileSync(changelog, 'utf8') : `# Changelog: ${productName}\n\n`;
    fs.writeFileSync(changelog, existingChangelog + changelogEntry);

    // Git commit and push (if repo exists)
    const gitDir = path.join(buildDir, '.git');
    if (fs.existsSync(gitDir)) {
      try {
        execSync(`git add -A && git commit -m "${version}: ${improvement.slice(0, 50).replace(/"/g, "'")}" && git push origin main`, {
          cwd: buildDir, stdio: 'ignore', timeout: 60000
        });
        console.log(`[iterate] ${today}: Pushed ${version} to GitHub — Render will auto-deploy`);
      } catch (e) {
        // Push might fail if no remote — that's ok for local testing
        console.log(`[iterate] ${today}: Git push skipped (${e.message.split('\n')[0]})`);
      }
    }

    updateAgentStatus('debugger', null);
    console.log(`[iterate] ${today}: Iteration ${iter.iteration} complete — ${improvement.slice(0, 60)}`);

    // Next cycle
    iter.status = 'review_next';
    iter.currentImprovement = null;
    savePipelineState(state);
    return 'review_next';
  }

  return iter.status;
}

module.exports = {
  checkAndSpawnResearch,
  checkAndSpawnSpec,
  checkAndSpawnBuildAndResearch,
  checkAndSpawnDebug,
  checkAndSpawnMarketing,
  checkAndSpawnLandingPage,
  checkAndSpawnContent,
  checkAndSpawnDeploy,
  checkAndSpawnIterate,
};
