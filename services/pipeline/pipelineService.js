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
      return;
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
