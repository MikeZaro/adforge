const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

const { BASE_DIR } = require('../../shared/config');
const { parseTopPainPoint, parseResearchBrief, generateProductBrief } = require('../../shared/parseUtils');
const { activeAgents, updateAgentStatus } = require('../agents/agentState');
const { spawnAgent } = require('../agents/agentService');
const { loadPipelineState, savePipelineState, getPipelineDayState, setLastPipelineCheck } = require('./pipelineState');
const { checkAndSpawnResearch, checkAndSpawnSpec, checkAndSpawnBuildAndResearch, checkAndSpawnDebug, checkAndSpawnMarketing, checkAndSpawnLandingPage, checkAndSpawnContent, checkAndSpawnDeploy, checkAndSpawnIterate } = require('./stepHandlers');
const { checkAndPostSocial } = require('./social');
const { checkAndIterateContent } = require('./contentIterator');
const { checkForTimeouts } = require('./timeouts');
const { computeDemandScore, evaluateHardMinimums, computeQualifiedLeads } = require('./demandScoring');
const { normalizeWaitlistData } = require('../integrations/waitlistService');
const { getFeedbackSummary } = require('../feedback/feedbackStore');
const { loadChannelScores } = require('./channelScoring');
const { listSubscriptions, summarizeSubscriptionsByProduct } = require('../integrations/stripeService');
const { aggregateProductUsageBySlug } = require('../analytics/productUsageAnalytics');

const WAITLIST_DIR = path.join(BASE_DIR, 'products', 'waitlists');
const SUPPORT_DIR = path.join(BASE_DIR, 'dashboard', 'support');

function loadWaitlistForSlug(slug) {
  if (!slug) return [];
  try {
    const file = path.join(WAITLIST_DIR, `${slug}.json`);
    if (fs.existsSync(file)) {
      return normalizeWaitlistData(JSON.parse(fs.readFileSync(file, 'utf8'))).emails;
    }
  } catch (e) { /* ignore */ }
  return [];
}

function loadSupportRequestsForSlug(slug) {
  if (!slug || !fs.existsSync(SUPPORT_DIR)) return [];
  try {
    return fs.readdirSync(SUPPORT_DIR)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        try {
          return JSON.parse(fs.readFileSync(path.join(SUPPORT_DIR, name), 'utf8'));
        } catch (e) {
          return null;
        }
      })
      .filter((entry) => entry && entry.slug === slug);
  } catch (e) {
    return [];
  }
}

function getDeployStatus(dayState) {
  if (dayState.deploy && dayState.deploy.status === 'complete') return 'deployed';
  if (dayState.debug && dayState.debug.status === 'complete' && !dayState.approvedForDeploy) return 'ready';
  if (dayState.build && dayState.build.status === 'complete') return 'awaiting_debug';
  return 'pending';
}

function computeFactoryScore(dayState) {
  let score = 0;
  if (dayState.build && dayState.build.status === 'complete') score += 20;
  if (dayState.debug && dayState.debug.status === 'complete') score += 20;
  if (dayState.debug && dayState.debug.factoryCompliance) {
    score += dayState.debug.factoryCompliance.passed
      ? 25
      : Math.max(5, 25 - ((dayState.debug.factoryCompliance.critical || 0) * 5));
  }
  if (dayState.approvedForDeploy) score += 10;
  if (dayState.deploy && dayState.deploy.status === 'complete') score += 15;
  if ((dayState.debug && dayState.debug.status === 'complete') && (dayState.build && dayState.build.status === 'complete')) {
    score += 10;
  }
  return Math.max(0, Math.min(100, score));
}

