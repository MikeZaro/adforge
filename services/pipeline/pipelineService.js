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

function computePostLaunchPriority(dayState, date, channelScores, revenueBySlug = {}) {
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

  const breakdown = {
    bugPressure: Math.min(30, bugs * 8),
    supportPressure: Math.min(25, unansweredSupport * 7),
    tractionOpportunity: Math.min(20, Math.round(bestChannelScore / 2)),
    qualifiedDemand: Math.min(10, qualifiedLeads * 2),
    featureDemand: Math.min(5, featureRequests),
    shippedBonus: deployStatus === 'deployed' ? 10 : (factoryScore >= 70 ? 5 : 0),
    revenueSignal: Math.min(15, (revenue.count * 5) + Math.min(10, Math.round(revenue.mrr / 50)))
  };

  const score = Object.values(breakdown).reduce((sum, value) => sum + value, 0);
  const reasons = [];
  if (bugs > 0) reasons.push(`${bugs} bug/error feedback`);
  if (unansweredSupport > 0) reasons.push(`${unansweredSupport} unanswered support`);
  if (bestChannelScore >= 10) reasons.push(`traction on ${relatedChannels[0] ? relatedChannels[0].platform : 'top channels'}`);
  if (qualifiedLeads > 0) reasons.push(`${qualifiedLeads} qualified leads`);
  if (featureRequests > 0) reasons.push(`${featureRequests} feature requests`);
  if (revenue.count > 0 || revenue.mrr > 0) reasons.push(`${revenue.count} active subscription(s), $${Math.round(revenue.mrr)} MRR`);
  if (deployStatus !== 'deployed' && factoryScore < 70) reasons.push('not yet truly launch-ready');

  let recommendation = 'Monitor signals and keep improving the core product experience.';
  if (revenue.count > 0 && bugs >= 1) {
    recommendation = 'Protect revenue first: fix customer-facing bugs before adding more growth work.';
  } else if (revenue.count > 0 && unansweredSupport > 0) {
    recommendation = 'Protect retention: answer support quickly and smooth the customer experience.';
  } else if (revenue.count > 0 && bestChannelScore >= 10) {
    recommendation = `This already has paying traction. Improve conversion and retention while scaling ${relatedChannels[0] ? relatedChannels[0].platform : 'the best channel'}.`;
  } else if (bugs >= 2) {
    recommendation = 'Fix production-visible bugs first before pushing more traffic.';
  } else if (unansweredSupport >= 2) {
    recommendation = 'Clear the support backlog so interested users do not stall out.';
  } else if (deployStatus !== 'deployed' && factoryScore >= 70) {
    recommendation = 'This looks close to launch-ready. Prioritize deployment and monetization checks.';
  } else if (bestChannelScore >= 15 && qualifiedLeads >= 2) {
    recommendation = `Double down on ${relatedChannels[0] ? relatedChannels[0].platform : 'top-performing'} distribution and improve conversion on that path.`;
  } else if (featureRequests >= 2) {
    recommendation = 'Build the most repeated customer-requested improvement next.';
  } else if (qualifiedLeads > 0 && deployStatus !== 'deployed') {
    recommendation = 'There is real demand forming. Finish launch readiness before adding more marketing.';
  } else if (bestChannelScore >= 10) {
    recommendation = `Keep testing messaging on ${relatedChannels[0] ? relatedChannels[0].platform : 'the best channel'} while tightening onboarding.`;
  }

  return {
    date,
    slug,
    name: dayState.topProduct || slug || date,
    score: Math.max(0, Math.min(100, score)),
    breakdown,
    reasons,
    recommendation,
    revenue,
    deployStatus,
    iterateStatus: dayState.iterate ? dayState.iterate.status : 'pending'
  };
}

