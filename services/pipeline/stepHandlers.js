const fs = require('fs');
const path = require('path');
const { exec, execSync } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

const { BASE_DIR, TASKS_DIR } = require('../../shared/config');
const { walkDir } = require('../../shared/fsUtils');
const { parseTopPainPoint, parseResearchBrief, generateProductBrief } = require('../../shared/parseUtils');
const { spawnAgent } = require('../agents/agentService');
const { updateAgentStatus } = require('../agents/agentState');
const { getPipelineDayState, savePipelineState } = require('./pipelineState');
const { getEmailConfig } = require('../integrations/emailService');
const { createSubscriptionProduct } = require('../integrations/stripeService');
const { validateFactoryCompliance } = require('./factoryCompliance');
const { getFeedbackSummary } = require('../feedback/feedbackStore');
const { loadChannelScores } = require('./channelScoring');

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
}

function escapeJsSingleQuoted(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function applyScaffoldPlaceholders(buildDir, replacements) {
  const files = walkDir(buildDir, ['.html', '.js', '.css', '.json', '.md', '.example', '.env']);
  for (const file of files) {
    try {
      const original = fs.readFileSync(file, 'utf8');
      let next = original;
      for (const [token, value] of Object.entries(replacements)) {
        next = next.split(token).join(value);
      }
      if (next !== original) {
        fs.writeFileSync(file, next, 'utf8');
      }
    } catch (e) {
      console.warn(`[pipeline] Failed applying scaffold placeholders to ${file}: ${e.message}`);
    }
  }
}

function safeWriteJson(filePath, data) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function persistBillingMeta(today, slug, dayState, billingMeta) {
  if (!slug || !billingMeta) return;
  dayState.billing = {
    ...(dayState.billing || {}),
    ...billingMeta,
    updatedAt: new Date().toISOString()
  };

  const targets = [
    path.join(BASE_DIR, 'builds', `${today}-${slug}`, 'BILLING-META.json'),
    path.join(BASE_DIR, 'products', `${today}-${slug}`, 'BILLING-META.json')
  ];

  for (const file of targets) {
    try {
      safeWriteJson(file, dayState.billing);
    } catch (e) {}
  }

  const deployMetaPath = path.join(BASE_DIR, 'builds', `${today}-${slug}`, 'DEPLOY-META.json');
  if (fs.existsSync(deployMetaPath)) {
    try {
      const deployMeta = JSON.parse(fs.readFileSync(deployMetaPath, 'utf8'));
      deployMeta.billing = {
        ...(deployMeta.billing || {}),
        ...dayState.billing
      };
      safeWriteJson(deployMetaPath, deployMeta);
    } catch (e) {}
  }
}

function inferMonthlyPriceFromBrief(today, slug) {
  const briefPath = path.join(BASE_DIR, 'products', `${today}-${slug}`, 'PRODUCT-BRIEF.md');
  if (!fs.existsSync(briefPath)) return 99;

  try {
    const content = fs.readFileSync(briefPath, 'utf8');
    const match = content.match(/\*\*Price Range:\*\*\s*\$?(\d+)(?:\s*[-–]\s*\$?(\d+))?/i);
    if (!match) return 99;
    const low = parseInt(match[1], 10);
    const high = match[2] ? parseInt(match[2], 10) : low;
    if (!Number.isFinite(low) || low <= 0) return 99;
    if (!Number.isFinite(high) || high <= low) return low;
    return low;
  } catch (e) {
    return 99;
  }
}

async function ensureBillingForProduct(today, slug, productName, dayState) {
  if (!slug) return dayState.billing || null;
  if (dayState.billing && dayState.billing.stripeProductId && dayState.billing.stripePriceId) {
    return dayState.billing;
  }

  const inferredPrice = inferMonthlyPriceFromBrief(today, slug);
  const description = `${productName} subscription created by the Mamba product factory.`;
  const created = await createSubscriptionProduct(
    productName,
    description,
    Math.round(inferredPrice * 100),
    { source: 'mamba-pipeline', productSlug: slug }
  );

  if (!created) return dayState.billing || null;

  const billingMeta = {
    slug,
    stripeProductId: created.product.id,
    stripePriceId: created.price.id,
    monthlyPrice: inferredPrice,
    currency: created.price.currency || 'usd',
    source: 'mamba-pipeline',
    createdAt: new Date().toISOString()
  };
  persistBillingMeta(today, slug, dayState, billingMeta);
  console.log(`[billing] Created Stripe billing for ${slug}: ${created.product.id} / ${created.price.id}`);
  return dayState.billing;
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
  const billingSection = payload.billing ? `
## Billing
- Stripe product: ${payload.billing.stripeProductId || 'n/a'}
- Stripe price: ${payload.billing.stripePriceId || 'n/a'}
- Monthly price: ${payload.billing.monthlyPrice ? `$${payload.billing.monthlyPrice}/mo` : 'n/a'}
` : '';
  fs.writeFileSync(report, `# Deploy Report: ${productName}

## Platform
Render (Web Service)

## Live URL
${payload.liveUrl}

## GitHub Repo
${payload.githubRepo}

## Status
${payload.statusText}
${billingSection}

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
const { matchFixPattern, recordSuccessfulFix, recordFailedFix, getFixHistory, isStuck: isFixStuck } = require('./fixMemory');

function loadSupportRequestsForSlug(slug) {
  const supportDir = path.join(BASE_DIR, 'dashboard', 'support');
  if (!slug || !fs.existsSync(supportDir)) return [];
  try {
    return fs.readdirSync(supportDir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        try {
          return JSON.parse(fs.readFileSync(path.join(supportDir, name), 'utf8'));
        } catch (e) {
          return null;
        }
      })
      .filter((entry) => entry && entry.slug === slug);
  } catch (e) {
    return [];
  }
}

function buildPostLaunchContext(dayState, slug) {
  const feedbackSummary = getFeedbackSummary(slug);
  const supportRequests = loadSupportRequestsForSlug(slug);
  const channelScores = loadChannelScores();
  const relatedChannels = (channelScores.channels || []).filter((channel) =>
    Array.isArray(channel.products) && channel.products.includes(slug)
  );
  const topChannels = relatedChannels
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, 3)
    .map((channel) => `- ${channel.platform} ${channel.contentType}: score ${channel.score}, conv ${channel.conversionRate}%`)
    .join('\n') || '- No meaningful channel traction yet';

  const unansweredSupport = supportRequests.filter((entry) => entry.status !== 'answered').length;
  const bugCount = (feedbackSummary.byCategory && ((feedbackSummary.byCategory.bug || 0) + (feedbackSummary.byCategory.error || 0))) || 0;
  const featureCount = (feedbackSummary.byCategory && (feedbackSummary.byCategory.feature_request || 0)) || 0;

  const blockers = [];
  if (unansweredSupport > 0) blockers.push(`${unansweredSupport} unanswered support requests`);
  if (bugCount > 0) blockers.push(`${bugCount} bug/error feedback items`);
  if (featureCount > 0) blockers.push(`${featureCount} feature requests`);
  if (relatedChannels.length === 0) blockers.push('weak distribution traction');
  const priorityRecommendation = dayState.iterate && dayState.iterate.priorityRecommendation
    ? dayState.iterate.priorityRecommendation
    : 'Monitor signals and improve the core experience based on real user friction.';
  const priorityReasons = dayState.iterate && Array.isArray(dayState.iterate.priorityReasons)
    ? dayState.iterate.priorityReasons
    : [];
  const priorityScore = dayState.iterate && typeof dayState.iterate.priorityScore === 'number'
    ? dayState.iterate.priorityScore
    : 0;
  const priorityActionClass = dayState.iterate && dayState.iterate.priorityActionClass
    ? dayState.iterate.priorityActionClass
    : 'core_experience';
  const actionGuidanceMap = {
    billing_recovery: 'Prefer fixes that reduce payment friction, clarify upgrade value, improve billing messaging, and make paid-state recovery obvious.',
    retention_recovery: 'Prefer fixes that help past-due or at-risk customers succeed again: reduce friction after login, clarify next steps, and stabilize the core paid workflow.',
    churn_prevention: 'Prefer fixes that address cancellation causes: weak onboarding, poor activation, unclear value, or frustrating repeat pain points.',
    revenue_protection: 'Prefer fixes that protect existing paying users before growth work: bugs in core workflows, broken premium actions, or confusing upgrade states.',
    retention_support: 'Prefer fixes that cut support load for existing users: clearer UX, better empty/error states, and answers to repeated customer confusion.',
    scale_paid_traction: 'Prefer fixes that improve conversion and retention on already-working demand paths before inventing new features.',
    bug_fixing: 'Prefer production-visible bug fixes over polish or feature expansion.',
    support_clearance: 'Prefer changes that answer recurring questions in-product and reduce manual support burden.',
    launch_readiness: 'Prefer deployment, monetization, onboarding, and trust fixes that make the product truly shippable.',
    distribution_scaling: 'Prefer onboarding, landing-to-product continuity, and activation improvements that help convert incoming traffic better.',
    feature_delivery: 'Prefer the most repeated customer-requested improvement if it is feasible without destabilizing the product.',
    finish_launch: 'Prefer the smallest set of changes needed to make real demand monetizable and deployable.',
    onboarding_conversion: 'Prefer first-run experience, clarity, and activation improvements over backend expansion.',
    core_experience: 'Prefer the fixes that most improve the core product experience for real users.'
  };
  const actionGuidance = actionGuidanceMap[priorityActionClass] || actionGuidanceMap.core_experience;

  return [
    '## POST-LAUNCH BUSINESS CONTEXT',
    `- Iteration priority score: ${priorityScore}/100`,
    `- Iteration theme: ${priorityActionClass.replace(/_/g, ' ')}`,
    `- Recommended action: ${priorityRecommendation}`,
    `- Theme guidance: ${actionGuidance}`,
    `- Why now: ${priorityReasons.length ? priorityReasons.join('; ') : 'baseline maintenance'}`,
    `- Qualified leads: ${dayState.monitor && dayState.monitor.qualifiedLeads || 0}`,
    `- Pilot interests: ${dayState.monitor && dayState.monitor.pilotInterests || 0}`,
    `- Feedback entries: ${feedbackSummary.total || 0}`,
    `- Unanswered support requests: ${unansweredSupport}`,
    `- Bug/error feedback: ${bugCount}`,
    `- Feature requests: ${featureCount}`,
    '',
    'Top channels:',
    topChannels,
    '',
    `Priority blockers: ${blockers.length ? blockers.join('; ') : 'none'}`
  ].join('\n');
}

function collectIterationThemeKpis(dayState, slug) {
  const feedbackSummary = getFeedbackSummary(slug);
  const supportRequests = loadSupportRequestsForSlug(slug);
  const unansweredSupport = supportRequests.filter((entry) => entry.status !== 'answered').length;
  const actionClass = dayState.iterate && dayState.iterate.priorityActionClass
    ? dayState.iterate.priorityActionClass
    : 'core_experience';
  const signups = dayState.monitor && dayState.monitor.signups || 0;
  const uniquePageViews = dayState.monitor && (dayState.monitor.uniquePageViews || dayState.monitor.pageViews) || 0;
  const repliesOrClicks = dayState.monitor && dayState.monitor.repliesOrClicks || 0;
  const qualifiedLeads = dayState.monitor && dayState.monitor.qualifiedLeads || 0;
  const pilotInterests = dayState.monitor && dayState.monitor.pilotInterests || 0;
  const bugCount = (feedbackSummary.byCategory && ((feedbackSummary.byCategory.bug || 0) + (feedbackSummary.byCategory.error || 0))) || 0;
  const featureCount = (feedbackSummary.byCategory && (feedbackSummary.byCategory.feature_request || 0)) || 0;
  const billing = dayState.billing || {};
  const conversionRate = uniquePageViews > 0 ? Number(((signups / uniquePageViews) * 100).toFixed(1)) : 0;
  const activationRate = signups > 0 ? Number(((repliesOrClicks / signups) * 100).toFixed(1)) : 0;

  return {
    actionClass,
    capturedAt: new Date().toISOString(),
    paymentFailures: Number(billing.paymentFailures || 0),
    activePaid: Number(billing.activeSubscriptions || 0),
    activeMrr: Number(billing.activeMrr || 0),
    lastSubscriptionStatus: String(billing.lastSubscriptionStatus || ''),
    unansweredSupport,
    bugCount,
    featureCount,
    qualifiedLeads,
    pilotInterests,
    signups,
    uniquePageViews,
    repliesOrClicks,
    conversionRate,
    activationRate
  };
}

function summarizeIterationImpact(beforeKpis, afterKpis) {
  if (!beforeKpis || !afterKpis) return null;
  const delta = (key) => Number((Number(afterKpis[key] || 0) - Number(beforeKpis[key] || 0)).toFixed(1));
  const summary = {
    actionClass: afterKpis.actionClass || beforeKpis.actionClass || 'core_experience',
    before: beforeKpis,
    after: afterKpis,
    deltas: {
      paymentFailures: delta('paymentFailures'),
      activePaid: delta('activePaid'),
      activeMrr: delta('activeMrr'),
      unansweredSupport: delta('unansweredSupport'),
      bugCount: delta('bugCount'),
      qualifiedLeads: delta('qualifiedLeads'),
      pilotInterests: delta('pilotInterests'),
      conversionRate: delta('conversionRate'),
      activationRate: delta('activationRate')
    }
  };

  const highlights = [];
  if (summary.deltas.paymentFailures < 0) highlights.push(`payment failures down ${Math.abs(summary.deltas.paymentFailures)}`);
  if (summary.deltas.unansweredSupport < 0) highlights.push(`support backlog down ${Math.abs(summary.deltas.unansweredSupport)}`);
  if (summary.deltas.bugCount < 0) highlights.push(`bug pressure down ${Math.abs(summary.deltas.bugCount)}`);
  if (summary.deltas.activePaid > 0) highlights.push(`active paid up ${summary.deltas.activePaid}`);
  if (summary.deltas.activeMrr > 0) highlights.push(`MRR up $${summary.deltas.activeMrr}`);
  if (summary.deltas.conversionRate > 0) highlights.push(`conversion up ${summary.deltas.conversionRate} pts`);
  if (summary.deltas.activationRate > 0) highlights.push(`activation up ${summary.deltas.activationRate} pts`);
  if (summary.deltas.qualifiedLeads > 0) highlights.push(`qualified leads up ${summary.deltas.qualifiedLeads}`);
  summary.highlights = highlights;

  return summary;
}

// ============================================================================
// RESEARCH QUALITY HELPERS
// ============================================================================

/**
 * Parse .learnings/LEARNINGS.md and extract research-area directives,
 * sorted by recurrence count (most validated first).
 */
function buildResearchDirectives() {
  const learningsPath = path.join(BASE_DIR, '.learnings', 'LEARNINGS.md');
  if (!fs.existsSync(learningsPath)) return '';

  try {
    const content = fs.readFileSync(learningsPath, 'utf8');
    const blocks = content.split(/\n---\n/);
    const directives = [];

    for (const block of blocks) {
      // Only research-area learnings
      if (!block.includes('**Area**: research')) continue;
      // Skip non-actionable statuses
      if (block.includes('**Status**: wont_fix')) continue;

      const summaryMatch = block.match(/### Summary\n(.+)/);
      const actionMatch = block.match(/### Suggested Action\n([\s\S]*?)(?=\n### |$)/);
      const recurrenceMatch = block.match(/Recurrence-Count:\s*(\d+)/);

      if (summaryMatch && actionMatch) {
        directives.push({
          summary: summaryMatch[1].trim(),
          action: actionMatch[1].trim().split('\n').filter(l => l.trim()).slice(0, 3).join(' '),
          weight: parseInt(recurrenceMatch ? recurrenceMatch[1] : '1')
        });
      }
    }

    if (directives.length === 0) return '';

    // Sort by recurrence (higher = more validated)
    directives.sort((a, b) => b.weight - a.weight);

    return `RESEARCH DIRECTIVES (validated from past learnings — follow these):
${directives.slice(0, 6).map((d, i) => `${i + 1}. ${d.summary} → ${d.action}`).join('\n')}`;
  } catch (e) {
    console.error('[research] Failed to build directives:', e.message);
    return '';
  }
}

/**
 * Parse all existing research files and build a flat exclusion list
 * so the agent doesn't waste time checking files itself.
 */
function buildExclusionList() {
  const researchDir = path.join(BASE_DIR, 'research');
  if (!fs.existsSync(researchDir)) return '';

  try {
    const files = fs.readdirSync(researchDir).filter(f => f.endsWith('-pain-points.md'));
    const excluded = [];

    for (const file of files) {
      const brief = parseResearchBrief(path.join(researchDir, file));
      if (brief) {
        for (const pp of brief.painPoints) {
          excluded.push(`${pp.productName} (${file.replace('-pain-points.md', '')})`);
        }
      }
    }

    if (excluded.length === 0) return '';
    return `ALREADY RESEARCHED — DO NOT DUPLICATE:\n${excluded.map(e => `- ${e}`).join('\n')}`;
  } catch (e) {
    console.error('[research] Failed to build exclusion list:', e.message);
    return '';
  }
}

/**
 * Build outcome feedback from past pipeline runs so research can learn
 * which pain point characteristics predict product success.
 */
function buildResearchFeedback() {
  try {
    const { loadPipelineState } = require('./pipelineState');
    const state = loadPipelineState();
    const feedback = [];

    for (const [date, dayState] of Object.entries(state)) {
      if (!dayState.topProduct) continue;
      const outcome = dayState.outcomes || {};
      const score = dayState.topScore;

      if (outcome.demandValidated === true) {
        feedback.push(`✓ ${dayState.topProduct} (score ${score}) — demand validated (${outcome.signupCount || 0} signups)`);
      } else if (outcome.demandValidated === false) {
        feedback.push(`✗ ${dayState.topProduct} (score ${score}) — demand NOT validated: ${outcome.failureReason || 'low signups'}`);
      } else if (dayState.monitor && dayState.monitor.status === 'gate_passed') {
        feedback.push(`✓ ${dayState.topProduct} (score ${score}) — gate passed`);
      } else if (dayState.skipped) {
        feedback.push(`⊘ ${dayState.topProduct} (score ${score}) — skipped: ${dayState.skipReason || 'unknown'}`);
      }
    }

    if (feedback.length === 0) return '';
    return `PRODUCT OUTCOME DATA (learn from past results):\n${feedback.join('\n')}`;
  } catch (e) {
    return '';
  }
}

/**
 * Classify a URL source to a platform name.
 */
function classifySource(url) {
  if (!url) return 'unknown';
  if (url.includes('reddit.com')) return 'reddit';
  if (url.includes('twitter.com') || url.includes('x.com')) return 'twitter';
  if (url.includes('producthunt.com')) return 'producthunt';
  if (url.includes('indiehackers.com')) return 'indiehackers';
  if (url.includes('linkedin.com')) return 'linkedin';
  return 'web';
}

/**
 * Semantic validation of research quality. Returns { valid, issues }.
 */
function validateResearchQuality(brief) {
  const issues = [];

  if (brief.painPoints.length < 3) {
    issues.push({ severity: 'critical', msg: `Only ${brief.painPoints.length} pain points parsed (need at least 3)` });
  }

  for (const pp of brief.painPoints) {
    if (pp.evidence.length < 2) {
      issues.push({ severity: 'warning', msg: `${pp.productName}: only ${pp.evidence.length} evidence source(s) (need 2+)` });
    }
    if (!pp.market.sizeEstimate) {
      issues.push({ severity: 'warning', msg: `${pp.productName}: missing market size estimate` });
    }
    if (pp.scores.composite < 5) {
      issues.push({ severity: 'warning', msg: `${pp.productName}: very low score ${pp.scores.composite}` });
    }
  }

  // Source diversity: not all from same platform
  const allSources = brief.painPoints.flatMap(pp => pp.evidence.map(e => classifySource(e.url)));
  const platforms = new Set(allSources);
  if (platforms.size < 2 && allSources.length > 2) {
    issues.push({ severity: 'warning', msg: `All evidence from single platform (${[...platforms].join(', ')})` });
  }

  // Industry diversity
  const industries = new Set(brief.industryDiversity.map(d => d.industry));
  if (industries.size > 0 && industries.size < 3) {
    issues.push({ severity: 'warning', msg: `Only ${industries.size} industries represented (need 3+)` });
  }

  const hasCritical = issues.some(i => i.severity === 'critical');
  return { valid: !hasCritical, issues };
}

// ============================================================================
// PIPELINE STEP 1: MARKET RESEARCH
// ============================================================================

async function checkAndSpawnResearch(today, state) {
  const reportPath = path.join(BASE_DIR, 'research', `${today}-pain-points.md`);
  const dayState = getPipelineDayState(state, today);

  // Check completion by file existence + structural + semantic validation
  if (fs.existsSync(reportPath)) {
    const content = fs.readFileSync(reportPath, 'utf8');
    if (content.includes('## Pain Point #1')) {
      // Semantic validation
      const brief = parseResearchBrief(reportPath);
      if (brief) {
        const { valid, issues } = validateResearchQuality(brief);
        if (issues.length > 0) {
          const warnings = issues.filter(i => i.severity === 'warning').map(i => i.msg);
          const criticals = issues.filter(i => i.severity === 'critical').map(i => i.msg);
          if (warnings.length > 0) {
            console.warn(`[research] Quality warnings for ${today}: ${warnings.join('; ')}`);
          }
          if (!valid) {
            console.error(`[research] Critical quality issues for ${today}: ${criticals.join('; ')}`);
            dayState.research.status = 'failed';
            dayState.research.qualityIssues = criticals;
            return 'failed';
          }
          dayState.research.qualityWarnings = warnings;
        }
      }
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

  // Build dynamic prompt components from learnings and past outcomes
  const researchDirectives = buildResearchDirectives();
  const exclusionList = buildExclusionList();
  const outcomeFeedback = buildResearchFeedback();

  const taskPrompt = `You are the Market Researcher agent. Your mission: find 5 real pain points today that can become autonomous AI-powered products.

CRITICAL: Read these files first:
1. agents/market-researcher/AGENT.md — Your full protocol and output format
2. .learnings/ERRORS.md — Dead-end sources to avoid

Your output MUST be written to: research/${today}-pain-points.md

Follow the AGENT.md protocol exactly:
1. Search Reddit, Twitter/X, Indie Hackers, Product Hunt, Google Trends
2. Filter: real problem, painful enough to pay, AI-solvable, fully automatable
3. Deep dive top 5: market size, current solutions, AI feasibility, revenue model
4. Score and rank each 1-10
5. Write structured report to research/${today}-pain-points.md
6. Log useful research methods to .learnings/LEARNINGS.md

${researchDirectives ? `\n${researchDirectives}\n` : ''}
${exclusionList ? `\n${exclusionList}\n` : ''}
${outcomeFeedback ? `\n${outcomeFeedback}\n` : ''}
QUALITY REQUIREMENTS:
- Every pain point needs 2+ real evidence sources from different platforms
- Include quantified time costs (hours/week) — these predict product success
- Diversity across 3+ industries. Don't cluster.
- Be specific. "Invoice follow-up automation for freelancers" not "business automation."
- No human input. You operate fully autonomously.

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

  // Load product brief for competitive context if available
  const briefPath = path.join(BASE_DIR, 'products', `${today}-${topPP.slug}`, 'PRODUCT-BRIEF.md');
  const hasBrief = fs.existsSync(briefPath);
  const briefRef = hasBrief
    ? `3. products/${today}-${topPP.slug}/PRODUCT-BRIEF.md — Structured competitive landscape, market data, and related opportunities`
    : '';

  // Extract related pain points for feature differentiation
  const researchPath2 = path.join(BASE_DIR, 'research', `${today}-pain-points.md`);
  let relatedContext = '';
  const brief = parseResearchBrief(researchPath2);
  if (brief && brief.painPoints.length > 1) {
    const related = brief.painPoints.slice(1, 3);
    relatedContext = `\nRELATED OPPORTUNITIES (consider for feature differentiation):
${related.map(pp => `- ${pp.productName} (${pp.score}/10): ${pp.problem.substring(0, 150)}`).join('\n')}`;

    const top = brief.painPoints[0];
    if (top.market.currentSolutions) {
      relatedContext += `\n\nCOMPETITIVE LANDSCAPE:
Current solutions: ${top.market.currentSolutions}
Price range: ${top.market.priceRange}
Your differentiation: Build an affordable, focused tool for the underserved segment.`;
    }
  }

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
${briefRef}

The top pain point is: ${topPP.productName} (Score: ${topPP.score}/10)

Here is the full pain point data:
${topPP.fullBlock}
${relatedContext}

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

REQUIRED SECTION — ## Test Scenarios:
For each core feature, write explicit test steps that automated tests will parse and execute:
- Setup: what data to create first (e.g., POST /api/upload with body {...})
- Action: what endpoint to call with what input
- Assert: what the response must contain (specific words, minimum length, must NOT contain "error")
Be specific and concrete — these will be run by the test runner to verify the product works end-to-end.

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
    const dashboardUrl = (process.env.MAMBA_DASHBOARD_URL || 'http://localhost:3000').replace(/\/$/, '');
    applyScaffoldPlaceholders(buildDir, {
      '__PRODUCT_SLUG__': slug,
      '__PRODUCT_NAME__': escapeJsSingleQuoted(productName),
      'Product Name': productName,
      '__DASHBOARD_URL__': dashboardUrl
    });
  }

  // SPAWN CODER (parallel with researcher)
  const techResearchNote = fs.existsSync(techResearchPath)
    ? `5. mvp/${today}-tech-research.md — Tech research with API docs and examples (READ THIS)`
    : `Note: Tech research may still be in progress at mvp/${today}-tech-research.md — check if it exists and use it. If not, use web_search for API docs.`;

  // Check for product brief
  const coderBriefPath = path.join(BASE_DIR, 'products', `${today}-${slug}`, 'PRODUCT-BRIEF.md');
  const coderHasBrief = fs.existsSync(coderBriefPath);

  const coderTask = `You are the Coder agent. Your mission: build a complete, working MVP from the spec.

CRITICAL: Read these files first:
1. agents/coder/AGENT.md — Your protocol and scaffold usage guide
2. mvp/${today}-spec.md — The MVP specification (follow this EXACTLY)
3. .learnings/ERRORS.md — Known issues to avoid (especially SQLite init and import ordering)
${techResearchNote}
${coderHasBrief ? `6. products/${today}-${slug}/PRODUCT-BRIEF.md — Product brief with competitive context (helps with UX/copy decisions)` : ''}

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

QUALITY REQUIREMENTS (automated tests will verify these — build to pass):
[ ] Every POST endpoint returns meaningful response (not empty, not "TODO", not generic placeholder)
[ ] Mock mode returns realistic, input-specific data (different inputs produce different outputs)
[ ] All user input is sanitized before storage or display (escape HTML entities to prevent XSS)
[ ] Error responses are human-readable messages (never expose stack traces or raw SQL errors)
[ ] Frontend has a loading/spinner state for async operations (show during fetch, hide on response)
[ ] Frontend has an error display element for failed requests (class="error" or role="alert")
[ ] All pages have navigation back to home (link to / or index.html)
[ ] Form inputs have associated labels or aria-label attributes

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
  const complianceReport = path.join(buildDir, 'FACTORY-COMPLIANCE.md');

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

  // Tiered iteration limits by error type severity
  const ITER_LIMITS = {
    syntax_error: 5, missing_dep: 5, db_init: 5,
    missing_frontend: 8, route_404: 8, factory_compliance: 8, spec_compliance: 8,
    response_quality: 10, security: 10, error_handling: 10, api_key: 10
  };
  const primaryErrorType = dayState.debug.lastErrorType || 'unknown';
  const maxIterations = ITER_LIMITS[primaryErrorType] || 12;

  dayState.debug.status = 'running';
  dayState.debug.iteration = iteration + 1;
  dayState.debug.startTime = new Date().toISOString();
  savePipelineState(state);

  console.log(`[pipeline] Debug iteration ${iteration + 1}/${maxIterations} for ${today}: ${productName}`);

  // --- PRE-CHECK: Quick syntax validation on .js files (saves 60-90s vs full test) ---
  if (iteration > 0) {
    try {
      const jsFiles = fs.readdirSync(path.join(buildDir, 'src'), { recursive: true })
        .map(String)
        .filter(f => f.endsWith('.js'));
      for (const f of jsFiles) {
        try {
          execSync(`node --check "${path.join(buildDir, 'src', f)}"`, { timeout: 5000 });
        } catch (syntaxErr) {
          console.log(`[pipeline] Pre-fix syntax error in src/${f} — skipping full test suite`);
          // Go straight to fix without running full tests
          const failureDetails = `Syntax error in src/${f}: ${(syntaxErr.stderr || syntaxErr.message || '').toString().substring(0, 500)}`;
          dayState.debug.status = 'pending';
          dayState.debug.lastFailure = failureDetails;
          dayState.debug.lastErrorType = 'syntax_error';
          if (!dayState.debug.errorHistory) dayState.debug.errorHistory = [];
          dayState.debug.errorHistory.push({ iteration: iteration + 1, errorType: 'syntax_error', ts: new Date().toISOString() });
          savePipelineState(state);

          // Record failed fix
          try { recordFailedFix('syntax_error', failureDetails, iteration); } catch (e) { /* ignore */ }

          const syntaxFixMatch = matchFixPattern(failureDetails, ['syntax_error']);
          const syntaxFixHint = syntaxFixMatch
            ? `\n## KNOWN FIX:\n${syntaxFixMatch.fix}\n`
            : '';

          const syntaxFixTask = `You are the Fix Agent. There is a JavaScript syntax error preventing the server from starting.

## SYNTAX ERROR:
${failureDetails}
${syntaxFixHint}
## SOURCE FILE:
Read builds/${today}-${slug}/src/${f} and fix the syntax error.

Common causes: missing comma, unmatched bracket/brace, bad template literal, unclosed string.

DO NOT run shell commands. Only read and edit files.
Go.`;

          const syntaxRunId = await spawnAgent(`fixer-${today}-${iteration + 1}`, 'claude-sonnet-4-6', 300, syntaxFixTask, 'debugger');
          if (syntaxRunId) {
            dayState.debug.status = 'running';
            dayState.debug.runId = syntaxRunId;
            dayState.debug.fixAgent = `fixer-${today}-${iteration + 1}`;
            savePipelineState(state);
          }
          return 'fixing';
        }
      }
    } catch (e) { /* src/ dir might not exist, skip pre-check */ }
  }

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

    const compliance = validateFactoryCompliance(buildDir, {
      specPath: path.join(BASE_DIR, 'mvp', `${today}-spec.md`)
    });
    fs.writeFileSync(complianceReport, compliance.report, 'utf8');
    dayState.debug.factoryCompliance = {
      passed: compliance.passed,
      critical: compliance.critical.length,
      warnings: compliance.warnings.length,
      file: `builds/${today}-${slug}/FACTORY-COMPLIANCE.md`,
      findings: compliance.findings
    };
    if (!compliance.passed) {
      const complianceFailure = compliance.critical
        .map(finding => `- ${finding.area}: ${finding.message}`)
        .join('\n');
      throw new Error(`Factory compliance failed.\n${complianceFailure}`);
    }

    // Tests passed — write a summary debug report
    const tr = JSON.parse(fs.readFileSync(testResults, 'utf8'));
    const reportContent = `# Debug Report: ${productName}
**Date:** ${today}
**Test Runner** — Iteration ${iteration + 1}

## Test Results
${tr.tests.map(t => `- **${t.status}** ${t.name}${t.detail ? ` — ${t.detail}` : ''}`).join('\n')}

## Summary
${tr.summary}

## Factory Compliance
PASS — Required product factory foundations are present.

## Overall Verdict
**${tr.verdict}**

All automated tests passed. Product is operational.
`;
    fs.writeFileSync(debugReport, reportContent);
    // Record successful fix in fix memory (if this wasn't the first iteration)
    if (iteration > 0 && dayState.debug.lastFailure) {
      try {
        const lastErrorType = dayState.debug.lastErrorType || 'unknown';
        let fixDesc = 'Fix applied';
        try {
          const { stdout } = await execPromise('git diff --stat', { cwd: buildDir, timeout: 5000 });
          fixDesc = stdout.trim() || 'Fix applied (no diff)';
        } catch (e) { /* no git */ }
        recordSuccessfulFix(lastErrorType, dayState.debug.lastFailure, fixDesc, [], iteration);
      } catch (e) { console.log(`[fix-memory] Record error: ${e.message}`); }
    }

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
    const scoreBreakdown = dayState.debug && dayState.debug.factoryCompliance && dayState.debug.factoryCompliance.findings
      ? dayState.debug.factoryCompliance.findings.map((finding) => `- ${finding.area}: ${finding.message}`).join('\n')
      : '';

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
    if (fl.includes('factory compliance failed')) {
      errorHints.push('ERROR TYPE: factory_compliance â€” The product no longer meets the required factory standard.\n  FIX: Restore scaffold foundations: auth, waitlist, analytics, support widget, admin routes, and required env/dependency setup. Read FACTORY-COMPLIANCE.md and compare against templates/mvp-scaffold/.');
    }
    // New error types from enhanced test runner
    if (fl.includes('spec_compliance') || fl.includes('feature does not work')) {
      errorHints.push('ERROR TYPE: spec_compliance — A spec-described feature does not work end-to-end.\n  FIX: Read the spec feature description. The endpoint exists but does not implement the described behavior. Trace the handler logic and verify data flows correctly from input to output.');
    }
    if (fl.includes('response_quality') || fl.includes('empty response') || fl.includes('generic response') || fl.includes('placeholder content')) {
      errorHints.push('ERROR TYPE: response_quality — AI/mock response is empty or generic.\n  FIX: Ensure the handler returns realistic data when the AI proxy is unavailable. Mock responses must reference the input and be domain-specific. Different inputs should produce different outputs.');
    }
    if (fl.includes('xss') || fl.includes('xss payload reflected') || fl.includes('sanitize user input')) {
      errorHints.push('ERROR TYPE: security — User input is reflected in responses without sanitization.\n  FIX: Add an escapeHtml() helper function that replaces <, >, &, ", \' with HTML entities. Apply it to all user input before storing in the database or returning in API responses.');
    }
    if (fl.includes('sql error exposed') || fl.includes('sqlite_error')) {
      errorHints.push('ERROR TYPE: security — SQL error details exposed to users.\n  FIX: Wrap database operations in try/catch. Return generic "Invalid input" error messages to users. Never expose raw SQL error text in API responses.');
    }
    if (fl.includes('error_handling') || fl.includes('server error 500 on empty')) {
      errorHints.push('ERROR TYPE: error_handling — Server crashes on malformed input.\n  FIX: Add input validation at the top of each route handler. Check required fields exist before processing. Return 400 with a helpful message for missing/invalid input.');
    }

    // --- Prioritize error hints by severity ---
    const ERROR_PRIORITY = {
      syntax_error: 1, missing_dep: 2, db_init: 3, module_import: 3,
      missing_frontend: 4, port_conflict: 5, route_404: 6,
      factory_compliance: 7, api_key: 8, spec_compliance: 9,
      error_handling: 10, security: 11, response_quality: 12
    };
    errorHints.sort((a, b) => {
      const typeA = (a.match(/ERROR TYPE: (\w+)/)?.[1] || 'unknown');
      const typeB = (b.match(/ERROR TYPE: (\w+)/)?.[1] || 'unknown');
      return (ERROR_PRIORITY[typeA] || 99) - (ERROR_PRIORITY[typeB] || 99);
    });

    const errorClassification = errorHints.length > 0
      ? `\n## ERROR CLASSIFICATION (fix in this order — higher priority first):\n${errorHints.join('\n\n')}\n`
      : '';

    // --- Extract classified error types ---
    const classifiedTypes = errorHints.map(h => h.match(/ERROR TYPE: (\w+)/)?.[1]).filter(Boolean);
    const dominantErrorType = classifiedTypes[0] || 'unknown';

    // --- Track error type per iteration ---
    dayState.debug.lastErrorType = dominantErrorType;
    if (!dayState.debug.errorHistory) dayState.debug.errorHistory = [];
    dayState.debug.errorHistory.push({ iteration: iteration + 1, errorType: dominantErrorType, ts: new Date().toISOString() });

    // --- Fix memory: check past fixes FIRST ---
    let knownFixSection = '';
    const fixMatch = matchFixPattern(failureDetails, classifiedTypes);
    if (fixMatch) {
      console.log(`[pipeline] Fix memory HIT: "${fixMatch.title}" (${fixMatch.confidence}%, ${fixMatch.hits} hits)`);
      knownFixSection = `\n## KNOWN FIX (apply this FIRST — proven solution with ${fixMatch.confidence}% confidence):\n**Pattern:** ${fixMatch.title}\n**Root Cause:** ${fixMatch.rootCause}\n**Proven Fix:**\n${fixMatch.fix}\n${fixMatch.altFixes ? `**Alternatives:** ${fixMatch.altFixes}\n` : ''}This fix has worked ${fixMatch.hits} time(s) before. Apply it directly, then verify.\n`;
    }

    // --- Fix history context ---
    let historySection = '';
    for (const et of [...new Set(classifiedTypes)]) {
      const history = getFixHistory(et);
      if (history && history.totalAttempts > 0) {
        historySection += `\nFIX HISTORY for "${et}": ${history.successRate}% success rate over ${history.totalAttempts} attempts (avg ${history.avgIterationsToFix} iterations).`;
        if (history.commonFixes.length > 0) {
          historySection += ` Common fixes: ${history.commonFixes.slice(0, 3).join('; ')}`;
        }
        historySection += '\n';
      }
    }

    // --- Stuck detection ---
    let escalationSection = '';
    if (isFixStuck(dominantErrorType, dayState.debug.errorHistory)) {
      console.log(`[pipeline] STUCK on "${dominantErrorType}" after ${iteration + 1} iterations`);
      if (iteration >= maxIterations - 2) {
        dayState.debug.status = 'failed';
        dayState.debug.failReason = `Stuck on ${dominantErrorType} after ${iteration + 1} iterations`;
        savePipelineState(state);
        console.log(`[pipeline] Debug FAILED for ${today}: stuck on ${dominantErrorType}`);
        return 'failed';
      }
      escalationSection = `\n## ESCALATION: This "${dominantErrorType}" error has recurred ${iteration + 1} times. Previous approaches FAILED.\nTry a fundamentally different strategy:\n- Rewrite the affected module from scratch using the scaffold template\n- Check if the issue is architectural (wrong import pattern, wrong init order)\n- Read the FULL scaffold reference and copy the working pattern exactly\n- If the error is in a generated file, delete it and recreate from templates/mvp-scaffold/\n`;
    }

    // --- Record failed fix ---
    if (iteration > 0) {
      try { recordFailedFix(dominantErrorType, failureDetails, iteration); } catch (e) { /* non-critical */ }
    }

    // Extract UX warnings from test results if available
    let uxWarningSection = '';
    try {
      const tr = JSON.parse(fs.readFileSync(testResults, 'utf8'));
      if (tr.uxWarnings && tr.uxWarnings.length > 0) {
        uxWarningSection = `\n## UX WARNINGS (non-blocking but should fix):\n${tr.uxWarnings.map(w => `- ${w.name}: ${w.detail}`).join('\n')}\n`;
      }
    } catch (e) { /* ignore */ }

    let fixTask = `You are the Fix Agent. The ${productName} MVP failed automated testing. Your job: read the failures, read the code, fix the bugs.

## TEST FAILURES (iteration ${iteration + 1}/${maxIterations}):
${failureDetails}
${knownFixSection}${errorClassification}${historySection ? `\n## PAST FIX INTELLIGENCE:\n${historySection}\n` : ''}${escalationSection}${uxWarningSection}
${scoreBreakdown ? `## FACTORY BLOCKERS:\n${scoreBreakdown}\n` : ''}
## REFERENCE: The correct base patterns are in templates/mvp-scaffold/ — read those files if unsure about the right approach:
- templates/mvp-scaffold/src/index.js — Server setup, static serving, auth mounting, analytics, admin + waitlist routes
- templates/mvp-scaffold/src/models/db.js — SQLite lazy-init pattern (the #1 source of bugs) + foundation tables
- templates/mvp-scaffold/src/routes/api.js — Router pattern with correct db import + analytics track endpoint
- templates/mvp-scaffold/src/routes/admin.js — Admin panel API (do not modify)
- templates/mvp-scaffold/src/routes/waitlist.js — Waitlist API (do not modify)
- templates/mvp-scaffold/src/middleware/analytics.js — Analytics auto-tracking
- templates/mvp-scaffold/public/index.html — HTML structure with auth + waitlist integration
- builds/${today}-${slug}/FACTORY-COMPLIANCE.md — Factory requirements report (if present)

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

  // Check for product brief
  const mktBriefPath = path.join(BASE_DIR, 'products', `${today}-${slug}`, 'PRODUCT-BRIEF.md');
  const mktHasBrief = fs.existsSync(mktBriefPath);

  const task = `You are the Marketing agent. Your mission: create a marketing plan for ${productName}.

CRITICAL: Read these files first:
1. agents/marketing/AGENT.md — Your protocol
2. research/${today}-pain-points.md — Pain point evidence, audience, market data
${mktHasBrief ? `3. products/${today}-${slug}/PRODUCT-BRIEF.md — Structured product brief with competitive landscape, evidence quotes, and market sizing` : ''}

DO NOT use web_search. All data is in the research file${mktHasBrief ? ' and product brief' : ''}.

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

/**
 * Inject landing page tracking snippet into generated HTML files.
 */
function injectLandingTracking(landingDir, slug) {
  const snippetPath = path.join(BASE_DIR, 'templates', 'landing-tracking-snippet.html');
  if (!fs.existsSync(snippetPath)) return;

  const dashboardUrl = process.env.MAMBA_DASHBOARD_URL || 'http://localhost:3000';
  const snippet = fs.readFileSync(snippetPath, 'utf8')
    .replace(/__SLUG__/g, slug)
    .replace(/__DASHBOARD_URL__/g, dashboardUrl);

  for (const file of ['index.html', 'thank-you.html']) {
    const filePath = path.join(landingDir, file);
    if (!fs.existsSync(filePath)) continue;
    let html = fs.readFileSync(filePath, 'utf8');
    if (html.includes('__MAMBA_LANDING')) continue;
    if (html.includes('</body>')) {
      html = html.replace('</body>', snippet + '\n</body>');
    } else {
      html += '\n' + snippet;
    }
    fs.writeFileSync(filePath, html, 'utf8');
  }
  console.log(`[pipeline] Tracking injected into landing page for ${slug}`);
}

async function checkAndSpawnLandingPage(today, state) {
  const dayState = getPipelineDayState(state, today);
  const slug = dayState.slug;
  if (!slug) return 'skip';

  const productDir = path.join(BASE_DIR, 'products', `${today}-${slug}`);
  const landingDir = path.join(productDir, 'landing');
  const indexFile = path.join(landingDir, 'index.html');

  if (fs.existsSync(indexFile)) {
    // Auto-inject tracking if not already present
    injectLandingTracking(landingDir, slug);

    dayState.landingPage.status = 'complete';
    dayState.landingPage.dir = `products/${today}-${slug}/landing`;
    if (!dayState.landingPage.liveUrl) {
      dayState.landingPage.liveUrl = `/products/${today}-${slug}/landing/index.html`;
    }
    return 'complete';
  }

  if (dayState.landingPage.status === 'running') return 'running';
  if (dayState.landingPage.status === 'failed') return 'failed';

  const productName = dayState.topProduct || slug;

  // Copy landing page template if it exists
  const templateDir = path.join(BASE_DIR, 'templates', 'landing-page');
  if (fs.existsSync(templateDir) && !fs.existsSync(landingDir)) {
    console.log(`[pipeline] Copying landing page template for ${productName}`);
    ensureDir(landingDir);
    const templateFiles = fs.readdirSync(templateDir);
    for (const tf of templateFiles) {
      fs.copyFileSync(path.join(templateDir, tf), path.join(landingDir, tf));
    }
  }

  // Check for product brief
  const lpBriefPath = path.join(BASE_DIR, 'products', `${today}-${slug}`, 'PRODUCT-BRIEF.md');
  const lpHasBrief = fs.existsSync(lpBriefPath);

  // Check if template was copied
  const hasTemplate = fs.existsSync(path.join(landingDir, 'index.html'));

  const task = `You are the Marketing agent. Your mission: build a waitlist landing page for ${productName}.

CRITICAL: Read these files first:
1. agents/marketing/AGENT.md — Your protocol
2. products/${today}-${slug}/MARKETING-PLAN.md — The marketing plan (messaging, audience)
3. research/${today}-pain-points.md — Pain point data and stats
${lpHasBrief ? `4. products/${today}-${slug}/PRODUCT-BRIEF.md — Structured evidence quotes and quantified stats to use in copy` : ''}

DO NOT use web_search.

${hasTemplate ? `TEMPLATE: A starter template has been copied to products/${today}-${slug}/landing/.
Edit the template files — replace all __PLACEHOLDER__ values with product-specific copy.
Do NOT remove conversion optimization elements: exit-intent popup, sticky mobile CTA, trust signals, social proof ticker, urgency counter.
Customize the CSS accent color via the --accent custom property in style.css.
The tracking snippet will be auto-injected after generation — do NOT add analytics scripts.

` : ''}Create ALL files in: products/${today}-${slug}/landing/

Required files:
1. products/${today}-${slug}/landing/index.html — Landing page with:
   - Hero: headline from marketing plan, subheadline, CTA button
   - Problem section: the pain in the user's words (use Reddit quotes for authenticity)
   - Solution section: 3 feature cards
   - Social proof: stats from research (use quantified time costs — "X hours/week")
   - Waitlist form: email input (name="email") + submit. Form action="/api/waitlist/${slug}" method="POST"
   - Trust signals below form: "No credit card required" / "Unsubscribe anytime" / "Your data stays private"
   - Footer
2. products/${today}-${slug}/landing/style.css — Dark theme, modern, responsive
3. products/${today}-${slug}/landing/thank-you.html — Confirmation page with:
   - "You're on the list!" heading
   - Referral CTA: "Know someone who'd benefit?" with share links for Twitter and LinkedIn
   - One-question survey: "What's your #1 frustration with [problem area]?" (text input → POST to /api/feedback/${slug})
   - Next steps timeline

CONVERSION BEST PRACTICES:
- Lead with quantified pain ("16 hours/week wasted") not features
- Use data-ab attribute on headline, subheadline, and CTA button for A/B testing
- Include at least one direct quote from a real user (Reddit/forum)
- Price anchor against expensive competitors ("$99/mo vs $500-2000/mo enterprise")
- CTA above the fold AND at the bottom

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

  // Check for product brief
  const ctBriefPath = path.join(BASE_DIR, 'products', `${today}-${slug}`, 'PRODUCT-BRIEF.md');
  const ctHasBrief = fs.existsSync(ctBriefPath);

  // Check for trend brief
  const ctTrendPath = path.join(BASE_DIR, 'products', `${today}-${slug}`, 'content', 'TREND-BRIEF.md');
  const ctHasTrends = fs.existsSync(ctTrendPath);

  // Collect all intelligence for content agent
  const { getTimingIntelligence } = require('./timingOptimizer');
  const { getABTestIntelligence } = require('./abTestManager');
  const { getCrossPollinationIntelligence } = require('./messageBank');

  const contentTask = `You are the Content agent. Create ready-to-post social media content for the ${productName} waitlist launch.

CRITICAL: Read these files first:
1. agents/content/AGENT.md — Your protocol
2. products/${today}-${slug}/MARKETING-PLAN.md — Target audience and messaging
3. research/${today}-pain-points.md — Pain point stats and evidence
${ctHasBrief ? `4. products/${today}-${slug}/PRODUCT-BRIEF.md — Structured evidence quotes and competitive positioning for content hooks` : ''}
${ctHasTrends ? `5. products/${today}-${slug}/content/TREND-BRIEF.md — Current trending topics on target platforms\n\nTREND INTEGRATION: Adapt your content hooks to reference or respond to trending conversations. If a trending topic aligns with the product's problem space, create at least one post that joins that conversation naturally. Use trending hashtags where appropriate.` : ''}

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
  const timingIntel = getTimingIntelligence();
  const abIntel = getABTestIntelligence(slug);
  const crossPollIntel = getCrossPollinationIntelligence();
  let intel = '';
  if (channelIntel) intel += `\n## DISTRIBUTION INTELLIGENCE (from past launches)\n${channelIntel}\nAllocate more content to high-converting channels. Deprioritize low-performers.\n`;
  if (messageIntel) intel += `\n## WINNING MESSAGES (reuse/adapt these patterns)\n${messageIntel}\nAdapt these hooks and angles for this product. Don't copy verbatim — match the pattern.\n`;
  if (timingIntel) intel += `\n## ${timingIntel}\nSchedule your posts during these windows for maximum engagement.\n`;
  if (abIntel) intel += `\n## ${abIntel}\nFollow the A/B test instructions above when creating variant content.\n`;
  if (crossPollIntel) intel += `\n## ${crossPollIntel}\n`;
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
  const billingMetaPath = path.join(buildDir, 'BILLING-META.json');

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
          if (meta.billing) dayState.billing = { ...(dayState.billing || {}), ...meta.billing };
        } catch (e) {}
      }
      return 'complete';
    }
  }

  if (dayState.deploy.status === 'running') return 'running';
  if (dayState.deploy.status === 'complete') return 'complete';
  if (dayState.deploy.status === 'failed') return 'failed';

  const productName = dayState.topProduct || slug;
  let billingMeta = dayState.billing || null;
  if (!billingMeta && fs.existsSync(billingMetaPath)) {
    try {
      billingMeta = JSON.parse(fs.readFileSync(billingMetaPath, 'utf8'));
      dayState.billing = { ...(dayState.billing || {}), ...billingMeta };
    } catch (e) {}
  }
  if (!billingMeta) {
    billingMeta = await ensureBillingForProduct(today, slug, productName, dayState);
  }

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
      billing: billingMeta,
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
    if (billingMeta) dayState.billing = { ...(dayState.billing || {}), ...billingMeta };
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

