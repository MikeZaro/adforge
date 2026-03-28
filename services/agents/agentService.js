const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { BASE_DIR, TASKS_DIR } = require('../../shared/config');
const { ensureDir } = require('../../shared/fsUtils');
const { updateAgentStatus } = require('./agentState');
const { getSkillsForAgent } = require('./skillLoader');
const { getSpawnContext } = require('../selfmod/learningPromoter');

async function spawnAgent(label, model, timeout, taskPrompt, agentType, thinking) {
  thinking = thinking || 'medium';

  // Inject available skills into the task prompt
  const skills = getSkillsForAgent(agentType);
  if (skills.length > 0) {
    taskPrompt += '\n\n## AVAILABLE SKILLS\n';
    taskPrompt += 'These skills are installed and ready to use. Read the SKILL.md file for full instructions when relevant to your task.\n\n';
    for (const s of skills) {
      taskPrompt += `- **${s.name}**: ${s.description} \u2192 Read: ${s.path}\n`;
    }
  }

  // Inject learning context so agents benefit from past discoveries
  const context = getSpawnContext(agentType);
  if (context) {
    taskPrompt = context + '\n---\n' + taskPrompt;
  }

  ensureDir(TASKS_DIR);
  const taskFile = path.join(TASKS_DIR, `${label}.md`);
  const logFile = path.join(TASKS_DIR, `${label}.log`);
  fs.writeFileSync(taskFile, taskPrompt, 'utf8');

  const sessionId = `${label}-${Date.now()}`;

  const taskFilePosix = taskFile.replace(/\\/g, '/');
  const runnerScript = path.join(TASKS_DIR, `${label}-run.sh`);
  fs.writeFileSync(runnerScript, [
    '#!/bin/bash',
    `cd "${BASE_DIR.replace(/\\/g, '/')}"`,
    `openclaw agent --local --model ${model} --session-id "${sessionId}" --thinking ${thinking} --timeout ${timeout} --message "Read the file at ${taskFilePosix} for your complete mission instructions. Follow them exactly. Write all output files as specified. Go." > "${logFile.replace(/\\/g, '/')}" 2>&1`,
    `echo "EXIT_CODE=$?" >> "${logFile.replace(/\\/g, '/')}"`,
  ].join('\n'), 'utf8');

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

module.exports = { spawnAgent };