function computePostLaunchPriority(dayState, date, channelScores, revenueBySlug = {}, usageBySlug = {}) {
  const slug = dayState.slug || (dayState.spec && dayState.spec.slug) || null;
  const feedbackSummary = getFeedbackSummary(slug || '');
  const supportRequests = loadSupportRequestsForSlug(slug);
  const unansweredSupport = supportRequests.filter((entry) => entry.status !== 'answered').length;
  const bugs = (feedbackSummary.byCategory && ((feedbackSummary.byCategory.bug || 0) + (feedbackSummary.byCategory.error || 0))) || 0;
  const featureRequests = (feedbackSummary.byCategory && (feedbackSummary.byCategory.feature_request || 0)) || 0;
  const relatedChannels = (channelScores.channels || []).filter((channel) =>
    Array.isArray(channel.products) && channel.products.includes(slug)
  );
  const bestChannelScore = relatedChannels.reduce((max, channel) => Math.max(max, channel.score || 0), 0);
  const waitlistEntries = loadWaitlistForSlug(slug);
  const qualifiedLeads = dayState.monitor && dayState.monitor.qualifiedLeads
    ? dayState.monitor.qualifiedLeads
    : computeQualifiedLeads(waitlistEntries);
  const deployStatus = getDeployStatus(dayState);
  const factoryScore = computeFactoryScore(dayState);
  const revenue = revenueBySlug[slug] || { count: 0, mrr: 0 };
  const usage = usageBySlug[slug] || {};
  const billing = dayState.billing || {};
  const lastImpact = dayState.iterate && dayState.iterate.kpiImpact ? dayState.iterate.kpiImpact : null;
  const activeCustomers = Math.max(
    Number(revenue.count || 0),
    Number(billing.activeSubscriptions || 0)
  );
  const activeMrr = Math.max(
    Number(revenue.mrr || 0),
    Number(billing.activeMrr || 0)
  );
  const paymentFailures = Number(billing.paymentFailures || 0);
  const lastSubscriptionStatus = String(billing.lastSubscriptionStatus || '').toLowerCase();
  const retentionRiskSignals = [
    paymentFailures > 0,
    lastSubscriptionStatus === 'past_due',
    lastSubscriptionStatus === 'unpaid',
    lastSubscriptionStatus === 'canceled'
  ].filter(Boolean).length;
  const previousActionClass = dayState.iterate && dayState.iterate.priorityActionClass
    ? dayState.iterate.priorityActionClass
    : null;
  const activationRate = Number(usage.activationRate || 0);
  const repeatRate = Number(usage.repeatRate || 0);
  const signedUpUsers = Number(usage.signedUp || 0);
  const authPromptedUsers = Number(usage.authPromptedUsers || 0);
  const activatedUsers = Number(usage.activated || 0);
  const repeatUsers = Number(usage.repeatUsers || 0);
  let themeSwitchedFrom = null;

  const breakdown = {
    bugPressure: Math.min(30, bugs * 8),
    supportPressure: Math.min(25, unansweredSupport * 7),
    tractionOpportunity: Math.min(20, Math.round(bestChannelScore / 2)),
    qualifiedDemand: Math.min(10, qualifiedLeads * 2),
    featureDemand: Math.min(5, featureRequests),
    shippedBonus: deployStatus === 'deployed' ? 10 : (factoryScore >= 70 ? 5 : 0),
    revenueSignal: Math.min(15, (activeCustomers * 5) + Math.min(10, Math.round(activeMrr / 50))),
    retentionRisk: Math.min(20, (paymentFailures * 8) + (retentionRiskSignals * 6)),
    customerBase: Math.min(10, activeCustomers * 3),
    activationDropoff: signedUpUsers >= 3 && activationRate < 40 ? Math.min(15, Math.round((40 - activationRate) / 2) + 4) : 0,
    repeatDropoff: activatedUsers >= 2 && repeatRate < 35 ? Math.min(12, Math.round((35 - repeatRate) / 2) + 3) : 0
  };

  let impactSignal = 0;
  let impactSummary = '';
  if (lastImpact && lastImpact.deltas) {
    const deltas = lastImpact.deltas;
    const theme = lastImpact.actionClass || '';
    const positiveByTheme = {
      billing_recovery: -(Number(deltas.paymentFailures || 0)) + Number(deltas.activePaid || 0),
      retention_recovery: -(Number(deltas.unansweredSupport || 0)) - (Number(deltas.paymentFailures || 0)) + Number(deltas.activationRate || 0),
      churn_prevention: -(Number(deltas.bugCount || 0)) - (Number(deltas.unansweredSupport || 0)) + Number(deltas.activationRate || 0),
      revenue_protection: -(Number(deltas.bugCount || 0)) - (Number(deltas.paymentFailures || 0)) + Number(deltas.activePaid || 0),
      retention_support: -(Number(deltas.unansweredSupport || 0)) + Number(deltas.activationRate || 0),
      scale_paid_traction: Number(deltas.activePaid || 0) + Number(deltas.activeMrr || 0) / 25 + Number(deltas.conversionRate || 0),
      bug_fixing: -(Number(deltas.bugCount || 0)),
      support_clearance: -(Number(deltas.unansweredSupport || 0)),
      launch_readiness: Number(deltas.qualifiedLeads || 0) + Number(deltas.pilotInterests || 0) + Number(deltas.conversionRate || 0),
      distribution_scaling: Number(deltas.qualifiedLeads || 0) + Number(deltas.conversionRate || 0) + Number(deltas.activationRate || 0),
      feature_delivery: Number(deltas.qualifiedLeads || 0) + Number(deltas.activePaid || 0),
      finish_launch: Number(deltas.qualifiedLeads || 0) + Number(deltas.pilotInterests || 0),
      onboarding_conversion: Number(deltas.conversionRate || 0) + Number(deltas.activationRate || 0),
      core_experience: -(Number(deltas.bugCount || 0)) - (Number(deltas.unansweredSupport || 0)) + Number(deltas.activationRate || 0)
    };
    impactSignal = Math.max(-12, Math.min(12, Math.round(positiveByTheme[theme] || 0)));
    breakdown.iterationImpact = impactSignal;
    if (impactSignal > 0) impactSummary = `last ${theme.replace(/_/g, ' ')} iteration improved target KPIs`;
    if (impactSignal < 0) impactSummary = `last ${theme.replace(/_/g, ' ')} iteration failed to move target KPIs`;
  }

  const score = Object.values(breakdown).reduce((sum, value) => sum + value, 0);
  const reasons = [];
  if (bugs > 0) reasons.push(`${bugs} bug/error feedback`);
  if (unansweredSupport > 0) reasons.push(`${unansweredSupport} unanswered support`);
  if (bestChannelScore >= 10) reasons.push(`traction on ${relatedChannels[0] ? relatedChannels[0].platform : 'top channels'}`);
  if (qualifiedLeads > 0) reasons.push(`${qualifiedLeads} qualified leads`);
  if (authPromptedUsers > 0 && signedUpUsers === 0) reasons.push(`${authPromptedUsers} auth-prompted users with no signup conversion yet`);
  if (signedUpUsers >= 3 && activationRate < 40) reasons.push(`low activation after signup (${activationRate}%)`);
  if (activatedUsers >= 2 && repeatRate < 35) reasons.push(`weak repeat usage (${repeatRate}%)`);
  if (featureRequests > 0) reasons.push(`${featureRequests} feature requests`);
  if (activeCustomers > 0 || activeMrr > 0) reasons.push(`${activeCustomers} active paid customer(s), $${Math.round(activeMrr)} MRR`);
  if (paymentFailures > 0) reasons.push(`${paymentFailures} recent payment failure${paymentFailures === 1 ? '' : 's'}`);
  if (lastSubscriptionStatus === 'past_due' || lastSubscriptionStatus === 'unpaid') reasons.push(`billing lifecycle at ${lastSubscriptionStatus}`);
  if (lastSubscriptionStatus === 'canceled') reasons.push('recent cancellation activity');
  if (deployStatus !== 'deployed' && factoryScore < 70) reasons.push('not yet truly launch-ready');
  if (impactSummary) reasons.push(impactSummary);

  let actionClass = 'core_experience';
  let recommendation = 'Monitor signals and keep improving the core product experience.';
  if (activeCustomers > 0 && paymentFailures > 0) {
    actionClass = 'billing_recovery';
    recommendation = 'Protect revenue now: fix billing recovery and customer communication before pushing more growth.';
  } else if (activeCustomers > 0 && (lastSubscriptionStatus === 'past_due' || lastSubscriptionStatus === 'unpaid')) {
    actionClass = 'retention_recovery';
    recommendation = 'Retention risk is live. Focus on payment recovery and smoothing the paid customer experience.';
  } else if (activeCustomers > 0 && lastSubscriptionStatus === 'canceled') {
    actionClass = 'churn_prevention';
    recommendation = 'Treat this as churn pressure. Review cancellation causes and improve the product or offer before scaling traffic.';
  } else if (activeCustomers > 0 && bugs >= 1) {
    actionClass = 'revenue_protection';
    recommendation = 'Protect revenue first: fix customer-facing bugs before adding more growth work.';
  } else if (activeCustomers > 0 && unansweredSupport > 0) {
    actionClass = 'retention_support';
    recommendation = 'Protect retention: answer support quickly and smooth the customer experience.';
  } else if (activeCustomers > 0 && bestChannelScore >= 10) {
    actionClass = 'scale_paid_traction';
    recommendation = `This already has paying traction. Improve conversion and retention while scaling ${relatedChannels[0] ? relatedChannels[0].platform : 'the best channel'}.`;
  } else if (signedUpUsers >= 3 && activationRate < 40) {
    actionClass = 'onboarding_conversion';
    recommendation = 'Users are signing up but not activating. Tighten onboarding, first-run clarity, and the path to the first successful outcome.';
  } else if (activatedUsers >= 2 && repeatRate < 35) {
    actionClass = 'core_experience';
    recommendation = 'Users try the product but do not come back. Improve the core loop so the product becomes worth repeating.';
  } else if (bugs >= 2) {
    actionClass = 'bug_fixing';
    recommendation = 'Fix production-visible bugs first before pushing more traffic.';
  } else if (unansweredSupport >= 2) {
    actionClass = 'support_clearance';
    recommendation = 'Clear the support backlog so interested users do not stall out.';
  } else if (deployStatus !== 'deployed' && factoryScore >= 70) {
    actionClass = 'launch_readiness';
    recommendation = 'This looks close to launch-ready. Prioritize deployment and monetization checks.';
  } else if (bestChannelScore >= 15 && qualifiedLeads >= 2) {
    actionClass = 'distribution_scaling';
    recommendation = `Double down on ${relatedChannels[0] ? relatedChannels[0].platform : 'top-performing'} distribution and improve conversion on that path.`;
  } else if (featureRequests >= 2) {
    actionClass = 'feature_delivery';
    recommendation = 'Build the most repeated customer-requested improvement next.';
  } else if (qualifiedLeads > 0 && deployStatus !== 'deployed') {
    actionClass = 'finish_launch';
    recommendation = 'There is real demand forming. Finish launch readiness before adding more marketing.';
  } else if (bestChannelScore >= 10) {
    actionClass = 'onboarding_conversion';
    recommendation = `Keep testing messaging on ${relatedChannels[0] ? relatedChannels[0].platform : 'the best channel'} while tightening onboarding.`;
  }

  if (impactSignal <= -4 && previousActionClass && previousActionClass === actionClass) {
    const fallbackActionMap = {
      billing_recovery: paymentFailures > 0 ? 'revenue_protection' : 'retention_recovery',
      retention_recovery: unansweredSupport > 0 ? 'retention_support' : 'revenue_protection',
      churn_prevention: bugs > 0 ? 'bug_fixing' : 'retention_support',
      revenue_protection: unansweredSupport > 0 ? 'retention_support' : 'bug_fixing',
      retention_support: bugs > 0 ? 'bug_fixing' : 'onboarding_conversion',
      scale_paid_traction: qualifiedLeads > 0 ? 'onboarding_conversion' : 'feature_delivery',
      bug_fixing: activeCustomers > 0 ? 'revenue_protection' : 'support_clearance',
      support_clearance: bugs > 0 ? 'bug_fixing' : 'onboarding_conversion',
      launch_readiness: qualifiedLeads > 0 ? 'finish_launch' : 'core_experience',
      distribution_scaling: 'onboarding_conversion',
      feature_delivery: qualifiedLeads > 0 ? 'onboarding_conversion' : 'core_experience',
      finish_launch: bestChannelScore >= 10 ? 'distribution_scaling' : 'launch_readiness',
      onboarding_conversion: featureRequests >= 2 ? 'feature_delivery' : 'distribution_scaling',
      core_experience: bugs > 0 ? 'bug_fixing' : (qualifiedLeads > 0 ? 'onboarding_conversion' : 'support_clearance')
    };
    const fallbackActionClass = fallbackActionMap[actionClass];
    if (fallbackActionClass && fallbackActionClass !== actionClass) {
      reasons.push(`last ${actionClass.replace(/_/g, ' ')} pass stalled; switching to ${fallbackActionClass.replace(/_/g, ' ')}`);
      themeSwitchedFrom = actionClass;
      actionClass = fallbackActionClass;
    }
  }

  if (impactSignal <= -4) {
    recommendation = previousActionClass && previousActionClass !== actionClass
      ? `The last ${previousActionClass.replace(/_/g, ' ')} pass did not improve the intended KPI. Switch to ${actionClass.replace(/_/g, ' ')} and attack the problem from a different angle.`
      : `The last ${actionClass.replace(/_/g, ' ')} pass did not improve the intended KPI. Escalate root-cause analysis before repeating the same type of work.`;
  } else if (impactSignal >= 4 && activeCustomers > 0 && bestChannelScore >= 10) {
    recommendation = `The last ${actionClass.replace(/_/g, ' ')} pass improved the KPI. Keep compounding that win while scaling ${relatedChannels[0] ? relatedChannels[0].platform : 'the best channel'}.`;
  }

  const strategyNote = themeSwitchedFrom
    ? `Switched from ${themeSwitchedFrom.replace(/_/g, ' ')} to ${actionClass.replace(/_/g, ' ')} because the last pass did not improve the intended KPI.`
    : (impactSignal <= -4
      ? `The current ${actionClass.replace(/_/g, ' ')} theme is stalled and needs deeper diagnosis before repeating it.`
      : (impactSignal >= 4
        ? `The current ${actionClass.replace(/_/g, ' ')} theme is improving the intended KPI and can keep compounding.`
        : `The current ${actionClass.replace(/_/g, ' ')} theme remains the best operating hypothesis right now.`));

  return {
    date,
    slug,
    name: dayState.topProduct || slug || date,
    score: Math.max(0, Math.min(100, score)),
    breakdown,
    reasons,
    actionClass,
    themeSwitchedFrom,
    recommendation,
    strategyNote,
    kpiImpact: lastImpact,
    usage,
    revenue: { count: activeCustomers, mrr: activeMrr },
    lifecycle: {
      paymentFailures,
      lastSubscriptionStatus
    },
    deployStatus,
    iterateStatus: dayState.iterate ? dayState.iterate.status : 'pending'
  };
}

