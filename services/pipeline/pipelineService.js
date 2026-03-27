const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

const { BASE_DIR } = require('../../shared/config');
const { parseTopPainPoint } = require('../../shared/parseUtils');
const { activeAgents, updateAgentStatus } = require('../agents/agentState');
const { spawnAgent } = require('../agents/agentService');
const { loadPipelineState, savePipelineState, getPipelineDayState, setLastPipelineCheck } = require('./pipelineState');
const { checkAndSpawnResearch, checkAndSpawnSpec, checkAndSpawnBuildAndResearch, checkAndSpawnDebug, checkAndSpawnMarketing, checkAndSpawnLandingPage, checkAndSpawnContent, checkAndSpawnDeploy, checkAndSpawnIterate } = require('./stepHandlers');
const { checkAndPostSocial } = require('./social');
const { checkForTimeouts } = require('./timeouts');
const { computeDemandScore, evaluateHardMinimums } = require('./demandScoring');

const WAITLIST_DIR = path.join(BASE_DIR, 'products', 'waitlists');

function loadWaitlistForSlug(slug) {
  if (!slug) return [];
  try {
    const file = path.join(WAITLIST_DIR, `${slug}.json`);
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) { /* ignore */ }
  return [];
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

  await checkAndSpawnSpec(date, state);
  if (dayState.spec.status !== 'complete') return;

  await checkAndSpawnBuildAndResearch(date, state);
  if (dayState.build.status !== 'complete') return;

  await checkAndSpawnDebug(date, state);
  if (dayState.debug.status !== 'complete') return;

  if (!dayState.approvedForDeploy) return;

  await checkAndSpawnDeploy(date, state);
  if (dayState.deploy.status !== 'complete') return;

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

  for (const pastDate of Object.keys(state)) {
    if (pastDate === today) continue;
    if (state[pastDate].skipped) continue;
    const iterSt = state[pastDate].iterate ? state[pastDate].iterate.status : 'pending';
    if (state[pastDate].deploy && state[pastDate].deploy.status === 'complete'
        && (iterSt === 'complete' || iterSt === 'paused')) continue;
    if (!state[pastDate].approved) continue;
    await runPipelineForDate(pastDate, state);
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

module.exports = { checkPipeline, runPipelineForDate, runSelfImprovement };