/**
 * Check if new signals exist since a given date that warrant re-iteration.
 */
function checkForNewSignals(dayState, slug, sinceDate) {
  const since = sinceDate ? new Date(sinceDate).getTime() : 0;

  // New support tickets
  const supportDir = path.join(BASE_DIR, 'dashboard', 'support');
  if (fs.existsSync(supportDir)) {
    try {
      const tickets = fs.readdirSync(supportDir).filter(f => f.endsWith('.json'));
      for (const f of tickets) {
        const stat = fs.statSync(path.join(supportDir, f));
        if (stat.mtimeMs > since) {
          try {
            const ticket = JSON.parse(fs.readFileSync(path.join(supportDir, f), 'utf8'));
            if (ticket.slug === slug) return true;
          } catch (e) { /* skip */ }
        }
      }
    } catch (e) { /* ignore */ }
  }

  // New feedback entries
  const feedbackDir = path.join(BASE_DIR, 'products', 'feedback', slug);
  if (fs.existsSync(feedbackDir)) {
    try {
      const files = fs.readdirSync(feedbackDir).filter(f => f.endsWith('.json'));
      for (const f of files) {
        const stat = fs.statSync(path.join(feedbackDir, f));
        if (stat.mtimeMs > since) return true;
      }
    } catch (e) { /* ignore */ }
  }

  // Trend brief updated
  const trendPath = path.join(BASE_DIR, 'products', `${dayState._date || ''}-${slug}`, 'content', 'TREND-BRIEF.md');
  if (fs.existsSync(trendPath)) {
    try {
      const stat = fs.statSync(trendPath);
      if (stat.mtimeMs > since) return true;
    } catch (e) { /* ignore */ }
  }

  // Conversion rate drop > 15%
  if (dayState.iterate && dayState.iterate.kpiSnapshotBefore) {
    const snap = dayState.iterate.kpiSnapshotBefore;
    const current = collectIterationThemeKpis(dayState, slug);
    if (snap.conversionRate > 0 && current.conversionRate < snap.conversionRate * 0.85) return true;
    if (current.paymentFailures > snap.paymentFailures) return true;
    if (current.unansweredSupport > snap.unansweredSupport) return true;
  }

  return false;
}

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

  // Phase system: intensive (1-10), active (11-30), maintenance (31+)
  const phase = iter.iteration < 10 ? 'intensive'
              : iter.iteration < 30 ? 'active'
              : 'maintenance';
  iter.phase = phase;

  if (iter.status === 'paused') return 'paused';

  // Waiting states: check if new signals exist to re-enter
  if (iter.status === 'waiting' || iter.status === 'waiting_for_signals') {
    if (!checkForNewSignals(dayState, slug, iter.waitingSince)) return iter.status;
    iter.status = 'review_next';
    console.log(`[iterate] ${today}: New signals detected, re-entering iteration loop`);
  }

  // Phase-based cooldowns
  if (iter.status === 'pending' || iter.status === 'review_next') {
    if (phase === 'maintenance') {
      const lastDate = iter.lastIterationDate ? new Date(iter.lastIterationDate) : null;
      const daysSince = lastDate ? (Date.now() - lastDate.getTime()) / (1000 * 60 * 60 * 24) : 999;
      if (daysSince < 3 && !checkForNewSignals(dayState, slug, iter.lastIterationDate)) {
        iter.status = 'waiting';
        return 'waiting';
      }
    }
    if (phase === 'active') {
      const lastDate = iter.lastIterationDate ? new Date(iter.lastIterationDate) : null;
      const daysSince = lastDate ? (Date.now() - lastDate.getTime()) / (1000 * 60 * 60 * 24) : 999;
      if (daysSince < 1) {
        iter.status = 'waiting';
        return 'waiting';
      }
    }
  }

  // --- STATE: pending / review_next -> spawn review agent ---
  if (iter.status === 'pending' || iter.status === 'review_next') {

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
    const postLaunchContext = buildPostLaunchContext(dayState, slug);

    // Build intelligence brief from all data sources
    const { buildIntelligenceBrief } = require('./intelligenceBrief');
    const intelligenceBrief = buildIntelligenceBrief(slug, today, dayState);

    // Refresh trend brief if stale (> 12 hours)
    try {
      const trendPath = path.join(BASE_DIR, 'products', `${today}-${slug}`, 'content', 'TREND-BRIEF.md');
      const trendStale = !fs.existsSync(trendPath) || (Date.now() - fs.statSync(trendPath).mtimeMs) > 12 * 60 * 60 * 1000;
      if (trendStale && dayState.topProduct) {
        const { generateTrendBrief } = require('./trendCollector');
        const keywords = dayState.topProduct.split(/[\s\u2014\u2013-]+/).filter(w => w.length > 3).slice(0, 5);
        await generateTrendBrief(slug, today, keywords, []);
      }
    } catch (e) { /* trend refresh non-critical */ }

    // Capture metrics snapshot for cross-product learning and before/after iteration evaluation
    try {
      const { aggregateLandingAnalytics } = require('../analytics/landingAnalytics');
      const analytics = aggregateLandingAnalytics(slug, today);
      const { getFeedbackSummary } = require('../feedback/feedbackStore');
      const fbSummary = getFeedbackSummary(slug);
      iter.metricsSnapshot = {
        capturedAt: new Date().toISOString(),
        conversionRate: analytics.conversionRate || 0,
        bounceRate: analytics.bounceRate || 0,
        supportCount: 0,
        bugCount: (fbSummary.byCategory && (fbSummary.byCategory.bug || 0)) || 0
      };
      // Update previous pattern's metrics impact
      const { updateMetricsImpact } = require('./crossProductLearner');
      updateMetricsImpact(slug, iter.metricsSnapshot);
    } catch (e) { /* metrics snapshot non-critical */ }

    try {
      iter.kpiSnapshotBefore = collectIterationThemeKpis(dayState, slug);
    } catch (e) { /* KPI snapshot non-critical */ }

    // Phase-specific review instructions
    const phaseInstructions = phase === 'intensive'
      ? 'Fix all issues. Prioritize user feedback, then UX, then code quality.'
      : phase === 'active'
      ? 'Focus on data-driven improvements only: analytics insights, support ticket themes, trend alignment, conversion optimization. Skip code-quality polish.'
      : 'Only address: new support ticket themes, significant metric changes, or security issues. Do not make cosmetic changes.';

    const reviewTask = `You are the Product Review Agent. Analyze this deployed product and identify concrete improvements.

## PRODUCT: ${productName}
## ITERATION: ${iter.iteration + 1} (phase: ${phase})

Read these files:
1. mvp/${today}-spec.md — What the product should do
2. builds/${today}-${slug}/TEST-RESULTS.json — Current test results (if exists)

## CHANGELOG (what's already been improved):
${changelogContent}

## USER FEEDBACK:
${feedbackContent}

${postLaunchContext}

${intelligenceBrief ? `## INTELLIGENCE BRIEF:\n${intelligenceBrief}\n` : ''}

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
- What do the analytics say? (high bounce? low scroll depth? form drop-off?)
- What do support tickets reveal? (common confusion, missing docs, broken flows)
- Are there niche trends the product should capitalize on? (new features, timely hooks)
- Do winning messages suggest copy or CTA changes in the product?
- Are there cross-product patterns that should be applied?
- Has conversion changed? What might explain it?

## PHASE: ${phase.toUpperCase()}
${phaseInstructions}

## OUTPUT:
Write to: builds/${today}-${slug}/REVIEW-REPORT.md

Tag each improvement by type:
## Improvements
1. [HIGH][BUG] {file}: {what to change} — {why this matters to users}
2. [MED][UX] {file}: {what to change} — {why}
3. [MED][FEATURE] {file}: {what to change} — {inspired by trend/feedback}
4. [LOW][CONVERSION] {file}: {what to change} — {analytics insight}
5. [LOW][COPY] {file}: {what to change} — {based on winning messages}

Types: [BUG] [UX] [FEATURE] [CONVERSION] [COPY] [PERF]

If the product is solid, user feedback is addressed, and no data-driven improvements exist:
## No Improvements Needed
Product meets quality standards. All signals reviewed.

Prioritize: bugs > user feedback > analytics-driven UX > trend-inspired features > copy optimization.
If post-launch blockers exist, prioritize fixes that reduce support load, resolve bugs, improve conversion.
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
      iter.status = 'waiting_for_signals';
      iter.waitingSince = new Date().toISOString();
      iter.lastIterationDate = today;
      iter.reason = 'Review agent found no improvements needed — waiting for new signals';
      updateAgentStatus('debugger', null);
      console.log(`[iterate] ${today}: No improvements needed now. Waiting for new signals.`);
      return 'waiting_for_signals';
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
    const postLaunchContext = buildPostLaunchContext(dayState, slug);

    const improveTask = `You are the Improvement Agent. Fix ALL of the following issues in ${productName}.

## YOUR TASKS (fix ALL of these):
${iter.currentImprovement}

## FULL REVIEW REPORT:
${content}

${postLaunchContext}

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
8. Prefer fixes that reduce support burden, fix production-visible bugs, or improve conversion on high-traction channels.
9. Use the recommended action in the business context as the tiebreaker when multiple fixes are valid.
10. If the business context provides an iteration theme, prioritize fixes that match that theme before unrelated feature work.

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
      try {
        iter.kpiSnapshotAfter = collectIterationThemeKpis(dayState, slug);
        iter.kpiImpact = summarizeIterationImpact(iter.kpiSnapshotBefore, iter.kpiSnapshotAfter);
      } catch (e) { /* KPI impact non-critical */ }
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

    // Record iteration outcome for cross-product learning
    try {
      const { recordIterationOutcome } = require('./crossProductLearner');
      recordIterationOutcome(slug, today, iter.iteration, improvement, iter.metricsSnapshot);
    } catch (e) { /* non-critical */ }

    // Next cycle
    iter.status = 'review_next';
    iter.lastIterationDate = today;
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