function updateThemeHistory(iterateState, priority) {
  if (!iterateState || !priority || !priority.actionClass) return;
  if (!Array.isArray(iterateState.themeHistory)) iterateState.themeHistory = [];
  const history = iterateState.themeHistory;
  const latest = history[history.length - 1];
  const now = new Date().toISOString();

  const nextEntry = {
    at: now,
    actionClass: priority.actionClass,
    switchedFrom: priority.themeSwitchedFrom || null,
    score: priority.score,
    recommendation: priority.recommendation,
    strategyNote: priority.strategyNote || ''
  };

  if (latest && latest.actionClass === nextEntry.actionClass && latest.switchedFrom === nextEntry.switchedFrom) {
    latest.at = now;
    latest.score = nextEntry.score;
    latest.recommendation = nextEntry.recommendation;
    latest.strategyNote = nextEntry.strategyNote;
  } else {
    history.push(nextEntry);
    if (history.length > 10) {
      iterateState.themeHistory = history.slice(-10);
    }
  }
}

async function rankPastIterationCandidates(state, today) {
  const channelScores = loadChannelScores();
  let revenueBySlug = {};
  let usageBySlug = {};
  try {
    const subscriptions = await listSubscriptions();
    revenueBySlug = summarizeSubscriptionsByProduct(subscriptions);
  } catch (e) {
    revenueBySlug = {};
  }
  try {
    usageBySlug = await aggregateProductUsageBySlug();
  } catch (e) {
    usageBySlug = {};
  }
  return Object.entries(state)
    .filter(([date, dayState]) => {
      if (date === today) return false;
      if (!dayState || dayState.skipped || !dayState.approved) return false;
      const iterSt = dayState.iterate ? dayState.iterate.status : 'pending';
      // Only exclude paused products; waiting/waiting_for_signals can be re-entered
      if (dayState.deploy && dayState.deploy.status === 'complete' && iterSt === 'paused') {
        return false;
      }
      return true;
    })
    .map(([date, dayState]) => ({
      date,
      dayState,
      priority: computePostLaunchPriority(dayState, date, channelScores, revenueBySlug, usageBySlug)
    }))
    .sort((a, b) => {
      if (b.priority.score !== a.priority.score) return b.priority.score - a.priority.score;
      return b.date.localeCompare(a.date);
    });
}

