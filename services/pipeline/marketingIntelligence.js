/**
 * Marketing Intelligence — Keeps marketing strategy current with external best practices.
 * Produces a playbook that gets injected into marketing/content agent prompts.
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { spawnAgent } = require('../agents/agentService');

const KNOWLEDGE_DIR = path.join(BASE_DIR, 'knowledge');
const PLAYBOOK_PATH = path.join(KNOWLEDGE_DIR, 'marketing-playbook.md');
const BENCHMARKS_PATH = path.join(KNOWLEDGE_DIR, 'marketing-benchmarks.json');
const PLATFORM_UPDATES_PATH = path.join(KNOWLEDGE_DIR, 'platform-updates.json');

function safeReadFile(filePath) {
  try { if (fs.existsSync(filePath)) return fs.readFileSync(filePath, 'utf8'); } catch (e) { /* ignore */ }
  return null;
}

function safeReadJson(filePath) {
  try { if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch (e) { /* ignore */ }
  return null;
}

/**
 * Check if playbook is stale (>7 days old or missing).
 */
function isPlaybookStale() {
  const content = safeReadFile(PLAYBOOK_PATH);
  if (!content) return true;

  const dateMatch = content.match(/Updated\s+(\d{4}-\d{2}-\d{2})/);
  if (!dateMatch) return true;

  const updatedAt = new Date(dateMatch[1]);
  const daysSince = (Date.now() - updatedAt.getTime()) / (1000 * 60 * 60 * 24);
  return daysSince > 7;
}

/**
 * Get the marketing playbook for injection into agent prompts.
 * Returns empty string if missing or >90 days stale.
 * Appends staleness warning if >14 days old.
 */
function getMarketingPlaybook() {
  const content = safeReadFile(PLAYBOOK_PATH);
  if (!content) return '';

  const dateMatch = content.match(/Updated\s+(\d{4}-\d{2}-\d{2})/);
  if (!dateMatch) return content;

  const updatedAt = new Date(dateMatch[1]);
  const daysSince = (Date.now() - updatedAt.getTime()) / (1000 * 60 * 60 * 24);

  // Too stale — don't inject outdated advice
  if (daysSince > 90) return '';

  // Warn if moderately stale
  if (daysSince > 14) {
    return content + '\n\n> NOTE: This playbook is ' + Math.round(daysSince) + ' days old. Some advice may be outdated.\n';
  }

  return content;
}

/**
 * Get marketing benchmarks.
 */
function getMarketingBenchmarks() {
  return safeReadJson(BENCHMARKS_PATH);
}

/**
 * Get platform updates.
 */
function getPlatformUpdates() {
  return safeReadJson(PLATFORM_UPDATES_PATH);
}

/**
 * Run the marketing intelligence agent (weekly guard).
 */
async function runMarketingIntelligence() {
  if (!isPlaybookStale()) {
    console.log('[mkt-intel] Playbook is current — skipping');
    return null;
  }

  // Build context for the agent
  const currentPlaybook = safeReadFile(PLAYBOOK_PATH) || '(No existing playbook — first run)';
  const channelScores = safeReadFile(path.join(KNOWLEDGE_DIR, 'channel-scores.json')) || '{}';
  const winningMessages = safeReadFile(path.join(KNOWLEDGE_DIR, 'winning-messages.json')) || '{}';
  const currentBenchmarks = safeReadFile(BENCHMARKS_PATH) || '{}';

  const agentPromptPath = path.join(BASE_DIR, 'agents', 'marketing-intelligence', 'AGENT.md');
  if (!fs.existsSync(agentPromptPath)) {
    console.error('[mkt-intel] Agent prompt not found at', agentPromptPath);
    return null;
  }

  const agentPrompt = fs.readFileSync(agentPromptPath, 'utf8');

  const task = `${agentPrompt}

---

## CONTEXT FOR THIS RUN

### Current Playbook
${currentPlaybook}

### Channel Performance Data (our actual results)
${channelScores}

### Winning Messages (what's converting for us)
${winningMessages}

### Current Benchmarks
${currentBenchmarks}

---

Write the output files to:
- ${PLAYBOOK_PATH.replace(/\\/g, '/')}
- ${BENCHMARKS_PATH.replace(/\\/g, '/')}
- ${PLATFORM_UPDATES_PATH.replace(/\\/g, '/')}

Go.`;

  console.log('[mkt-intel] Spawning marketing intelligence agent...');
  const runId = await spawnAgent(
    `mkt-intel-${new Date().toISOString().split('T')[0]}`,
    'claude-haiku-4-5',
    900,
    task,
    'researcher',
    'low'
  );

  return runId;
}

module.exports = {
  runMarketingIntelligence,
  getMarketingPlaybook,
  getMarketingBenchmarks,
  getPlatformUpdates,
  isPlaybookStale
};