async function rankPastIterationCandidates(state, today) {
  const channelScores = loadChannelScores();
  let revenueBySlug = {};
  try {
    const subscriptions = await listSubscriptions();
    revenueBySlug = summarizeSubscriptionsByProduct(subscriptions);
  } catch (e) {
    revenueBySlug = {};
  }
  return Object.entries(state)
    .filter(([date, dayState]) => {
      if (date === today) return false;
      if (!dayState || dayState.skipped || !dayState.approved) return false;
      const iterSt = dayState.iterate ? dayState.iterate.status : 'pending';
      if (dayState.deploy && dayState.deploy.status === 'complete' && (iterSt === 'complete' || iterSt === 'paused')) {
        return false;
      }
      return true;
    })
    .map(([date, dayState]) => ({
      date,
      dayState,
      priority: computePostLaunchPriority(dayState, date, channelScores, revenueBySlug)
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
  } catch (e) {
    console.error('[self-improve] Failed:', e.message);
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

  await checkAndSpawnMarketing(date, state);
  if (dayState.marketingPlan.status !== 'complete') return;

  await checkAndSpawnLandingPage(date, state);
  if (dayState.landingPage.status !== 'complete') return;

  await checkAndSpawnContent(date, state);
  if (dayState.content.status !== 'complete') return;

  await checkAndPostSocial(date, state);

  // Content iteration: check if underperforming content should be regenerated
  if (dayState.socialPost && (dayState.socialPost.status === 'active' || dayState.socialPost.status === 'complete') && dayState.content.status === 'complete') {
    await checkAndIterateContent(date, state);
  }

  if (dayState.monitor.status !== 'gate_passed') {
    if (dayState.monitor.reviewStatus === 'approved') {
      dayState.monitor.status = 'gate_passed';
      console.log(`[pipeline] ${date}: GATE PASSED — manual review approved`);
    } else if (dayState.monitor.forceBuild) {
      dayState.monitor.status = 'gate_passed';
      console.log(`[pipeline] ${date}: GATE FORCED by user`);
    } else if (dayState.monitor.status === 'needs_review') {
      return;
    } else {
      // Recompute demand score from current signals
      const waitlistEntries = loadWaitlistForSlug(dayState.slug);
      dayState.monitor.signups = waitlistEntries.length;
      dayState.monitor.qualifiedLeads = computeQualifiedLeads(waitlistEntries);
      const { total, breakdown } = computeDemandScore(dayState.monitor, waitlistEntries);
      dayState.monitor.demandScore = total;
      dayState.monitor.scoreBreakdown = breakdown;

      // Check hard minimums FIRST
      const { result, reasons } = evaluateHardMinimums(dayState.monitor);
      dayState.monitor.reviewReasons = reasons;

      if (result === 'fail') {
        dayState.monitor.status = 'waiting';
        return;
      }

      if (result === 'review') {
        dayState.monitor.status = 'needs_review';
        console.log(`[pipeline] ${date}: NEEDS REVIEW — some hard minimums not met`);
        return;
      }

      // All hard minimums passed — now check composite score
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

  // Track demand validation outcome
  if (!dayState.outcomes) dayState.outcomes = { demandValidated: null, buildSucceeded: null, deployed: null, signupCount: 0, failureReason: null };
  dayState.outcomes.demandValidated = true;
  dayState.outcomes.signupCount = dayState.monitor.signups || 0;

  await checkAndSpawnSpec(date, state);
  if (dayState.spec.status !== 'complete') return;

  await checkAndSpawnBuildAndResearch(date, state);
  if (dayState.build.status !== 'complete') return;

  await checkAndSpawnDebug(date, state);
  if (dayState.debug.status !== 'complete') return;

  // Track build outcome
  dayState.outcomes.buildSucceeded = true;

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
    candidate.dayState.iterate.priorityRecommendation = candidate.priority.recommendation;
    console.log(`[pipeline] Next iteration target ${candidate.date}: ${candidate.priority.name} -> ${candidate.priority.recommendation}`);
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

module.exports = {
  checkPipeline,
  runPipelineForDate,
  runSelfImprovement,
  rankPastIterationCandidates,
  computePostLaunchPriority
};