let lastSelfImproveDate = null;

async function runSelfImprovement() {
  const today = new Date().toISOString().split('T')[0];
  if (lastSelfImproveDate === today) return;

  try {
    console.log('[self-improve] Running daily self-improvement cycle...');
    const { stdout } = await execPromise(
      `node "${path.join(BASE_DIR, 'scripts', 'self-improve.js')}"`,
      { cwd: BASE_DIR, timeout: 60000 }
    );
    console.log(stdout.split('\n').filter(l => l.includes('[self-improve]')).slice(-5).join('\n'));
    lastSelfImproveDate = today;

    const gapsFile = path.join(BASE_DIR, 'knowledge', `${today}-gaps.json`);
    if (fs.existsSync(gapsFile)) {
      const gapsData = JSON.parse(fs.readFileSync(gapsFile, 'utf8'));
      const proposed = gapsData.proposedSkills || [];
      if (proposed.length > 0) {
        console.log(`[self-improve] ${proposed.length} skills proposed — spawning skill generator`);

        const insightsFile = path.join(BASE_DIR, 'knowledge', `${today}-insights.md`);
        const insightsContent = fs.existsSync(insightsFile) ? fs.readFileSync(insightsFile, 'utf8') : '';

        const skillGenTask = `You are the Skill Generator agent. Create new OpenClaw skills based on capability gaps identified by the self-improvement system.

## TODAY'S INSIGHTS:
${insightsContent}

## PROPOSED SKILLS:
${proposed.map((s, i) => `${i + 1}. **${s.name}** (${s.priority}) — ${s.description}`).join('\n')}

## EXISTING SKILLS (reference these for format):
Read the skill at: ~/.openclaw/skills/self-improving-agent/SKILL.md

## YOUR TASK:
For each proposed skill above:
1. Create the skill directory at ~/.openclaw/skills/{skill-name}/
2. Write SKILL.md with: name, description, protocol, usage examples
3. Write any helper scripts in scripts/ if needed
4. Update the relevant agent's AGENT.md to reference the new skill

## RULES:
- Keep skills focused — one capability per skill
- Follow the format of existing skills in ~/.openclaw/skills/
- Skills should be usable by agents without code changes
- If a proposed skill is too vague to implement, skip it and log why

Go.`;

        await spawnAgent(`skill-gen-${today}`, 'claude-sonnet-4-6', 900, skillGenTask, null);
      }
    }
    // Process meta-research proposals if report exists
    try {
      const metaReportPath = path.join(BASE_DIR, 'knowledge', `${today}-meta-research.md`);
      if (fs.existsSync(metaReportPath)) {
        const { processMetaResearch } = require('./metaResearchProcessor');
        const added = processMetaResearch(today);
        if (added > 0) console.log(`[self-improve] ${added} proposals from meta-research added to skill queue`);
      }
    } catch (e) { /* non-critical */ }

  } catch (e) {
    console.error('[self-improve] Failed:', e.message);
  }
}

