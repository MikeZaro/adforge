const express = require('express');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');

const nodemailer = require('nodemailer');
const { google } = require('googleapis');

const execPromise = util.promisify(exec);
const app = express();
const PORT = 3000;
const BASE_DIR = path.join(__dirname, '..');
const CONFIG_DIR = path.join(BASE_DIR, 'config');

// ============================================================================
// EMAIL + SHEETS INTEGRATION (graceful fallback if not configured)
// ============================================================================

let emailTransport = null;
let sheetsClient = null;
let emailConfig = null;

function initEmailAndSheets() {
  // Load email config
  const emailConfigPath = path.join(CONFIG_DIR, 'email-config.json');
  if (fs.existsSync(emailConfigPath)) {
    try {
      emailConfig = JSON.parse(fs.readFileSync(emailConfigPath, 'utf8'));

      // Set up Gmail SMTP if configured
      if (emailConfig.defaults.smtp_user && !emailConfig.defaults.smtp_user.includes('YOUR_')) {
        emailTransport = nodemailer.createTransport({
          host: emailConfig.defaults.smtp_host,
          port: emailConfig.defaults.smtp_port,
          secure: false,
          auth: {
            user: emailConfig.defaults.smtp_user,
            pass: emailConfig.defaults.smtp_pass
          },
          tls: { rejectUnauthorized: false }
        });
        console.log(`[email] Gmail SMTP configured: ${emailConfig.defaults.smtp_user}`);
      } else {
        console.log('[email] Gmail not configured — skipping email sends');
      }
    } catch (e) {
      console.log('[email] Failed to load email config:', e.message);
    }
  } else {
    console.log('[email] No email-config.json found — email disabled');
  }

  // Set up Google Sheets if credentials exist
  const credsPath = path.join(CONFIG_DIR, 'google-credentials.json');
  if (fs.existsSync(credsPath)) {
    try {
      const auth = new google.auth.GoogleAuth({
        keyFile: credsPath,
        scopes: ['https://www.googleapis.com/auth/spreadsheets']
      });
      sheetsClient = google.sheets({ version: 'v4', auth });
      console.log('[sheets] Google Sheets configured');
    } catch (e) {
      console.log('[sheets] Failed to init Google Sheets:', e.message);
    }
  } else {
    console.log('[sheets] No google-credentials.json found — Sheets disabled');
  }
}

async function appendToSheet(email, product, source) {
  if (!sheetsClient || !emailConfig || !emailConfig.sheet_id || emailConfig.sheet_id.includes('YOUR_')) return false;
  const sheetId = emailConfig.sheet_id;

  try {
    // Read row 1 to find which column this product is in
    const headerRes = await sheetsClient.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: 'Sheet1!1:1'
    });

    const headers = (headerRes.data.values && headerRes.data.values[0]) || [];
    let colIndex = headers.indexOf(product);

    // If product not found, add it as a new column
    if (colIndex === -1) {
      colIndex = headers.length;
      const colLetter = String.fromCharCode(65 + colIndex); // A=0, B=1, etc.
      await sheetsClient.spreadsheets.values.update({
        spreadsheetId: sheetId,
        range: `Sheet1!${colLetter}1`,
        valueInputOption: 'USER_ENTERED',
        requestBody: { values: [[product]] }
      });
    }

    const colLetter = String.fromCharCode(65 + colIndex);

    // Read the entire column to find the next empty row
    const colRes = await sheetsClient.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: `Sheet1!${colLetter}:${colLetter}`
    });

    const colValues = (colRes.data.values || []).map(r => r[0]);
    const nextRow = colValues.length + 1;

    // Write the email to the next empty row in this product's column
    await sheetsClient.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `Sheet1!${colLetter}${nextRow}`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [[email]] }
    });

    console.log(`[sheets] Added ${email} to column ${colLetter} (${product}) row ${nextRow}`);
    return true;
  } catch (e) {
    console.error('[sheets] Failed to append:', e.message);
    return false;
  }
}

// ============================================================================
// RENDER DEPLOYMENT
// ============================================================================

