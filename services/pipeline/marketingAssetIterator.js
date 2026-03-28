/**
 * Marketing Asset Iterator — Closes the loop between marketing intelligence and asset improvements.
 * Three loops: landing page optimization, ad copy iteration, A/B test winner application.
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { spawnAgent } = require('../agents/agentService');
const { loadPipelineState, savePipelineState, getPipelineDayState } = require('./pipelineState');

const MAX_ITERATIONS = 5;
const MIN_HOURS_LANDING = 24;
const MIN_HOURS_ADCOPY = 48;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function safeReadFile(filePath) {
  try { if (fs.existsSync(filePath)) return fs.readFileSync(filePath, 'utf8'); } catch (e) { /* ignore */ }
  return null;
}

function safeReadJson(filePath) {
  try { if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch (e) { /* ignore */ }
  return null;
}

function hoursSince(isoDate) {
  if (!isoDate) return Infinity;
  return (Date.now() - new Date(isoDate).getTime()) / (1000 * 60 * 60);
}

function ensureMarketingIterationState(dayState) {
  if (!dayState.marketingIteration) {
    dayState.marketingIteration = {
      landing: { status: 'pending', iteration: 0, lastIteratedAt: null },
      adCopy: { status: 'pending', iteration: 0, lastIteratedAt: null },
      abApply: { status: 'pending', lastAppliedAt: null, appliedTests: [] }
    };
  }
  return dayState.marketingIteration;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function validateLandingPage(htmlPath, slug) {
  const html = safeReadFile(htmlPath);
  if (!html) return { valid: false, errors: ['File not found'] };

  const errors = [];
  if (!html.includes(`/api/waitlist/${slug}`)) errors.push('Form action missing');
  if (!html.includes('<form')) errors.push('Form element missing');
  if (!html.match(/<html[\s>]/i)) errors.push('HTML root missing');
  if (!html.includes('</html>')) errors.push('HTML closing tag missing');

  const openForms = (html.match(/<form/gi) || []).length;
  const closeForms = (html.match(/<\/form>/gi) || []).length;
  if (openForms !== closeForms) errors.push('Unbalanced form tags');

  return { valid: errors.length === 0, errors };
}

function parseLandingIssues(reportPath) {
  const content = safeReadFile(reportPath);
  if (!content) return [];

  const issues = [];
  // Extract issues section
  const issuesMatch = content.match(/## (?:Issues|Problems|Areas for Improvement)[^\n]*\n([\s\S]*?)(?=\n## |$)/i);
  if (issuesMatch) {
    const lines = issuesMatch[1].split('\n').filter(l => l.startsWith('- ') || l.startsWith('* '));
    for (const line of lines) {
      issues.push(line.replace(/^[-*]\s*/, '').trim());
    }
  }

  // Extract recommendations section
  const recsMatch = content.match(/## (?:Recommendations|Suggested|Actions|Fixes)[^\n]*\n([\s\S]*?)(?=\n## |$)/i);
  if (recsMatch) {
    const lines = recsMatch[1].split('\n').filter(l => l.startsWith('- ') || l.startsWith('* '));
    for (const line of lines) {
      const text = line.replace(/^[-*]\s*/, '').trim();
      if (!issues.includes(text)) issues.push(text);
    }
  }

  // Also grab key metrics that indicate problems
  const metricPatterns = [
    /conversion rate[:\s]*(\d+\.?\d*)%/i,
    /bounce rate[:\s]*(\d+\.?\d*)%/i,
    /scroll depth[:\s]*(\d+\.?\d*)%/i
  ];
  for (const pattern of metricPatterns) {
    const match = content.match(pattern);
    if (match) {
      const value = parseFloat(match[1]);
      if (pattern.source.includes('conversion') && value < 3) issues.push(`Low conversion rate: ${value}%`);
      if (pattern.source.includes('bounce') && value > 70) issues.push(`High bounce rate: ${value}%`);
      if (pattern.source.includes('scroll') && value < 40) issues.push(`Low scroll depth: ${value}%`);
    }
  }

  return issues;
}

function backupFile(filePath, version) {
  if (fs.existsSync(filePath)) {
    fs.copyFileSync(filePath, filePath + `.bak-v${version}`);
  }
}

function restoreBackup(filePath, version) {
  const backup = filePath + `.bak-v${version}`;
  if (fs.existsSync(backup)) {
    fs.copyFileSync(backup, filePath);
    return true;
  }
  return false;
}

function appendChangelog(landingDir, entry) {
  const logPath = path.join(landingDir, 'MARKETING-CHANGELOG.md');
  const existing = safeReadFile(logPath) || '# Marketing Asset Changelog\n\n';
  const newEntry = `## ${entry.type} v${entry.version} — ${new Date().toISOString().split('T')[0]}\n**Loop:** ${entry.loop}\n**Changes:** ${entry.changes}\n**Status:** ${entry.status}\n\n`;
  fs.writeFileSync(logPath, existing + newEntry, 'utf8');
}

// ---------------------------------------------------------------------------
// Loop 1: Landing Page Iteration
// ---------------------------------------------------------------------------

async function iterateLandingPage(date, slug, state) {
  const dayState = getPipelineDayState(state, date);
  const mktIter = ensureMarketingIterationState(dayState);
  const landing = mktIter.landing;

  // Guards
  if (landing.status === 'running') return 'running';
  if (landing.iteration >= MAX_ITERATIONS) return 'max_reached';
  if (hoursSince(landing.lastIteratedAt) < MIN_HOURS_LANDING) return 'too_soon';

  // Skip if product iteration is active (avoid concurrent edits)
  if (dayState.iterate && ['improving', 'redeploying', 'running'].includes(dayState.iterate.status)) return 'product_iterating';

  const landingDir = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'landing');
  const indexPath = path.join(landingDir, 'index.html');
  const stylePath = path.join(landingDir, 'style.css');
  const reportPath = path.join(landingDir, 'OPTIMIZATION-REPORT.md');

  if (!fs.existsSync(indexPath)) return 'no_landing';

  // Check if there are issues to fix
  const issues = parseLandingIssues(reportPath);
  if (issues.length === 0) return 'no_issues';

  // Get intelligence
  let playbook = '';
  try {
    const { getMarketingPlaybook } = require('./marketingIntelligence');
    playbook = getMarketingPlaybook();
    // Extract just landing page section
    const lpMatch = playbook.match(/## Landing Page Best Practices\n([\s\S]*?)(?=\n## |$)/);
    if (lpMatch) playbook = lpMatch[1].trim();
  } catch (e) { /* ignore */ }

  let abResults = '';
  try {
    const { getTestResultsSummary } = require('./abTestManager');
    abResults = getTestResultsSummary(slug);
  } catch (e) { /* ignore */ }

  const version = landing.iteration + 1;

  // Backup
  backupFile(indexPath, version);
  backupFile(stylePath, version);

  const task = `You are the Landing Page Optimizer. Make SURGICAL edits to an existing landing page to fix specific issues.

## PRODUCT: ${dayState.topProduct || slug}
## ITERATION: v${version}

Read these files:
1. products/${date}-${slug}/landing/index.html — Current landing page HTML
2. products/${date}-${slug}/landing/style.css — Current styles

## ISSUES TO FIX (from analytics data):
${issues.map((iss, i) => `${i + 1}. ${iss}`).join('\n')}

${playbook ? `## CURRENT BEST PRACTICES:\n${playbook}\n` : ''}
${abResults ? `## A/B TEST RESULTS:\n${abResults}\n` : ''}

## YOUR MISSION:
Make TARGETED edits to fix the issues listed above. Prioritize the most impactful changes.

## RULES:
1. Make TARGETED edits — do NOT regenerate the page from scratch
2. Keep the form action="/api/waitlist/${slug}" EXACTLY as-is
3. Keep ALL data-ab attributes intact
4. Keep ALL tracking/analytics script tags (anything with telemetry, __MAMBA, gtag, fbq)
5. Only modify products/${date}-${slug}/landing/index.html and products/${date}-${slug}/landing/style.css
6. DO NOT run shell commands
7. Focus on the top 2-3 highest-impact changes

Go.`;

  const runId = await spawnAgent(
    `mkt-landing-${date}-v${version}`,
    'claude-haiku-4-5',
    600,
    task,
    'marketing',
    'low'
  );

  if (runId) {
    landing.status = 'running';
    landing.iteration = version;
    landing.runId = runId;
    savePipelineState(state);
    console.log(`[mkt-iter] Landing page iteration v${version} spawned for ${slug}`);
  }

  return runId ? 'spawned' : 'failed';
}

/**
 * Check completion of a running landing page iteration and validate.
 */
function checkLandingIterationCompletion(date, slug, state) {
  const dayState = getPipelineDayState(state, date);
  const mktIter = ensureMarketingIterationState(dayState);
  const landing = mktIter.landing;

  if (landing.status !== 'running' || !landing.runId) return;

  // Check if agent completed (log file has EXIT_CODE=)
  const logFile = path.join(BASE_DIR, 'dashboard', 'tasks', `${landing.runId}.log`);
  if (!fs.existsSync(logFile)) return;
  const logContent = safeReadFile(logFile);
  if (!logContent || !logContent.includes('EXIT_CODE=')) return;

  // Agent complete — validate the result
  const landingDir = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'landing');
  const indexPath = path.join(landingDir, 'index.html');
  const { valid, errors } = validateLandingPage(indexPath, slug);

  if (!valid) {
    console.error(`[mkt-iter] Landing v${landing.iteration} validation FAILED for ${slug}:`, errors);
    restoreBackup(indexPath, landing.iteration);
    restoreBackup(path.join(landingDir, 'style.css'), landing.iteration);
    landing.status = 'reverted';
    appendChangelog(landingDir, { type: 'Landing', version: landing.iteration, loop: 'Landing Page', changes: 'Reverted — validation failed: ' + errors.join(', '), status: 'Reverted' });
  } else {
    landing.status = 'complete';
    landing.lastIteratedAt = new Date().toISOString();
    console.log(`[mkt-iter] Landing v${landing.iteration} applied for ${slug}`);
    appendChangelog(landingDir, { type: 'Landing', version: landing.iteration, loop: 'Landing Page', changes: 'Agent edits applied + validated', status: 'Applied' });
  }

  savePipelineState(state);
}

// ---------------------------------------------------------------------------
// Loop 2: Ad Copy Iteration
// ---------------------------------------------------------------------------

async function iterateAdCopy(date, slug, state) {
  const dayState = getPipelineDayState(state, date);
  const mktIter = ensureMarketingIterationState(dayState);
  const adCopy = mktIter.adCopy;

  // Guards
  if (adCopy.status === 'running') return 'running';
  if (adCopy.iteration >= MAX_ITERATIONS) return 'max_reached';
  if (hoursSince(adCopy.lastIteratedAt) < MIN_HOURS_ADCOPY) return 'too_soon';

  // Need winning messages to iterate against
  const messageBank = safeReadJson(path.join(BASE_DIR, 'knowledge', 'winning-messages.json'));
  if (!messageBank || (!messageBank.hooks || messageBank.hooks.length === 0)) return 'no_messages';

  let channelIntel = '';
  try {
    const { getChannelIntelligence } = require('./channelScoring');
    channelIntel = getChannelIntelligence();
  } catch (e) { /* ignore */ }

  let messageIntel = '';
  try {
    const { getMessageIntelligence } = require('./messageBank');
    messageIntel = getMessageIntelligence();
  } catch (e) { /* ignore */ }

  const version = adCopy.iteration + 1;
  const contentDir = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content');

  const task = `You are the Ad Copy Optimizer. Update ad copy using proven winning patterns.

## PRODUCT: ${dayState.topProduct || slug}
## ITERATION: v${version}

Read these files (if they exist):
1. products/${date}-${slug}/MARKETING-PLAN.md — Current messaging strategy
2. products/${date}-${slug}/content/AD-COPY.md — Current ad copy (if exists)
3. products/${date}-${slug}/content/twitter-threads.md — Current social copy
4. products/${date}-${slug}/content/reddit-posts.md — Current social copy

${messageIntel ? `## WINNING MESSAGE PATTERNS (from real engagement data):\n${messageIntel}\n` : ''}
${channelIntel ? `## CHANNEL PERFORMANCE:\n${channelIntel}\n` : ''}

## YOUR MISSION:
Create or update products/${date}-${slug}/content/AD-COPY.md with:

1. **5 headline variants** — ranked by similarity to winning hooks above
2. **3 CTA variants** — based on winning CTA patterns
3. **Google Ads copy** — 3 headlines (30ch max), 2 descriptions (90ch max)
4. **Facebook Ads copy** — primary text (125ch), headline (40ch), description (30ch)
5. **LinkedIn Ads copy** — intro (150ch), headline (70ch)

For each variant, note which winning pattern inspired it.
Mark the best variant as ACTIVE.
Include version: v${version}

Go.`;

  const runId = await spawnAgent(
    `mkt-adcopy-${date}-v${version}`,
    'claude-haiku-4-5',
    300,
    task,
    'content',
    'low'
  );

  if (runId) {
    adCopy.status = 'running';
    adCopy.iteration = version;
    adCopy.runId = runId;
    savePipelineState(state);
    console.log(`[mkt-iter] Ad copy iteration v${version} spawned for ${slug}`);
  }

  return runId ? 'spawned' : 'failed';
}

function checkAdCopyCompletion(date, slug, state) {
  const dayState = getPipelineDayState(state, date);
  const mktIter = ensureMarketingIterationState(dayState);
  const adCopy = mktIter.adCopy;

  if (adCopy.status !== 'running' || !adCopy.runId) return;

  const logFile = path.join(BASE_DIR, 'dashboard', 'tasks', `${adCopy.runId}.log`);
  if (!fs.existsSync(logFile)) return;
  const logContent = safeReadFile(logFile);
  if (!logContent || !logContent.includes('EXIT_CODE=')) return;

  adCopy.status = 'complete';
  adCopy.lastIteratedAt = new Date().toISOString();
  console.log(`[mkt-iter] Ad copy v${adCopy.iteration} complete for ${slug}`);
  savePipelineState(state);
}

// ---------------------------------------------------------------------------
// Loop 3: A/B Test Winner Application (synchronous, no agent)
// ---------------------------------------------------------------------------

function applyABTestWinners(date, slug, state) {
  const dayState = getPipelineDayState(state, date);
  const mktIter = ensureMarketingIterationState(dayState);
  const abState = mktIter.abApply;

  let tests;
  try {
    const { getCompletedTestsForSlug } = require('./abTestManager');
    tests = getCompletedTestsForSlug(slug);
  } catch (e) { return 'no_ab_module'; }

  if (!tests || tests.length === 0) return 'no_tests';

  // Filter to unapplied winners
  const unapplied = tests.filter(t => !abState.appliedTests.includes(t.id || t.variable));
  if (unapplied.length === 0) return 'all_applied';

  const landingDir = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'landing');
  const indexPath = path.join(landingDir, 'index.html');
  if (!fs.existsSync(indexPath)) return 'no_landing';

  let html = fs.readFileSync(indexPath, 'utf8');
  const originalHtml = html;
  let applied = 0;

  const varToAbKey = { hook: 'headline', cta: 'cta_text', angle: 'subheadline' };

  for (const test of unapplied) {
    const abKey = varToAbKey[test.variable] || test.variable;
    const winnerText = test.winner;
    if (!winnerText) continue;

    // Try data-ab attribute match first
    const abRegex = new RegExp(`(data-ab="${abKey}"[^>]*>)([\\s\\S]*?)(</)`, 'i');
    let matched = false;

    if (abRegex.test(html)) {
      html = html.replace(abRegex, `$1${winnerText}$3`);
      matched = true;
    }

    // Fallback: match by element role
    if (!matched) {
      if (abKey === 'headline' && html.includes('<h1')) {
        html = html.replace(/(<h1[^>]*>)([\s\S]*?)(<\/h1>)/i, `$1${winnerText}$3`);
        matched = true;
      } else if (abKey === 'cta_text') {
        // Match the primary CTA button
        html = html.replace(/(class="[^"]*cta[^"]*"[^>]*>)([\s\S]*?)(<\/)/i, `$1${winnerText}$3`);
        matched = true;
      } else if (abKey === 'subheadline') {
        html = html.replace(/(class="[^"]*subheadline[^"]*"[^>]*>)([\s\S]*?)(<\/)/i, `$1${winnerText}$3`);
        matched = true;
      }
    }

    if (matched) {
      applied++;
      abState.appliedTests.push(test.id || test.variable);
      console.log(`[mkt-iter] Applied A/B winner "${winnerText}" for ${test.variable} on ${slug}`);
    }
  }

  if (applied > 0 && html !== originalHtml) {
    // Backup
    const backupPath = indexPath + `.bak-ab-${Date.now()}`;
    fs.writeFileSync(backupPath, originalHtml, 'utf8');

    // Validate
    fs.writeFileSync(indexPath, html, 'utf8');
    const { valid, errors } = validateLandingPage(indexPath, slug);

    if (!valid) {
      fs.writeFileSync(indexPath, originalHtml, 'utf8');
      console.error(`[mkt-iter] A/B application broke HTML for ${slug}, reverted:`, errors);
      return 'reverted';
    }

    abState.lastAppliedAt = new Date().toISOString();
    appendChangelog(landingDir, { type: 'A/B', version: applied, loop: 'A/B Winner', changes: `Applied ${applied} test winner(s)`, status: 'Applied' });
    savePipelineState(state);
  }

  return applied > 0 ? 'applied' : 'no_match';
}

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

async function checkAndIterateMarketingAssets(date, state) {
  const dayState = getPipelineDayState(state, date);
  if (!dayState.slug) return;
  if (!dayState.landingPage || dayState.landingPage.status !== 'complete') return;
  if (dayState.funnelStage === 'graveyard' || dayState.funnelStage === 'research') return;

  const slug = dayState.slug;

  // Check completion of running iterations first
  checkLandingIterationCompletion(date, slug, state);
  checkAdCopyCompletion(date, slug, state);

  // Run loops sequentially (avoid concurrent edits to same files)
  await iterateLandingPage(date, slug, state);
  await iterateAdCopy(date, slug, state);
  applyABTestWinners(date, slug, state);
}

/**
 * Daily sweep — iterate marketing assets for all active products.
 */
async function ensureMarketingIterations() {
  const state = loadPipelineState();
  let processed = 0;

  for (const [date, dayState] of Object.entries(state)) {
    if (!dayState || !dayState.slug) continue;
    if (!dayState.landingPage || dayState.landingPage.status !== 'complete') continue;
    if (dayState.funnelStage === 'graveyard') continue;

    try {
      await checkAndIterateMarketingAssets(date, state);
      processed++;
    } catch (e) {
      console.error(`[mkt-iter] Failed for ${date}:`, e.message);
    }
  }

  savePipelineState(state);
  console.log(`[mkt-iter] Sweep complete: ${processed} products checked`);
  return processed;
}

module.exports = {
  checkAndIterateMarketingAssets,
  ensureMarketingIterations,
  iterateLandingPage,
  iterateAdCopy,
  applyABTestWinners,
  validateLandingPage,
  parseLandingIssues
};