async function runMetaResearch() {
  const today = new Date().toISOString().split('T')[0];
  const reportPath = path.join(BASE_DIR, 'knowledge', `${today}-meta-research.md`);

  // Skip if already run today
  if (fs.existsSync(reportPath)) return;

  console.log('[meta-research] Spawning external intelligence scout...');

  // Build context from current system state
  let pendingSkills = '';
  let errorSummary = '';
  let latestInsights = '';

  try {
    const skillQueuePath = path.join(BASE_DIR, 'knowledge', 'skill-queue.json');
    if (fs.existsSync(skillQueuePath)) {
      const queue = JSON.parse(fs.readFileSync(skillQueuePath, 'utf8'));
      pendingSkills = (Array.isArray(queue) ? queue : [])
        .filter(s => s.status === 'proposed')
        .map(s => s.name)
        .join(', ');
    }
  } catch (e) { /* ignore */ }

  try {
    const errorsPath = path.join(BASE_DIR, '.learnings', 'ERRORS.md');
    if (fs.existsSync(errorsPath)) {
      const errors = fs.readFileSync(errorsPath, 'utf8');
      errorSummary = errors.split('## [ERR-').slice(1, 4)
        .map(b => { const m = b.match(/### Summary\n(.+)/); return m ? m[1] : ''; })
        .filter(Boolean)
        .join('; ');
    }
  } catch (e) { /* ignore */ }

  try {
    const insightsPath = path.join(BASE_DIR, 'knowledge', `${today}-insights.md`);
    if (fs.existsSync(insightsPath)) {
      latestInsights = fs.readFileSync(insightsPath, 'utf8').substring(0, 500);
    }
  } catch (e) { /* ignore */ }

  const task = `You are the Meta-Researcher agent. Your mission: scout the internet for ways to improve the AdForge autonomous product factory.

CRITICAL: Read these files first:
1. agents/meta-researcher/AGENT.md — Your full protocol
2. knowledge/skill-queue.json — Current skills (deployed and proposed)
3. .learnings/ERRORS.md — Recurring system problems
4. SOUL.md — System identity and improvement goals

CURRENT SYSTEM GAPS:
${latestInsights ? `From today's self-improvement scan:\n${latestInsights}` : 'No gaps identified yet.'}

PENDING SKILL PROPOSALS: ${pendingSkills || 'None'}
RECURRING ERRORS: ${errorSummary || 'None'}

SEARCH PRIORITIES:
1. MCP servers and tools that could give agents new capabilities (browser control, screenshot, PDF reading)
2. OpenClaw/ClawHub skills that could drop into our system
3. Agent orchestration patterns (better parallelism, error recovery, context management)
4. Testing and quality assurance techniques for AI-generated code
5. Distribution and growth hacking patterns for SaaS validation
6. Claude/Anthropic new features that could improve agent performance

Your output MUST be written to: knowledge/${today}-meta-research.md
Follow the AGENT.md protocol exactly. Be specific and actionable — every proposal must include implementation steps.

Go.`;

  const runId = await spawnAgent(`meta-researcher-${today}`, 'claude-sonnet-4-6', 1200, task, 'researcher');
  if (runId) {
    console.log(`[meta-research] Spawned for ${today}`);
  }
}

async function runPipelineForDate(date, state) {
  const dayState = getPipelineDayState(state, date);
  if (dayState.skipped) return;

  await checkAndSpawnResearch(date, state);
  if (dayState.research.status !== 'complete') return;

  if (!dayState.topScore) {
    const researchPath = path.join(BASE_DIR, 'research', `${date}-pain-points.md`);
    const topPP = parseTopPainPoint(researchPath);
    if (topPP) {
      dayState.topScore = topPP.score;
      dayState.topProduct = topPP.productName;
      dayState.slug = topPP.slug;
    }
  }

  // Generate product brief if research is complete and brief doesn't exist yet
  if (dayState.slug && !dayState.productBrief) {
    const researchPath = path.join(BASE_DIR, 'research', `${date}-pain-points.md`);
    const brief = parseResearchBrief(researchPath);
    if (brief) {
      const briefContent = generateProductBrief(brief);
      if (briefContent) {
        const productDir = path.join(BASE_DIR, 'products', `${date}-${dayState.slug}`);
        if (!fs.existsSync(productDir)) fs.mkdirSync(productDir, { recursive: true });
        const briefPath = path.join(productDir, 'PRODUCT-BRIEF.md');
        fs.writeFileSync(briefPath, briefContent, 'utf8');
        dayState.productBrief = { file: `products/${date}-${dayState.slug}/PRODUCT-BRIEF.md`, generatedAt: new Date().toISOString() };
        console.log(`[pipeline] Product brief generated for ${date}: ${dayState.topProduct}`);
      }
    }
  }

  if (!dayState.approved) {
    if (dayState.topScore && dayState.topScore < 7) {
      dayState.skipped = true;
      dayState.skipReason = `Score too low (${dayState.topScore}/10)`;
      console.log(`[pipeline] ${date}: Auto-skipped — ${dayState.skipReason}`);
    }
    return;
  }

  // =========================================================================
  // PARALLEL BRANCHES: Marketing+Spec spawn simultaneously after research
  // Distribution branch: Marketing → Landing + Content → Social
  // Build branch:        Spec → Build+TechResearch → Debug
  // Both run concurrently. Demand gate blocks DEPLOY, not build.
  // =========================================================================

  // === BRANCH 1 + 2: Spawn Marketing and Spec in parallel ===
  // Both only need research output. Different agent types, no conflict.
  await checkAndSpawnMarketing(date, state);
  await checkAndSpawnSpec(date, state);

  // === DISTRIBUTION BRANCH (progresses when marketing completes) ===
  if (dayState.marketingPlan.status === 'complete') {
    // Landing Page + Content can run in parallel (both need marketing plan)
    await checkAndSpawnLandingPage(date, state);
    await checkAndSpawnContent(date, state);

    // Social posting needs content complete
    if (dayState.content.status === 'complete') {
      await checkAndPostSocial(date, state);

      // Content iteration: check if underperforming content should be regenerated
      if (dayState.socialPost && (dayState.socialPost.status === 'active' || dayState.socialPost.status === 'complete')) {
        await checkAndIterateContent(date, state);
      }
    }
  }

  // === BUILD BRANCH (progresses when spec completes) ===
  if (dayState.spec.status === 'complete') {
    await checkAndSpawnBuildAndResearch(date, state);
    if (dayState.build.status === 'complete') {
      await checkAndSpawnDebug(date, state);
    }
  }

  // === DEMAND GATE (evaluates distribution signals, blocks deploy not build) ===
  if (dayState.monitor.status !== 'gate_passed') {
    if (dayState.monitor.reviewStatus === 'approved') {
      dayState.monitor.status = 'gate_passed';
      console.log(`[pipeline] ${date}: GATE PASSED — manual review approved`);
    } else if (dayState.monitor.forceBuild) {
      dayState.monitor.status = 'gate_passed';
      console.log(`[pipeline] ${date}: GATE FORCED by user`);
    } else if (dayState.monitor.status === 'needs_review') {
      // Don't return — let build branch continue while gate is pending
    } else {
      // Recompute demand score from current signals
      const waitlistEntries = loadWaitlistForSlug(dayState.slug);
      dayState.monitor.signups = waitlistEntries.length;
      dayState.monitor.qualifiedLeads = computeQualifiedLeads(waitlistEntries);
      const { total, breakdown } = computeDemandScore(dayState.monitor, waitlistEntries);
      dayState.monitor.demandScore = total;
      dayState.monitor.scoreBreakdown = breakdown;

      const { result, reasons } = evaluateHardMinimums(dayState.monitor);
      dayState.monitor.reviewReasons = reasons;

      if (result === 'fail') {
        dayState.monitor.status = 'waiting';
      } else if (result === 'review') {
        dayState.monitor.status = 'needs_review';
        console.log(`[pipeline] ${date}: NEEDS REVIEW — some hard minimums not met`);
      } else {
        const scoreThreshold = dayState.monitor.scoreThreshold || 60;
        if (total >= scoreThreshold) {
          dayState.monitor.status = 'gate_passed';
          console.log(`[pipeline] ${date}: GATE PASSED — demand score ${total}/100 (threshold: ${scoreThreshold})`);
        } else {
          dayState.monitor.status = 'needs_review';
          dayState.monitor.reviewReasons = [
            ...reasons,
            `Composite demand score: ${total}/100 (threshold: ${scoreThreshold}) — FAIL`
          ];
          console.log(`[pipeline] ${date}: NEEDS REVIEW — hard minimums OK but demand score ${total} < ${scoreThreshold}`);
        }
      }
    }
  }

  // === CONVERGENCE: Both branches must complete for deploy ===
  if (dayState.debug.status !== 'complete') return;

  // Track outcomes
  if (!dayState.outcomes) dayState.outcomes = { demandValidated: null, buildSucceeded: null, deployed: null, signupCount: 0, failureReason: null };
  dayState.outcomes.buildSucceeded = true;
  dayState.outcomes.signupCount = dayState.monitor.signups || 0;
  if (dayState.monitor.status === 'gate_passed') {
    dayState.outcomes.demandValidated = true;
  }

  // Deploy requires BOTH debug complete AND demand gate passed
  if (dayState.monitor.status !== 'gate_passed') return;
  if (!dayState.approvedForDeploy) return;

  await checkAndSpawnDeploy(date, state);
  if (dayState.deploy.status !== 'complete') return;

  // Track deploy outcome
  dayState.outcomes.deployed = true;

  await checkAndSpawnIterate(date, state);
}

async function checkPipeline() {
  const today = new Date().toISOString().split('T')[0];
  const hour = new Date().getHours();
  setLastPipelineCheck(new Date().toISOString());

  if (hour < 6 || hour > 22) return;

  await runSelfImprovement();

  const state = loadPipelineState();

  await runPipelineForDate(today, state);

  const rankedPastCandidates = await rankPastIterationCandidates(state, today);
  if (rankedPastCandidates.length > 0) {
    const rankingPreview = rankedPastCandidates
      .slice(0, 5)
      .map(({ priority }) => `${priority.date}:${priority.name}=${priority.score} [${priority.reasons.slice(0, 2).join(', ') || 'baseline'}]`)
      .join(' | ');
    console.log(`[pipeline] Iteration priority: ${rankingPreview}`);
  }

  for (const candidate of rankedPastCandidates) {
    if (!candidate.dayState.iterate) candidate.dayState.iterate = { status: 'pending', iteration: 0 };
    candidate.dayState.iterate.priorityScore = candidate.priority.score;
    candidate.dayState.iterate.priorityReasons = candidate.priority.reasons;
    candidate.dayState.iterate.priorityActionClass = candidate.priority.actionClass;
    candidate.dayState.iterate.priorityRecommendation = candidate.priority.recommendation;
    candidate.dayState.iterate.priorityStrategyNote = candidate.priority.strategyNote;
    updateThemeHistory(candidate.dayState.iterate, candidate.priority);
    console.log(`[pipeline] Next iteration target ${candidate.date}: ${candidate.priority.name} [${candidate.priority.actionClass}] -> ${candidate.priority.recommendation}`);
    await runPipelineForDate(candidate.date, state);
  }

  checkForTimeouts(today, state);

  const agentMap = {
    researcher: 'research', writer: 'spec', coder: 'build',
    debugger: 'debug', marketing: ['marketingPlan', 'landingPage'], content: 'content'
  };
  for (const [agentKey, steps] of Object.entries(agentMap)) {
    const stepList = Array.isArray(steps) ? steps : [steps];
    const allDone = stepList.every(s => {
      const st = state[today] && state[today][s] ? state[today][s].status : 'pending';
      return st === 'complete' || st === 'pending';
    });
    if (allDone && activeAgents[agentKey] && activeAgents[agentKey].status === 'running') {
      updateAgentStatus(agentKey, null);
    }
  }

  savePipelineState(state);

  const dayState = state[today];
  if (dayState) {
    const steps = ['research', 'marketingPlan', 'landingPage', 'content', 'monitor', 'spec', 'build', 'debug', 'deploy', 'iterate'];
    const statuses = steps.map(s => `${s.replace('Plan','').substring(0,4)}:${(dayState[s] || {}).status || '?'}`).join(' ');
    const anyActive = steps.some(s => dayState[s] && dayState[s].status === 'running');
    if (anyActive) console.log(`[pipeline] ${today}: ${statuses}`);
  }
}

/**
 * Ensure at least one iteration per day for deployed products.
 * Called by the daily 9 AM scheduler sweep.
 */
async function ensureDailyIterations() {
  const state = loadPipelineState();
  const today = new Date().toISOString().split('T')[0];
  let requeued = 0;

  for (const [date, dayState] of Object.entries(state)) {
    if (!dayState.slug) continue;
    if (!dayState.deploy || dayState.deploy.status !== 'complete') continue;
    if (!dayState.iterate) continue;

    const iter = dayState.iterate;

    // Skip if iteration is currently in progress
    if (['reviewing', 'improving', 'testing', 'redeploying', 'running'].includes(iter.status)) continue;

    // Check if iteration happened in the last 24 hours
    const lastDate = iter.lastIterationDate ? new Date(iter.lastIterationDate) : null;
    const hoursSince = lastDate ? (Date.now() - lastDate.getTime()) / (1000 * 60 * 60) : 999;
    if (hoursSince < 24) continue;

    // For waiting/waiting_for_signals: check if signals exist
    if (iter.status === 'waiting' || iter.status === 'waiting_for_signals') {
      const phase = iter.phase || 'active';
      // Maintenance phase: only re-enter if signals exist
      if (phase === 'maintenance') {
        // Import is already at top level via stepHandlers
        const feedbackDir = path.join(BASE_DIR, 'products', 'feedback', dayState.slug);
        const hasNewFeedback = fs.existsSync(feedbackDir) && fs.readdirSync(feedbackDir).some(f => {
          try { return fs.statSync(path.join(feedbackDir, f)).mtimeMs > (lastDate ? lastDate.getTime() : 0); } catch (e) { return false; }
        });
        if (!hasNewFeedback) continue;
      }
      // Active phase: always re-enter after 24h
    }

    // Re-queue for iteration
    iter.status = 'review_next';
    requeued++;
    console.log(`[daily-iterate] Re-queued ${dayState.topProduct || dayState.slug} for iteration (${hoursSince.toFixed(0)}h since last)`);
  }

  if (requeued > 0) {
    savePipelineState(state);
    console.log(`[daily-iterate] Re-queued ${requeued} products for daily iteration`);
  }
}

module.exports = {
  checkPipeline,
  runPipelineForDate,
  runSelfImprovement,
  runMetaResearch,
  rankPastIterationCandidates,
  computePostLaunchPriority,
  ensureDailyIterations
};