async function deployToRender(name, repoDir, type) {
  if (!emailConfig || !emailConfig.render_api_key) {
    console.log('[render] No API key configured — skipping deploy');
    return null;
  }

  const https = require('https');

  function renderApi(method, endpoint, body) {
    return new Promise((resolve, reject) => {
      const data = body ? JSON.stringify(body) : null;
      const options = {
        hostname: 'api.render.com',
        path: `/v1${endpoint}`,
        method,
        headers: {
          'Authorization': `Bearer ${emailConfig.render_api_key}`,
          'Content-Type': 'application/json',
          ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {})
        }
      };

      const req = https.request(options, (res) => {
        let body = '';
        res.on('data', d => body += d);
        res.on('end', () => {
          try { resolve({ status: res.statusCode, data: JSON.parse(body) }); }
          catch (e) { resolve({ status: res.statusCode, data: body }); }
        });
      });
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
  }

  try {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').substring(0, 40);
    const ownerId = emailConfig.render_owner_id;

    if (type === 'static') {
      // For static sites, we create a static site service
      // Render needs a repo — for now we'll log the deploy instructions
      // TODO: Push to a GitHub repo then deploy from there
      console.log(`[render] Static site deploy for ${name} — manual step needed (push to GitHub first)`);
      return { url: `https://${slug}.onrender.com`, manual: true, slug };
    } else {
      // Web service deploy
      console.log(`[render] Web service deploy for ${name}`);
      return { url: `https://${slug}.onrender.com`, manual: true, slug };
    }
  } catch (e) {
    console.error('[render] Deploy failed:', e.message);
    return null;
  }
}

async function sendConfirmationEmail(email, productName) {
  if (!emailTransport) return false;
  try {
    const templatePath = path.join(BASE_DIR, 'templates', 'waitlist-confirmation.html');
    let html = fs.readFileSync(templatePath, 'utf8');
    html = html.replace(/\{\{PRODUCT_NAME\}\}/g, productName);
    html = html.replace(/\{\{EMAIL\}\}/g, email);
    html = html.replace(/\{\{PRODUCT_EMOJI\}\}/g, '🚀');

    const fromName = (emailConfig.products && emailConfig.products[productName.toLowerCase()])
      ? emailConfig.products[productName.toLowerCase()].from_name
      : productName;

    await emailTransport.sendMail({
      from: `"${fromName}" <${emailConfig.defaults.smtp_user}>`,
      to: email,
      subject: `You're on the ${productName} waitlist!`,
      html: html
    });
    console.log(`[email] Confirmation sent to ${email} for ${productName}`);
    return true;
  } catch (e) {
    console.error('[email] Failed to send:', e.message);
    return false;
  }
}

// Agent State Management
const activeAgents = {
  debugger: null,
  coder: null,
  researcher: null,
  writer: null,
  marketing: null,
  content: null
};

const AGENT_STATE_FILE = path.join(__dirname, 'agent-state.json');

// Load agent state from file on startup
function loadAgentState() {
  try {
    if (fs.existsSync(AGENT_STATE_FILE)) {
      const data = JSON.parse(fs.readFileSync(AGENT_STATE_FILE, 'utf8'));
      Object.assign(activeAgents, data);
    }
  } catch (error) {
    console.error('Failed to load agent state:', error);
  }
}

// Save agent state to file
function saveAgentState() {
  try {
    fs.writeFileSync(AGENT_STATE_FILE, JSON.stringify(activeAgents, null, 2), 'utf8');
  } catch (error) {
    console.error('Failed to save agent state:', error);
  }
}

// Update agent status and save
function updateAgentStatus(type, agentData) {
  activeAgents[type] = agentData;
  saveAgentState();
}

// Execute OpenClaw command
async function executeOpenClaw(command) {
  try {
    const { stdout, stderr } = await execPromise(`openclaw ${command}`);
    return { success: true, output: stdout, stderr };
  } catch (error) {
    return { success: false, error: error.message, stderr: error.stderr };
  }
}

// ============================================================================
// PIPELINE STATE MANAGEMENT
// ============================================================================

const PIPELINE_STATE_FILE = path.join(__dirname, 'pipeline-state.json');
let lastPipelineCheck = null;

function loadPipelineState() {
  try {
    if (fs.existsSync(PIPELINE_STATE_FILE)) {
      return JSON.parse(fs.readFileSync(PIPELINE_STATE_FILE, 'utf8'));
    }
  } catch (error) {
    console.error('Failed to load pipeline state:', error);
  }
  return {};
}

function savePipelineState(state) {
  try {
    fs.writeFileSync(PIPELINE_STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch (error) {
    console.error('Failed to save pipeline state:', error);
  }
}

function getPipelineDayState(state, date) {
  if (!state[date]) {
    state[date] = {
      // Phase 1: Validate (cheap)
      research: { status: 'pending' },
      marketingPlan: { status: 'pending' },
      landingPage: { status: 'pending' },
      content: { status: 'pending' },
      socialPost: { status: 'pending' },
      // Phase 2: Monitor waitlist
      monitor: { status: 'pending', signups: 0, threshold: 50 },
      // Phase 3: Build (expensive, only after validation)
      spec: { status: 'pending' },
      build: { status: 'pending' },
      debug: { status: 'pending' },
      // Phase 4: Ship
      deploy: { status: 'pending' },
      // Phase 5: Iterate
      iterate: { status: 'pending', iteration: 0 }
    };
  }
  return state[date];
}

function updatePipelineStep(state, date, step, data) {
  if (!state[date]) getPipelineDayState(state, date);
  Object.assign(state[date][step], data);
  savePipelineState(state);
}

// ============================================================================
// PARSE TOP PAIN POINT FROM RESEARCH
// ============================================================================

function parseTopPainPoint(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');

    // Check for valid research content
    if (!content.includes('## Pain Point #1')) return null;

    const ppRegex = /## Pain Point #1:\s*(.+)\n\*\*Score:\s*([\d.]+)\/10\*\*/;
    const match = content.match(ppRegex);
    if (!match) return null;

    const productName = match[1].trim();
    const score = parseFloat(match[2]);

    // Extract full block for Pain Point #1
    const ppStart = content.indexOf('## Pain Point #1');
    const ppEnd = content.indexOf('## Pain Point #2', ppStart + 1);
    const fullBlock = content.substring(ppStart, ppEnd !== -1 ? ppEnd : content.indexOf('\n## Research Meta', ppStart));

    // Slugify product name for directory naming
    const slug = productName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .substring(0, 40);

    return { productName, score, fullBlock, slug };
  } catch (error) {
    console.error('Failed to parse top pain point:', error);
    return null;
  }
}

// ============================================================================
// HELPER: Spawn an agent and track it
// ============================================================================

async function spawnAgent(label, model, timeout, taskPrompt, agentType, thinking) {
  thinking = thinking || 'medium';

  // Write task instructions to a file (avoids shell escaping issues with long prompts)
  const taskDir = path.join(__dirname, 'tasks');
  if (!fs.existsSync(taskDir)) fs.mkdirSync(taskDir, { recursive: true });
  const taskFile = path.join(taskDir, `${label}.md`);
  const logFile = path.join(taskDir, `${label}.log`);
  fs.writeFileSync(taskFile, taskPrompt, 'utf8');

  // Unique session ID to avoid stale session conflicts
  const sessionId = `${label}-${Date.now()}`;

  // Write a runner script that openclaw can execute cleanly
  const taskFilePosix = taskFile.replace(/\\/g, '/');
  const runnerScript = path.join(taskDir, `${label}-run.sh`);
  fs.writeFileSync(runnerScript, [
    '#!/bin/bash',
    `cd "${BASE_DIR.replace(/\\/g, '/')}"`,
    `openclaw agent --local --session-id "${sessionId}" --thinking ${thinking} --timeout ${timeout} --message "Read the file at ${taskFilePosix} for your complete mission instructions. Follow them exactly. Write all output files as specified. Go." > "${logFile.replace(/\\/g, '/')}" 2>&1`,
    `echo "EXIT_CODE=$?" >> "${logFile.replace(/\\/g, '/')}"`,
  ].join('\n'), 'utf8');

  // Run the script in background via bash
  const { spawn } = require('child_process');
  const child = spawn('bash', [runnerScript.replace(/\\/g, '/')], {
    detached: true,
    stdio: 'ignore',
    cwd: BASE_DIR
  });

  child.unref();

  child.on('error', (err) => {
    console.error(`[pipeline] Agent ${label} spawn error:`, err.message);
  });

  const runId = label;

  if (agentType) {
    updateAgentStatus(agentType, {
      runId,
      status: 'running',
      startTime: new Date().toISOString(),
      label,
      task: `Pipeline: ${label}`,
      context: null
    });
  }

  console.log(`[pipeline] Spawned ${label} (PID: ${child.pid})`);
  return runId;
}

// ============================================================================
// PIPELINE STEP 1: RESEARCH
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

  const runId = await spawnAgent(`writer-${today}`, 'claude-haiku-4-5', 900, taskPrompt, 'writer', 'low');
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

    const resRunId = await spawnAgent(`tech-research-${today}`, 'claude-haiku-4-5', 600, researchTask, null, 'low');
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

  // SPAWN CODER (parallel with researcher)
  const techResearchNote = fs.existsSync(techResearchPath)
    ? `5. mvp/${today}-tech-research.md — Tech research with API docs and examples (READ THIS)`
    : `Note: Tech research may still be in progress at mvp/${today}-tech-research.md — check if it exists and use it. If not, use web_search for API docs.`;

  const coderTask = `You are the Coder agent. Your mission: build a complete, working MVP from the spec.

CRITICAL: Read these files first:
1. agents/coder/AGENT.md — Your protocol
2. mvp/${today}-spec.md — The MVP specification (follow this EXACTLY)
3. .learnings/LEARNINGS.md — Past coding insights
4. .learnings/ERRORS.md — Known issues to avoid
${techResearchNote}

Build the entire project at: builds/${today}-${slug}/

WEB APP REQUIREMENTS (MANDATORY):
- The product MUST have a public/ folder with index.html as the main interactive UI
- The server entry point MUST include: app.use(express.static(path.join(__dirname, '..', 'public'))) or equivalent
- GET / MUST serve public/index.html — a page where users DO the core action
- public/index.html must have forms, inputs, buttons — the user interacts with it to get value
- public/app.js handles frontend logic: form submissions via fetch(), displaying results, copy-to-clipboard
- public/style.css makes it look professional (dark theme, clean layout, responsive)
- If the spec says "Chrome extension" or "CLI tool" — IGNORE that and build a web app instead
  - Replace "scrape from page" → "user pastes text into a textarea"
  - Replace "browser popup" → "web page with a form"
- A non-technical user visiting the URL must immediately understand what to do and be able to use it

General requirements:
- Create EVERY file listed in the spec's File Structure section
- Include package.json with ALL dependencies (use exact versions)
- Write real, working code — not pseudocode or placeholders
- Implement all API endpoints from the spec
- Set up the database/data model as specified
- Include basic error handling (try/catch, proper HTTP status codes)
- Include a README.md with: setup instructions, how to run, how to test
- Make it runnable with: npm install && npm start

Quality:
- Clean, readable code with clear variable names
- Each file should be complete and functional
- The frontend UI must be polished and usable — not a blank page or JSON dump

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
// PIPELINE STEP 4: TEST → FIX → ITERATE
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

    // List source files for the fix agent
    let sourceFiles = [];
    try {
      const walkDir = (dir, prefix = '') => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
          if (e.name === 'node_modules' || e.name === '.git' || e.name === 'package-lock.json' || e.name === 'TEST-RESULTS.json') continue;
          const rel = prefix ? `${prefix}/${e.name}` : e.name;
          if (e.isDirectory()) walkDir(path.join(dir, e.name), rel);
          else if (/\.(js|ts|jsx|tsx|json|html|css|env)$/.test(e.name)) sourceFiles.push(rel);
        }
      };
      walkDir(buildDir);
    } catch (e) { /* ignore */ }

    const fileList = sourceFiles.map((f, i) => `${i + 1}. builds/${today}-${slug}/${f}`).join('\n');

    const fixTask = `You are the Fix Agent. The ${productName} MVP failed automated testing. Your job: read the failures, read the code, fix the bugs.

## TEST FAILURES (iteration ${iteration + 1}/${maxIterations}):
${failureDetails}

## SPEC:
Read mvp/${today}-spec.md for what the product should do.

## SOURCE FILES (read these, DO NOT read images or binary files):
${fileList}

## YOUR MISSION:
1. Read the test failures above carefully
2. Read the relevant source files to understand the bug
3. FIX the code by editing files directly
4. Focus on making the failing tests pass — don't rewrite everything
5. Common fixes: missing routes, wrong ports, bad imports, missing error handling, missing deps in package.json

SPECIAL CASES:
- If test says "No <form>, <input>, or <button>" or "GET / not HTML" or "GET / returns JSON":
  → The product is missing a web UI. Create public/index.html with a complete HTML form for the core feature.
  → Add public/style.css (professional dark theme) and public/app.js (fetch API calls, display results)
  → Add app.use(express.static('public')) to the server entry point
  → The UI must let users DO the core action — not just show stats
- If test says "External API key required" or "OpenAI API error":
  → Add a mock/fallback mode: detect placeholder API keys and return realistic sample data
  → The product must be fully testable and demo-able without any external API keys
- If test says "404 Not Found — route not connected":
  → The route exists in code but isn't mounted. Check for missing app.use() or router mounting.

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

Go.`;

  const runId = await spawnAgent(`marketing-plan-${today}`, 'claude-haiku-4-5', 900, task, 'marketing', 'low');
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

  const runId = await spawnAgent(`landing-${today}`, 'claude-haiku-4-5', 900, task, 'marketing', 'low');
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

Go.`;

  const runId = await spawnAgent(`content-${today}`, 'claude-haiku-4-5', 900, contentTask, 'content', 'low');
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
  const deployReport = path.join(buildDir, 'DEPLOY-REPORT.md');

  if (fs.existsSync(deployReport)) {
    const content = fs.readFileSync(deployReport, 'utf8');
    if (content.includes('## Live URL')) {
      dayState.deploy.status = 'complete';
      dayState.deploy.file = `builds/${today}-${slug}/DEPLOY-REPORT.md`;
      const urlMatch = content.match(/Live URL[:\s]*\n\s*(https?:\/\/[^\s]+)/i);
      if (urlMatch) dayState.deploy.liveUrl = urlMatch[1];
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
    const repoUrl = repoData.clone_url || `https://github.com/${ghUser}/${repoName}.git`;
    console.log(`[deploy] GitHub repo: ${repoUrl}`);

    // 4. Init git, add, commit, push
    const cmds = [
      `cd "${buildDir.replace(/\\/g, '/')}" && git init`,
      `cd "${buildDir.replace(/\\/g, '/')}" && git add -A`,
      `cd "${buildDir.replace(/\\/g, '/')}" && git commit -m "Initial deploy from Mamba pipeline"`,
      `cd "${buildDir.replace(/\\/g, '/')}" && git remote add origin https://${ghUser}:${ghToken}@github.com/${ghUser}/${repoName}.git`,
      `cd "${buildDir.replace(/\\/g, '/')}" && git push -u origin main || git push -u origin master`
    ];

    for (const cmd of cmds) {
      try { await execPromise(cmd); } catch (e) { console.log(`[deploy] git: ${e.message.substring(0, 100)}`); }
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
    try {
      const renderData = JSON.parse(renderRes.stdout);
      if (renderData.service && renderData.service.serviceDetails && renderData.service.serviceDetails.url) {
        liveUrl = renderData.service.serviceDetails.url;
      }
      console.log(`[deploy] Render service created: ${liveUrl}`);
    } catch (e) {
      console.log(`[deploy] Render response: ${renderRes.stdout.substring(0, 200)}`);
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
    fs.writeFileSync(deployReport, report, 'utf8');

    dayState.deploy.status = 'complete';
    dayState.deploy.liveUrl = liveUrl;
    dayState.deploy.githubRepo = `https://github.com/${ghUser}/${repoName}`;
    dayState.deploy.file = `builds/${today}-${slug}/DEPLOY-REPORT.md`;
    console.log(`[deploy] Complete: ${productName} → ${liveUrl}`);
    return 'complete';

  } catch (e) {
    console.error(`[deploy] Failed for ${today}:`, e.message);
    dayState.deploy.status = 'failed';
    return 'failed';
  }
}

// ============================================================================
// PIPELINE: SOCIAL POSTING — Auto-post to Twitter/X
// ============================================================================

let socialConfig = null;

function loadSocialConfig() {
  const configPath = path.join(CONFIG_DIR, 'social-config.json');
  if (fs.existsSync(configPath)) {
    try {
      socialConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (e) { console.log('[social] Failed to load config:', e.message); }
  }
}

async function postToTwitter(tweets) {
  if (!socialConfig || !socialConfig.twitter || !socialConfig.twitter.api_key) return [];

  const { TwitterApi } = require('twitter-api-v2');
  const client = new TwitterApi({
    appKey: socialConfig.twitter.api_key,
    appSecret: socialConfig.twitter.api_secret,
    accessToken: socialConfig.twitter.access_token,
    accessSecret: socialConfig.twitter.access_token_secret
  });

  const rw = client.readWrite;
  const posted = [];

  let lastTweetId = null;
  for (const tweet of tweets) {
    try {
      const params = { text: tweet.substring(0, 280) };
      if (lastTweetId) params.reply = { in_reply_to_tweet_id: lastTweetId };

      const result = await rw.v2.tweet(params);
      lastTweetId = result.data.id;
      posted.push({ text: tweet.substring(0, 50), id: result.data.id, url: `https://x.com/i/status/${result.data.id}` });

      // Delay between tweets to avoid rate limits
      await new Promise(r => setTimeout(r, 2000));
    } catch (e) {
      console.error(`[twitter] Failed to post tweet:`, e.message);
      posted.push({ text: tweet.substring(0, 50), error: e.message });
    }
  }

  return posted;
}

function parseTwitterThreads(content) {
  // Parse twitter-threads.md into arrays of tweets
  const threads = [];
  const threadBlocks = content.split(/#{2,3}\s+(Thread|thread)\s*\d*/i);

  // Simple split: each section between --- or ## headers is a thread
  const sections = content.split(/\n---\n|\n#{2}\s/);
  for (const section of sections) {
    const tweets = section
      .split(/\n(?=\d+[.)\s]|\n(?=[A-Z🔥💡🧵🚀]))/g)
      .map(t => t.replace(/^\d+[.)]\s*/, '').trim())
      .filter(t => t.length > 10 && t.length < 300);
    if (tweets.length >= 3) threads.push(tweets);
  }

  return threads;
}

function parseContentSchedule(contentDir) {
  const planFile = path.join(contentDir, 'CONTENT-PLAN.md');
  if (!fs.existsSync(planFile)) return [];

  const content = fs.readFileSync(planFile, 'utf8');
  const schedule = [];

  // Try standard 7-column format first: | Day | Date | Time | Platform | Type | File | Section |
  const lines = content.split('\n');
  let inTable = false;
  for (const line of lines) {
    if (line.includes('| Day') && line.includes('Platform')) { inTable = true; continue; }
    if (inTable && line.startsWith('|---')) continue;
    if (inTable && line.startsWith('|')) {
      const cells = line.split('|').map(c => c.trim()).filter(c => c);
      if (cells.length >= 7) {
        schedule.push({
          day: parseInt(cells[0]) || 1,
          date: cells[1],
          time: cells[2],
          platform: cells[3].toLowerCase(),
          type: cells[4].toLowerCase(),
          file: cells[5],
          section: cells[6],
          posted: false
        });
      }
    } else if (inTable && !line.startsWith('|')) {
      inTable = false;
    }
  }

  if (schedule.length > 0) return schedule;

  // Fallback: parse flexible format (content agent writes varied table formats)
  // Look for Day headers like "### Day 1 (Tuesday)" and tables under them
  const dayRegex = /###\s*Day\s*(\d+)\s*\((\w+)\)/g;
  let dayMatch;
  const dayBlocks = [];
  while ((dayMatch = dayRegex.exec(content)) !== null) {
    dayBlocks.push({ day: parseInt(dayMatch[1]), label: dayMatch[2], startIdx: dayMatch.index });
  }

  // Get the product start date from the directory name
  const dirName = path.basename(contentDir.replace(/[\/\\]content$/, ''));
  const dateMatch = dirName.match(/^(\d{4}-\d{2}-\d{2})/);
  const startDate = dateMatch ? new Date(dateMatch[1] + 'T12:00:00') : new Date();

  for (let i = 0; i < dayBlocks.length; i++) {
    const block = dayBlocks[i];
    const endIdx = (i + 1 < dayBlocks.length) ? dayBlocks[i + 1].startIdx : content.length;
    const blockText = content.substring(block.startIdx, endIdx);

    // Calculate actual date for this day
    const postDate = new Date(startDate);
    postDate.setDate(postDate.getDate() + block.day - 1);
    const dateStr = postDate.toISOString().split('T')[0];

    // Parse table rows in this block: | Time | Platform | Content | Notes |
    const tableLines = blockText.split('\n').filter(l => l.startsWith('|') && !l.includes('---') && !l.includes('Time'));
    for (const tl of tableLines) {
      const cells = tl.split('|').map(c => c.trim()).filter(c => c);
      if (cells.length < 2) continue;

      // Extract time (strip AM/PM/ET), platform, content ref
      const timeStr = cells[0].replace(/\s*(AM|PM|ET)\s*/gi, m => m.toUpperCase().trim() === 'ET' ? '' : m).trim();
      const timeMatch = timeStr.match(/(\d{1,2}):?(\d{2})?\s*(AM|PM)?/i);
      let hour = timeMatch ? parseInt(timeMatch[1]) : 9;
      const min = timeMatch && timeMatch[2] ? timeMatch[2] : '00';
      if (timeMatch && timeMatch[3] && timeMatch[3].toUpperCase() === 'PM' && hour < 12) hour += 12;
      if (timeMatch && timeMatch[3] && timeMatch[3].toUpperCase() === 'AM' && hour === 12) hour = 0;
      const time24 = `${String(hour).padStart(2, '0')}:${min}`;

      const platformRaw = cells[1].toLowerCase();
      let platform = 'twitter';
      if (platformRaw.includes('twitter') || platformRaw.includes('/x')) platform = 'twitter';
      else if (platformRaw.includes('reddit')) platform = 'reddit';
      else if (platformRaw.includes('linkedin')) platform = 'linkedin';
      else if (platformRaw.includes('hacker')) platform = 'hackernews';
      else if (platformRaw.includes('monitor') || platformRaw.includes('-')) continue; // skip non-posting rows

      const contentRef = cells.length > 2 ? cells[2] : '';

      // Map content references to files and sections
      let file = 'twitter-threads.md';
      let section = '';
      let type = 'tweet';

      if (platform === 'twitter') {
        file = 'twitter-threads.md';
        // Match "Thread 1", "Launch Thread", etc
        const threadMatch = contentRef.match(/Thread\s*(\d+)/i);
        if (threadMatch) {
          section = `Thread ${threadMatch[1]}`;
          type = 'thread';
        } else if (contentRef.toLowerCase().includes('thread')) {
          section = 'Thread 1';
          type = 'thread';
        } else {
          section = contentRef.replace(/\*\*/g, '').trim();
          type = 'tweet';
        }
      } else if (platform === 'reddit') {
        file = 'reddit-posts.md';
        const postMatch = contentRef.match(/Post\s*(\d+)/i);
        if (postMatch) section = `Post ${postMatch[1]}`;
        else section = contentRef.replace(/\*\*/g, '').trim();
        type = 'post';
      } else if (platform === 'linkedin') {
        file = 'linkedin-post.md';
        section = 'linkedin';
        type = 'post';
      } else if (platform === 'hackernews') {
        file = 'hacker-news.md';
        section = 'show-hn';
        type = 'post';
      }

      // Create a unique section ID for tracking
      const sectionId = `day${block.day}-${platform}-${section}`.replace(/\s+/g, '-').toLowerCase();

      schedule.push({
        day: block.day,
        date: dateStr,
        time: time24,
        platform,
        type,
        file,
        section: sectionId,
        contentRef: contentRef.replace(/\*\*/g, '').trim(),
        posted: false
      });
    }
  }

  return schedule;
}

function getPostContent(contentDir, fileName, sectionName, contentRef) {
  const filePath = path.join(contentDir, fileName);
  if (!fs.existsSync(filePath)) {
    // Try alternate filenames
    const alts = ['twitter-threads.md', 'twitter-posts.md', 'reddit-posts.md', 'linkedin-post.md', 'linkedin-posts.md', 'hacker-news.md', 'hackernews-post.md'];
    for (const alt of alts) {
      const altPath = path.join(contentDir, alt);
      if (fs.existsSync(altPath) && alt.includes(fileName.split('-')[0])) {
        return getPostContent(contentDir, alt, sectionName, contentRef);
      }
    }
    return null;
  }

  const content = fs.readFileSync(filePath, 'utf8');

  // Try exact section match first
  const sectionRegex = new RegExp(`## ${sectionName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
  const match = content.match(sectionRegex);
  if (match) return match[1].trim();

  // Try matching by contentRef (e.g., "Launch Thread (Thread 1)")
  if (contentRef) {
    // Extract key terms from contentRef
    const threadNum = contentRef.match(/Thread\s*(\d+)/i);
    const postNum = contentRef.match(/Post\s*(\d+)/i);

    if (threadNum) {
      const regex = new RegExp(`## (?:Thread\\s*${threadNum[1]}[^\\n]*)\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
      const m = content.match(regex);
      if (m) return m[1].trim();
    }
    if (postNum) {
      const regex = new RegExp(`## (?:Post\\s*${postNum[1]}[^\\n]*)\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
      const m = content.match(regex);
      if (m) return m[1].trim();
    }

    // Try matching key words from contentRef
    const keywords = contentRef.replace(/[()]/g, '').split(/\s+/).filter(w => w.length > 3);
    for (const kw of keywords) {
      const regex = new RegExp(`## [^\\n]*${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n]*\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
      const m = content.match(regex);
      if (m) return m[1].trim();
    }
  }

  // Try matching by section ID parts (e.g., "day1-twitter-thread-1" → "Thread 1")
  const parts = sectionName.replace(/^day\d+-\w+-/, '');
  if (parts) {
    const regex = new RegExp(`## [^\\n]*${parts.replace(/-/g, '\\s*')}[^\\n]*\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
    const m = content.match(regex);
    if (m) return m[1].trim();
  }

  // Final fallback: return first section for single-content files (linkedin, hackernews)
  const firstSection = content.match(/## [^\n]+\n([\s\S]*?)(?=\n## |$)/);
  if (firstSection && (fileName.includes('linkedin') || fileName.includes('hacker'))) {
    return firstSection[1].trim();
  }

  return null;
}

async function checkAndPostSocial(date, state) {
  const dayState = getPipelineDayState(state, date);
  const slug = dayState.slug;
  if (!slug) return 'skip';

  const productDir = path.join(BASE_DIR, 'products', `${date}-${slug}`);
  const contentDir = path.join(productDir, 'content');
  const socialReport = path.join(contentDir, 'SOCIAL-REPORT.md');

  // Social posting is ongoing — not a one-shot step
  // It reads the schedule and posts what's due NOW
  loadSocialConfig();
  if (!socialConfig) {
    dayState.socialPost.status = 'complete';
    return 'complete';
  }

  // Parse the content schedule
  const schedule = parseContentSchedule(contentDir);
  if (schedule.length === 0) {
    // No schedule yet — try old-style content files
    const twitterFile = path.join(contentDir, 'twitter-posts.md');
    if (!fs.existsSync(twitterFile) && !fs.existsSync(path.join(contentDir, 'twitter-threads.md'))) {
      return 'skip';
    }
    // Mark as active — will post when schedule appears
    dayState.socialPost.status = 'active';
    return 'active';
  }

  // Load previously posted items
  if (!dayState.socialPost.posted) dayState.socialPost.posted = [];
  dayState.socialPost.status = 'active';

  const now = new Date();
  const productName = dayState.topProduct || slug;
  let newPosts = [];

  for (const item of schedule) {
    // Skip if already posted
    if (dayState.socialPost.posted.includes(item.section)) continue;

    // Check if this item is due (date + time <= now)
    const scheduledDate = new Date(`${item.date}T${item.time}:00`);
    if (isNaN(scheduledDate.getTime()) || scheduledDate > now) continue;

    // Get the content for this post
    const postContent = getPostContent(contentDir, item.file, item.section, item.contentRef);
    if (!postContent) {
      console.log(`[social] No content found for ${item.section} in ${item.file} (ref: ${item.contentRef || 'none'})`);
      continue;
    }

    console.log(`[social] Posting ${item.platform}/${item.section} for ${productName}`);

    if (item.platform === 'twitter' && socialConfig.twitter && socialConfig.twitter.api_key) {
      try {
        if (item.type === 'thread') {
          // Split content into tweets — handle various formats:
          // "**Tweet 1 (Hook):**", "Tweet 1:", "1.", "1)"
          const tweets = postContent
            .split(/\n+(?=\*{0,2}Tweet\s*\d|\d+[.)]\s)/)
            .map(t => t.replace(/^\*{0,2}Tweet\s*\d+\s*(?:\([^)]*\))?:?\*{0,2}\s*/i, '').replace(/^---\s*$/gm, '').trim())
            .filter(t => t.length > 10 && !t.startsWith('|') && !t.startsWith('#'));
          const results = await postToTwitter(tweets.length > 0 ? tweets : [postContent.substring(0, 280)]);
          newPosts.push({ platform: 'twitter', section: item.section, type: 'thread', urls: results.filter(r => r.url).map(r => r.url) });
        } else {
          // Single tweet
          const results = await postToTwitter([postContent.substring(0, 280)]);
          newPosts.push({ platform: 'twitter', section: item.section, type: 'tweet', urls: results.filter(r => r.url).map(r => r.url) });
        }
        dayState.socialPost.posted.push(item.section);
      } catch (e) {
        console.error(`[social] Twitter ${item.section} failed:`, e.message);
        newPosts.push({ platform: 'twitter', section: item.section, error: e.message });
      }
    }

    // Add delays between posts
    await new Promise(r => setTimeout(r, 5000));
  }

  // Update social report with all posted items
  if (newPosts.length > 0 || !fs.existsSync(socialReport)) {
    let report = `# Social Media Report: ${productName}\n\n`;
    report += `**Last updated:** ${now.toISOString()}\n`;
    report += `**Posts scheduled:** ${schedule.length}\n`;
    report += `**Posts completed:** ${dayState.socialPost.posted.length}\n\n`;

    for (const post of newPosts) {
      report += `## ${post.platform} — ${post.section}\n`;
      if (post.urls && post.urls.length > 0) {
        post.urls.forEach(u => { report += `- ${u}\n`; });
      } else if (post.error) {
        report += `- Failed: ${post.error}\n`;
      }
      report += '\n';
    }

    // Append to existing report
    if (fs.existsSync(socialReport)) {
      const existing = fs.readFileSync(socialReport, 'utf8');
      fs.writeFileSync(socialReport, existing + '\n' + report, 'utf8');
    } else {
      fs.writeFileSync(socialReport, report, 'utf8');
    }
  }

  // Check if all scheduled posts are done
  const allPosted = schedule.every(s => dayState.socialPost.posted.includes(s.section));
  if (allPosted) {
    dayState.socialPost.status = 'complete';
    console.log(`[social] All ${schedule.length} posts complete for ${productName}`);
  }

  dayState.socialPost.file = `products/${date}-${slug}/content/SOCIAL-REPORT.md`;
  return dayState.socialPost.status;
}

// ============================================================================
// TIMEOUT & RETRY HANDLING
// ============================================================================

function checkForTimeouts(today, state) {
  const dayState = state[today];
  if (!dayState) return;

  const timeouts = {
    research: 1200000,     // 20 min
    spec: 1200000,         // 20 min
    techResearch: 900000,  // 15 min
    build: 2400000,        // 40 min
    debug: 1800000,        // 30 min
    marketingPlan: 900000,  // 15 min
    landingPage: 900000,   // 15 min
    content: 900000,       // 15 min
    deploy: 1200000,       // 20 min
    iterate: 1800000       // 30 min
  };
  const maxRetries = 2;

  for (const [step, config] of Object.entries(dayState)) {
    if (config.status === 'running' && config.startTime) {
      const elapsed = Date.now() - new Date(config.startTime).getTime();
      if (elapsed > (timeouts[step] || 1800000)) {
        config.retries = (config.retries || 0) + 1;
        if (config.retries > maxRetries) {
          config.status = 'failed';
          console.error(`[pipeline] ${step} FAILED after ${maxRetries} retries on ${today}`);
        } else {
          config.status = 'pending';
          console.warn(`[pipeline] ${step} timed out on ${today}, retry ${config.retries}/${maxRetries}`);
        }
      }
    }
  }
}

// ============================================================================
// UNIFIED PIPELINE CHECK — runs every 10 minutes
// New order: Research → [Approve] → Marketing → Landing Page → Content →
//            Monitor → [Gate: signups] → Spec → Build → Debug →
//            [Approve] → Deploy → Iterate
// ============================================================================

async function runPipelineForDate(date, state) {
  const dayState = getPipelineDayState(state, date);
  if (dayState.skipped) return;

  // === PHASE 1: RESEARCH (auto, daily) ===
  await checkAndSpawnResearch(date, state);

  if (dayState.research.status !== 'complete') return;

  // Extract top pain point info
  if (!dayState.topScore) {
    const researchPath = path.join(BASE_DIR, 'research', `${date}-pain-points.md`);
    const topPP = parseTopPainPoint(researchPath);
    if (topPP) {
      dayState.topScore = topPP.score;
      dayState.topProduct = topPP.productName;
      dayState.slug = topPP.slug;
    }
  }

  // === CHECKPOINT 1: Approve idea ===
  if (!dayState.approved) {
    if (dayState.topScore && dayState.topScore < 7) {
      dayState.skipped = true;
      dayState.skipReason = `Score too low (${dayState.topScore}/10)`;
      console.log(`[pipeline] ${date}: Auto-skipped — ${dayState.skipReason}`);
    }
    return; // Wait for user to approve
  }

  // === PHASE 2: VALIDATE (cheap — marketing, landing page, content) ===
  await checkAndSpawnMarketing(date, state);
  if (dayState.marketingPlan.status !== 'complete') return;

  await checkAndSpawnLandingPage(date, state);
  if (dayState.landingPage.status !== 'complete') return;

  await checkAndSpawnContent(date, state);
  if (dayState.content.status !== 'complete') return;

  // === SOCIAL POSTING (ongoing — posts on schedule, doesn't block pipeline) ===
  await checkAndPostSocial(date, state);

  // === SIGNUP GATE: Wait for threshold (runs in parallel with social posting) ===
  if (dayState.monitor.status !== 'gate_passed') {
    // Check signup count
    const signups = dayState.monitor.signups || 0;
    const threshold = dayState.monitor.threshold || 50;

    if (signups >= threshold) {
      dayState.monitor.status = 'gate_passed';
      console.log(`[pipeline] ${date}: GATE PASSED — ${signups} signups (threshold: ${threshold})`);
    } else if (dayState.monitor.forceBuild) {
      dayState.monitor.status = 'gate_passed';
      console.log(`[pipeline] ${date}: GATE FORCED by user`);
    } else {
      dayState.monitor.status = 'waiting';
      return; // Wait for signups
    }
  }

  // === PHASE 3: BUILD (expensive — only after validation) ===
  await checkAndSpawnSpec(date, state);
  if (dayState.spec.status !== 'complete') return;

  await checkAndSpawnBuildAndResearch(date, state);
  if (dayState.build.status !== 'complete') return;

  await checkAndSpawnDebug(date, state);
  if (dayState.debug.status !== 'complete') return;

  // === CHECKPOINT 2: Review product before deploying ===
  if (!dayState.approvedForDeploy) return;

  // === PHASE 4: DEPLOY ===
  await checkAndSpawnDeploy(date, state);
  if (dayState.deploy.status !== 'complete') return;

  // === PHASE 5: ITERATE (continuous improvement) ===
  await checkAndSpawnIterate(date, state);
}

// ============================================================================
// PHASE 5: CONTINUOUS IMPROVEMENT — Review → Improve → Test → Redeploy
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

  // --- STATE: pending / review_next → spawn review agent ---
  if (iter.status === 'pending' || iter.status === 'review_next') {
    if (iter.iteration >= maxIterations) {
      iter.status = 'complete';
      iter.reason = `Completed ${maxIterations} improvement iterations`;
      console.log(`[iterate] ${today}: Complete after ${maxIterations} iterations`);
      return 'complete';
    }

    // Clean up old review report so we get a fresh one
    try { fs.unlinkSync(reviewReport); } catch (e) {}

    // List source files
    let sourceFiles = [];
    try {
      const walkDir = (dir, prefix = '') => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
          if (['node_modules', '.git', 'package-lock.json', 'TEST-RESULTS.json'].includes(e.name)) continue;
          const rel = prefix ? `${prefix}/${e.name}` : e.name;
          if (e.isDirectory()) walkDir(path.join(dir, e.name), rel);
          else if (/\.(js|ts|jsx|tsx|json|html|css|env|md)$/.test(e.name)) sourceFiles.push(rel);
        }
      };
      walkDir(buildDir);
    } catch (e) {}
    const fileList = sourceFiles.map(f => `- builds/${today}-${slug}/${f}`).join('\n');

    const changelogContent = fs.existsSync(changelog) ? fs.readFileSync(changelog, 'utf8') : 'No changes yet.';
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

  // --- STATE: reviewing → check for review output ---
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
    console.log(`[iterate] ${today}: ${toFix.length} improvements found, fixing all at once`);

    // Spawn improve agent
    let sourceFiles = [];
    try {
      const walkDir = (dir, prefix = '') => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
          if (['node_modules', '.git', 'package-lock.json', 'TEST-RESULTS.json', 'REVIEW-REPORT.md'].includes(e.name)) continue;
          const rel = prefix ? `${prefix}/${e.name}` : e.name;
          if (e.isDirectory()) walkDir(path.join(dir, e.name), rel);
          else if (/\.(js|ts|jsx|tsx|json|html|css|env)$/.test(e.name)) sourceFiles.push(rel);
        }
      };
      walkDir(buildDir);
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

  // --- STATE: improving → check if done, then test ---
  if (iter.status === 'improving') {
    // Check if agent finished by looking at the log
    const logFile = path.join(__dirname, 'tasks', `improver-${today}-${iter.iteration + 1}.log`);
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
        try { execSync('git checkout .', { cwd: buildDir, stdio: 'ignore' }); } catch (e2) {}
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

      let sourceFiles = [];
      try {
        const walkDir = (dir, prefix = '') => {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const e of entries) {
            if (['node_modules', '.git', 'package-lock.json'].includes(e.name)) continue;
            const rel = prefix ? `${prefix}/${e.name}` : e.name;
            if (e.isDirectory()) walkDir(path.join(dir, e.name), rel);
            else if (/\.(js|ts|jsx|tsx|json|html|css|env)$/.test(e.name)) sourceFiles.push(rel);
          }
        };
        walkDir(buildDir);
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

  // --- STATE: redeploying → git push ---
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

async function checkPipeline() {
  const today = new Date().toISOString().split('T')[0];
  const hour = new Date().getHours();
  lastPipelineCheck = new Date().toISOString();

  if (hour < 6 || hour > 22) return;

  const state = loadPipelineState();

  // Run pipeline for today
  await runPipelineForDate(today, state);

  // Also advance past days that aren't complete
  for (const pastDate of Object.keys(state)) {
    if (pastDate === today) continue;
    if (state[pastDate].skipped) continue;
    const iterSt = state[pastDate].iterate ? state[pastDate].iterate.status : 'pending';
    if (state[pastDate].deploy && state[pastDate].deploy.status === 'complete'
        && (iterSt === 'complete' || iterSt === 'paused')) continue;
    if (!state[pastDate].approved) continue;
    await runPipelineForDate(pastDate, state);
  }

  // Check for timed-out agents
  checkForTimeouts(today, state);

  savePipelineState(state);

  // Log summary
  const dayState = state[today];
  if (dayState) {
    const steps = ['research', 'marketingPlan', 'landingPage', 'content', 'monitor', 'spec', 'build', 'debug', 'deploy', 'iterate'];
    const statuses = steps.map(s => `${s.replace('Plan','').substring(0,4)}:${(dayState[s] || {}).status || '?'}`).join(' ');
    const anyActive = steps.some(s => dayState[s] && dayState[s].status === 'running');
    if (anyActive) console.log(`[pipeline] ${today}: ${statuses}`);
  }
}

// ============================================================================

app.get('/favicon.ico', (req, res) => res.status(204).end());
app.use(express.static(path.join(__dirname, 'public')));

// Serve builds and products directories for browser viewing
app.use('/builds', express.static(path.join(BASE_DIR, 'builds')));
app.use('/products', express.static(path.join(BASE_DIR, 'products')));

// ============================================================================
// PRODUCT LAUNCHER — Start/stop built products on unique ports
// ============================================================================

const runningBuilds = {};
let nextPort = 3001;

app.post('/api/builds/:dir/start', express.json(), (req, res) => {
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

app.post('/api/builds/:dir/stop', express.json(), (req, res) => {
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

app.get('/api/builds/:dir/run-status', (req, res) => {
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

// API: Get Mamba status
app.get('/api/status', (req, res) => {
  try {
    const missionPath = path.join(BASE_DIR, 'MAMBA-MISSION.md');
    const soulPath = path.join(BASE_DIR, 'SOUL.md');
    const exists = fs.existsSync(missionPath) && fs.existsSync(soulPath);
    
    const today = new Date().toISOString().split('T')[0];
    const pipelineState = loadPipelineState();
    const dayPipeline = pipelineState[today] || null;

    res.json({
      status: 'online',
      lastCheck: new Date().toISOString(),
      exists: exists,
      message: exists ? 'Mamba is operational' : 'Mamba configuration missing',
      pipeline: dayPipeline,
      lastPipelineCheck: lastPipelineCheck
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
    
    // Count errors - skip template section (everything before first --- separator after templates)
    if (fs.existsSync(errorsPath)) {
      const content = fs.readFileSync(errorsPath, 'utf8');
      // Find where actual entries start (after template format section)
      const parts = content.split(/^---$/m);
      const actualContent = parts.length > 1 ? parts.slice(-1)[0] : '';

      errors.total = (actualContent.match(/##\s+\[ERR-\d{8}-/g) || []).length;
      errors.pending = (actualContent.match(/Status\*\*:\s*pending/g) || []).length;
      errors.critical = (actualContent.match(/Priority\*\*:\s*critical/g) || []).length;
      errors.high = (actualContent.match(/Priority\*\*:\s*high/g) || []).length;
    }

    // Count learnings - skip template section (everything before first --- separator after templates)
    if (fs.existsSync(learningsPath)) {
      const content = fs.readFileSync(learningsPath, 'utf8');
      // Find where actual entries start (after template format section)
      const parts = content.split(/^---$/m);
      const actualContent = parts.length > 1 ? parts.slice(-1)[0] : '';

      learnings.total = (actualContent.match(/##\s+\[LRN-\d{8}-/g) || []).length;
      learnings.pending = (actualContent.match(/Status\*\*:\s*pending/g) || []).length;
      learnings.resolved = (actualContent.match(/Status\*\*:\s*resolved/g) || []).length;
      learnings.promoted = (actualContent.match(/Status\*\*:\s*promoted/g) || []).length;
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

// API: Get market research reports
app.get('/api/research', (req, res) => {
  try {
    const researchDir = path.join(BASE_DIR, 'research');
    if (!fs.existsSync(researchDir)) {
      return res.json({ reports: [], count: 0 });
    }

    const files = fs.readdirSync(researchDir)
      .filter(f => f.match(/^\d{4}-\d{2}-\d{2}-pain-points\.md$/))
      .sort()
      .reverse();

    const reports = files.map(file => {
      const content = fs.readFileSync(path.join(researchDir, file), 'utf8');
      const date = file.replace('-pain-points.md', '');

      // Parse executive summary
      const summaryMatch = content.match(/## Executive Summary\n([\s\S]*?)(?=\n---)/);
      const summary = summaryMatch ? summaryMatch[1].trim() : '';

      // Parse top recommendation
      const topRecMatch = content.match(/## Top Recommendation\n([\s\S]*?)$/);
      const topRecommendation = topRecMatch ? topRecMatch[1].trim() : '';

      // Parse individual pain points
      const painPoints = [];
      const ppRegex = /## Pain Point #(\d+):\s*(.+)\n\*\*Score:\s*([\d.]+)\/10\*\*/g;
      let match;
      while ((match = ppRegex.exec(content)) !== null) {
        const num = match[1];
        const name = match[2].trim();
        const score = parseFloat(match[3]);

        // Extract the problem description for this pain point
        const ppStart = match.index;
        const nextPP = content.indexOf('## Pain Point #' + (parseInt(num) + 1), ppStart + 1);
        const ppEnd = nextPP !== -1 ? nextPP : content.indexOf('\n## Research Meta', ppStart);
        const ppBlock = content.substring(ppStart, ppEnd !== -1 ? ppEnd : undefined);

        // Get "The Problem" section
        const problemMatch = ppBlock.match(/### The Problem\n([\s\S]*?)(?=\n### )/);
        const problem = problemMatch ? problemMatch[1].trim() : '';

        // Get market info
        const marketMatch = ppBlock.match(/### Market\n([\s\S]*?)(?=\n### )/);
        const market = marketMatch ? marketMatch[1].trim() : '';

        // Get AI solution
        const solutionMatch = ppBlock.match(/### AI Agent Solution\n([\s\S]*?)(?=\n### )/);
        const solution = solutionMatch ? solutionMatch[1].trim() : '';

        // Get recommended next step
        const nextStepMatch = ppBlock.match(/### Recommended Next Step\n([\s\S]*?)(?=\n---|$)/);
        const nextStep = nextStepMatch ? nextStepMatch[1].trim() : '';

        painPoints.push({
          rank: parseInt(num),
          name,
          score,
          problem,
          market,
          solution,
          nextStep
        });
      }

      return {
        date,
        file,
        summary,
        topRecommendation,
        painPoints,
        count: painPoints.length
      };
    });

    res.json({ reports, count: reports.length });
  } catch (error) {
    res.json({ error: error.message, reports: [], count: 0 });
  }
});

// API: Get full research report content
app.get('/api/research/:date', (req, res) => {
  try {
    const filePath = path.join(BASE_DIR, 'research', `${req.params.date}-pain-points.md`);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Report not found' });
    }
    const content = fs.readFileSync(filePath, 'utf8');
    res.json({ date: req.params.date, content });
  } catch (error) {
    res.json({ error: error.message });
  }
});

// API: Get pipeline status
app.get('/api/pipeline', (req, res) => {
  try {
    const state = loadPipelineState();
    const today = new Date().toISOString().split('T')[0];
    res.json({
      today: state[today] || null,
      date: today,
      allDays: Object.keys(state).sort().reverse(),
      lastCheck: lastPipelineCheck
    });
  } catch (error) {
    res.json({ error: error.message });
  }
});

app.get('/api/pipeline/:date', (req, res) => {
  try {
    const state = loadPipelineState();
    res.json(state[req.params.date] || null);
  } catch (error) {
    res.json({ error: error.message });
  }
});

// API: Approve a day's research to proceed with building
app.post('/api/pipeline/:date/approve', express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) {
      return res.status(404).json({ error: 'No pipeline for this date' });
    }
    state[date].approved = true;
    state[date].approvedAt = new Date().toISOString();
    state[date].skipped = false;
    savePipelineState(state);
    console.log(`[pipeline] ${date} APPROVED by user — build will start on next check`);
    res.json({ approved: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Skip a day's pipeline (don't build)
app.post('/api/pipeline/:date/skip', express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) {
      return res.status(404).json({ error: 'No pipeline for this date' });
    }
    state[date].skipped = true;
    state[date].skipReason = 'Skipped by user';
    savePipelineState(state);
    console.log(`[pipeline] ${date} SKIPPED by user`);
    res.json({ skipped: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Approve product for deployment (checkpoint 2)
app.post('/api/pipeline/:date/approve-deploy', express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    state[date].approvedForDeploy = true;
    state[date].approvedForDeployAt = new Date().toISOString();
    savePipelineState(state);
    console.log(`[pipeline] ${date} APPROVED FOR DEPLOY by user`);
    res.json({ approved: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Force build (override signup gate)
app.post('/api/pipeline/:date/force-build', express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!state[date].monitor) state[date].monitor = { status: 'pending', signups: 0, threshold: 50 };
    state[date].monitor.forceBuild = true;
    savePipelineState(state);
    console.log(`[pipeline] ${date} FORCE BUILD by user`);
    res.json({ forced: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Submit user feedback for a product
app.post('/api/pipeline/:date/feedback', express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    const { feedback } = req.body;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!feedback) return res.status(400).json({ error: 'feedback field required' });

    const slug = state[date].slug || (state[date].spec ? state[date].spec.slug : null);
    if (!slug) return res.status(400).json({ error: 'No product slug' });

    const feedbackFile = path.join(BASE_DIR, 'builds', `${date}-${slug}`, 'FEEDBACK.md');
    const existing = fs.existsSync(feedbackFile) ? fs.readFileSync(feedbackFile, 'utf8') : `# User Feedback: ${state[date].topProduct || slug}\n\n`;
    const entry = `## Feedback — ${new Date().toISOString()}\n${feedback}\n\n`;
    fs.writeFileSync(feedbackFile, existing + entry);

    console.log(`[feedback] ${date}: User feedback received (${feedback.slice(0, 50)}...)`);
    res.json({ saved: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Pause iteration
app.post('/api/pipeline/:date/iterate-pause', express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!state[date].iterate) state[date].iterate = { status: 'pending', iteration: 0 };
    state[date].iterate.status = 'paused';
    savePipelineState(state);
    console.log(`[iterate] ${date}: Paused by user`);
    res.json({ paused: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Resume iteration
app.post('/api/pipeline/:date/iterate-resume', express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!state[date].iterate) state[date].iterate = { status: 'pending', iteration: 0 };
    state[date].iterate.status = 'review_next';
    savePipelineState(state);
    console.log(`[iterate] ${date}: Resumed by user`);
    res.json({ resumed: true, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Manually trigger social posting for a date
app.post('/api/pipeline/:date/post-now', express.json(), async (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    const dayState = getPipelineDayState(state, date);
    if (!dayState.slug) return res.status(400).json({ error: 'No product slug' });

    // Reset posted array if force flag
    if (req.body && req.body.force) {
      dayState.socialPost.posted = [];
      dayState.socialPost.status = 'active';
    }

    const result = await checkAndPostSocial(date, state);
    savePipelineState(state);
    res.json({ result, posted: dayState.socialPost.posted, status: dayState.socialPost.status });
  } catch (error) {
    console.error('[social] Manual post error:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// API: Update signup count (for monitoring)
app.post('/api/pipeline/:date/signups', express.json(), (req, res) => {
  try {
    const state = loadPipelineState();
    const date = req.params.date;
    if (!state[date]) return res.status(404).json({ error: 'No pipeline for this date' });
    if (!state[date].monitor) state[date].monitor = { status: 'pending', signups: 0, threshold: 50 };
    state[date].monitor.signups = req.body.count || 0;
    savePipelineState(state);
    res.json({ signups: state[date].monitor.signups, date });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================================================
// WAITLIST — Collects signups, feeds the pipeline gate
// ============================================================================

const WAITLIST_DIR = path.join(BASE_DIR, 'products', 'waitlists');

// Accept waitlist signups (POST from landing pages)
app.post('/api/waitlist/:slug', express.json(), express.urlencoded({ extended: true }), async (req, res) => {
  try {
    const slug = req.params.slug;
    const email = req.body.email;
    const source = req.headers.referer || 'direct';

    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email required' });
    }

    // 1. Save to JSON file (always — this is the backup)
    if (!fs.existsSync(WAITLIST_DIR)) fs.mkdirSync(WAITLIST_DIR, { recursive: true });
    const waitlistFile = path.join(WAITLIST_DIR, `${slug}.json`);

    let waitlist = [];
    if (fs.existsSync(waitlistFile)) {
      waitlist = JSON.parse(fs.readFileSync(waitlistFile, 'utf8'));
    }

    // Dedup
    if (waitlist.some(w => w.email === email)) {
      const referer = req.headers.referer || '';
      const thankYou = referer.replace('index.html', 'thank-you.html').replace(/\/$/, '/thank-you.html');
      return res.redirect(thankYou || '/waitlist-thanks.html');
    }

    waitlist.push({ email, date: new Date().toISOString(), source });
    fs.writeFileSync(waitlistFile, JSON.stringify(waitlist, null, 2), 'utf8');

    // 2. Save to Google Sheet (if configured)
    const productName = slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    appendToSheet(email, productName, source).catch(() => {});

    // 3. Send confirmation email (if configured)
    sendConfirmationEmail(email, productName).catch(() => {});

    // 4. Update pipeline monitor signup count
    const state = loadPipelineState();
    for (const [date, dayState] of Object.entries(state)) {
      if (dayState.slug && slug.includes(dayState.slug)) {
        if (!dayState.monitor) dayState.monitor = { status: 'pending', signups: 0, threshold: 50 };
        dayState.monitor.signups = waitlist.length;
        console.log(`[waitlist] ${slug}: ${waitlist.length} signups (${email})`);
      }
    }
    savePipelineState(state);

    // 5. Redirect to thank you page
    const referer = req.headers.referer || '';
    const thankYou = referer.replace('index.html', 'thank-you.html').replace(/\/$/, '/thank-you.html');
    res.redirect(thankYou || '/waitlist-thanks.html');
  } catch (error) {
    console.error('Waitlist error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get waitlist signups
app.get('/api/waitlist/:slug', (req, res) => {
  try {
    const waitlistFile = path.join(WAITLIST_DIR, `${req.params.slug}.json`);
    if (!fs.existsSync(waitlistFile)) {
      return res.json({ emails: [], count: 0 });
    }
    const waitlist = JSON.parse(fs.readFileSync(waitlistFile, 'utf8'));
    res.json({ emails: waitlist, count: waitlist.length });
  } catch (error) {
    res.json({ error: error.message, count: 0 });
  }
});

// Simple thank you fallback page
app.get('/waitlist-thanks.html', (req, res) => {
  res.send(`<!DOCTYPE html><html><head><title>Thanks!</title><style>body{font-family:sans-serif;background:#0a0a1a;color:#e0e0e0;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;}div{text-align:center;}h1{color:#00ff88;}</style></head><body><div><h1>You're on the list!</h1><p>We'll notify you when we launch.</p></div></body></html>`);
});

// API: Get parsed agent activity (natural language stream)
app.get('/api/agents/:label/activity', (req, res) => {
  try {
    const logFile = path.join(__dirname, 'tasks', `${req.params.label}.log`);
    if (!fs.existsSync(logFile)) {
      return res.json({ activities: [], done: false });
    }

    const content = fs.readFileSync(logFile, 'utf8');
    const lines = content.split('\n').filter(l => l.trim());
    const activities = [];

    for (const line of lines) {
      const l = line.trim();
      if (!l) continue;

      if (l.includes('[tools] web_search')) {
        activities.push({ type: 'search', text: 'Searching the web...' });
      } else if (l.includes('[tools] web_fetch')) {
        activities.push({ type: 'fetch', text: 'Reading a webpage...' });
      } else if (l.match(/Reading\s+(file|`)/i) || l.match(/read.*\.(md|js|json|ts|txt)/i)) {
        const fm = l.match(/[`"]?([^\s`"]+\.\w{1,5})[`"]?/);
        activities.push({ type: 'read', text: `Reading ${fm ? fm[1].split('/').pop() : 'file'}...` });
      } else if (l.match(/Writ(ing|e|ten)\s/i) || l.match(/Creat(ing|ed)\s.*\.\w/i)) {
        const fm = l.match(/[`"]?([^\s`"]+\.\w{1,5})[`"]?/);
        activities.push({ type: 'write', text: `Writing ${fm ? fm[1].split('/').pop() : 'file'}...` });
      } else if (l.match(/^#{1,3}\s+/) && !l.startsWith('###')) {
        const heading = l.replace(/^#+\s*/, '').replace(/\*\*/g, '');
        if (heading.length > 5 && heading.length < 80) {
          activities.push({ type: 'section', text: heading });
        }
      } else if (l.includes('EXIT_CODE=0')) {
        activities.push({ type: 'done', text: 'Finished successfully.' });
      } else if (l.includes('EXIT_CODE=')) {
        activities.push({ type: 'error', text: 'Agent exited with errors.' });
      } else if (l.includes('npm install') || l.includes('npm start')) {
        activities.push({ type: 'command', text: `Running ${l.substring(0, 50)}...` });
      } else if (l.match(/^(Bug|Fix|Error|Issue)/i)) {
        activities.push({ type: 'debug', text: l.substring(0, 80) });
      } else if (l.length > 15 && l.length < 120 && !l.startsWith('[') && !l.startsWith('{') && !l.startsWith('|')) {
        activities.push({ type: 'status', text: l.substring(0, 100) });
      }
    }

    // Deduplicate consecutive identical
    const deduped = [];
    for (const a of activities) {
      if (deduped.length === 0 || deduped[deduped.length - 1].text !== a.text) {
        deduped.push(a);
      }
    }

    const done = content.includes('EXIT_CODE=');
    res.json({ activities: deduped.slice(-10), done, total: deduped.length });
  } catch (error) {
    res.json({ activities: [], done: false, error: error.message });
  }
});

// API: Get agent log (live output from pipeline agents)
app.get('/api/logs/:label', (req, res) => {
  try {
    const logFile = path.join(__dirname, 'tasks', `${req.params.label}.log`);
    if (!fs.existsSync(logFile)) {
      return res.json({ log: '', exists: false });
    }
    const content = fs.readFileSync(logFile, 'utf8');
    res.json({ log: content, exists: true, size: content.length });
  } catch (error) {
    res.json({ error: error.message });
  }
});

// API: List files in a build directory
app.get('/api/builds/:dir', (req, res) => {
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

// API: Read a file from a build
app.get('/api/builds/:dir/file', (req, res) => {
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

// API: Read the MVP spec
// API: Get content (social media posts) across all pipeline days
app.get('/api/content', (req, res) => {
  try {
    const state = loadPipelineState();
    const builds = [];

    const contentFiles = [
      { name: 'twitter-threads.md', label: 'Twitter/X' },
      { name: 'reddit-posts.md', label: 'Reddit' },
      { name: 'linkedin-post.md', label: 'LinkedIn' },
      { name: 'hacker-news.md', label: 'Hacker News' },
      { name: 'CONTENT-PLAN.md', label: 'Content Plan' }
    ];

    for (const date of Object.keys(state).sort().reverse()) {
      const day = state[date];
      const slug = day.spec ? day.spec.slug : null;
      if (!slug) continue;

      const contentDir = path.join(BASE_DIR, 'builds', `${date}-${slug}`, 'content');
      if (!fs.existsSync(contentDir)) continue;

      const files = [];
      for (const cf of contentFiles) {
        const filePath = path.join(contentDir, cf.name);
        if (fs.existsSync(filePath)) {
          files.push({
            name: cf.name,
            label: cf.label,
            content: fs.readFileSync(filePath, 'utf8')
          });
        }
      }

      if (files.length === 0) continue;

      builds.push({
        date,
        productName: day.spec.productName || slug,
        files
      });
    }

    res.json({ builds });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Get marketing plans/reports across all pipeline days
app.get('/api/marketing-plans', (req, res) => {
  try {
    const state = loadPipelineState();
    const plans = [];

    for (const date of Object.keys(state).sort().reverse()) {
      const day = state[date];
      const slug = day.spec ? day.spec.slug : null;
      if (!slug) continue;

      const reportPath = path.join(BASE_DIR, 'builds', `${date}-${slug}`, 'marketing', 'MARKETING-REPORT.md');
      if (!fs.existsSync(reportPath)) continue;

      const raw = fs.readFileSync(reportPath, 'utf8');
      const productName = day.spec.productName || slug;

      // Parse sections from the marketing report
      const targetAudience = extractSection(raw, 'Target Audience');
      const messaging = extractSection(raw, 'Key Messaging');
      const channelsRaw = extractSection(raw, 'Launch Channels');
      const validation = extractSection(raw, 'Validation Criteria');
      const summary = extractSection(raw, 'Validation Summary');

      // Parse channels into array
      const channels = channelsRaw
        ? channelsRaw.split('\n').filter(l => /^\d+\./.test(l.trim())).map(l => l.trim().replace(/^\d+\.\s*/, ''))
        : [];

      // Check if landing page exists
      const landingPath = path.join(BASE_DIR, 'builds', `${date}-${slug}`, 'marketing', 'index.html');
      const landingPageUrl = fs.existsSync(landingPath) ? `/builds/${date}-${slug}/marketing/index.html` : null;

      plans.push({ date, productName, targetAudience, messaging, channels, validation, summary, landingPageUrl, raw });
    }

    res.json({ plans });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Helper: extract a markdown section by heading name
function extractSection(md, heading) {
  const regex = new RegExp(`##\\s+${heading.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}\\s*\\n([\\s\\S]*?)(?=\\n##\\s|$)`);
  const match = md.match(regex);
  return match ? match[1].trim() : '';
}

app.get('/api/spec/:date', (req, res) => {
  try {
    const specPath = path.join(BASE_DIR, 'mvp', `${req.params.date}-spec.md`);
    if (!fs.existsSync(specPath)) {
      return res.status(404).json({ error: 'Spec not found' });
    }
    const content = fs.readFileSync(specPath, 'utf8');
    res.json({ content, date: req.params.date });
  } catch (error) {
    res.json({ error: error.message });
  }
});

// API: Get active agents status
app.get('/api/agents', (req, res) => {
  try {
    res.json({
      agents: activeAgents,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Spawn a sub-agent (debugger, coder, or researcher)
app.post('/api/spawn/:type', express.json(), async (req, res) => {
  const { type } = req.params;
  const { task, context } = req.body;

  // Validate agent type
  if (!['debugger', 'coder', 'researcher', 'writer', 'marketing', 'content'].includes(type)) {
    return res.status(400).json({ error: 'Invalid agent type' });
  }

  // Check if agent already running
  if (activeAgents[type] && activeAgents[type].status === 'running') {
    return res.status(409).json({
      error: `${type} agent already running`,
      agent: activeAgents[type]
    });
  }

  // Validate task description
  if (!task || task.trim().length === 0) {
    return res.status(400).json({ error: 'Task description is required' });
  }

  try {
    // Build spawn command for OpenClaw CLI
    // Format: openclaw sessions_spawn --task "description" --type [debugger|coder|researcher] --context "optional context"

    let spawnCommand = `sessions_spawn --task "${task.replace(/"/g, '\\"')}" --type ${type}`;
    if (context && context.trim().length > 0) {
      spawnCommand += ` --context "${context.replace(/"/g, '\\"')}"`;
    }

    console.log(`Spawning ${type} agent with command:`, spawnCommand);

    const result = await executeOpenClaw(spawnCommand);

    if (!result.success) {
      // Try alternative spawn method using generic Task tool
      console.warn(`sessions_spawn failed, trying alternative spawn method`);

      // Alternative: Use generic task spawn
      const altCommand = `spawn_task --type ${type} --description "${task.replace(/"/g, '\\"')}"`;
      const altResult = await executeOpenClaw(altCommand);

      if (!altResult.success) {
        throw new Error(`Failed to spawn agent: ${result.error || altResult.error}`);
      }
    }

    const output = result.output || '';
    console.log(`Spawn output:`, output);

    // Extract session ID/run ID from output (pattern may vary)
    let runId = `${type}-${Date.now()}`;
    const idMatch = output.match(/([a-f0-9-]{36}|run-\d+|session-\d+)/i);
    if (idMatch) {
      runId = idMatch[1];
    }

    // Update agent status
    const agentData = {
      runId,
      status: 'running',
      startTime: new Date().toISOString(),
      label: type,
      task: task.substring(0, 100), // Truncate to 100 chars for display
      context: context ? context.substring(0, 50) : null
    };

    updateAgentStatus(type, agentData);

    res.json({
      success: true,
      agent: agentData,
      message: `${type} agent spawned successfully`
    });

  } catch (error) {
    console.error(`Error spawning ${type}:`, error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// API: Get transcript of agent session
app.get('/api/agents/:type/transcript', async (req, res) => {
  const { type } = req.params;
  const agent = activeAgents[type];

  if (!agent || !agent.runId) {
    return res.status(404).json({ error: `${type} agent not found or never spawned` });
  }

  try {
    const result = await executeOpenClaw(`sessions_history ${agent.runId}`);

    if (!result.success) {
      throw new Error(result.error);
    }

    res.json({
      type,
      runId: agent.runId,
      transcript: result.output
    });

  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Stop a running agent
app.post('/api/agents/:type/stop', express.json(), async (req, res) => {
  const { type } = req.params;
  const agent = activeAgents[type];

  if (!agent || !agent.runId) {
    return res.status(404).json({ error: `${type} agent not found` });
  }

  try {
    const result = await executeOpenClaw(`sessions_stop ${agent.runId}`);

    if (!result.success) {
      throw new Error(result.error);
    }

    // Update status
    agent.status = 'stopped';
    agent.endTime = new Date().toISOString();
    updateAgentStatus(type, agent);

    res.json({
      success: true,
      agent,
      message: `${type} agent stopped`
    });

  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Initialize integrations + load state on startup
initEmailAndSheets();
loadAgentState();

// Run full pipeline check on startup
checkPipeline()
  .then(() => console.log('[startup] Pipeline check complete'))
  .catch(err => console.error('[startup] Pipeline check failed:', err.message));

// Check pipeline every 10 minutes for fast handoffs
setInterval(() => {
  checkPipeline().catch(err => console.error('[scheduler] Pipeline check failed:', err.message));
}, 3 * 60 * 1000);

app.listen(PORT, () => {
  console.log(`Mamba Dashboard running at http://localhost:${PORT}`);
  console.log(`Pipeline: enabled (checks every 10 min, 6AM-10PM)`);
  console.log(`  Research → Spec → Build+Research → Debug (fully autonomous)`);
  console.log(`API endpoints:`);
  console.log(`  GET  /api/status - System status`);
  console.log(`  GET  /api/pipeline - Pipeline progress`);
  console.log(`  GET  /api/research - Market research reports`);
  console.log(`  GET  /api/agents - Agent statuses`);
  console.log(`  POST /api/spawn/:type - Spawn agent (debugger, coder, researcher, writer)`);
});
