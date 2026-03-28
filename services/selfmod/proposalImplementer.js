/**
 * Proposal Implementer — Routes approved proposals to type-specific handlers.
 * Reuses selfPatcher infrastructure for safety (backup, validate, rollback, monitor).
 */

const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);
const { BASE_DIR } = require('../../shared/config');
const { spawnAgent } = require('../agents/agentService');
const { classifyRisk, getSafetyChecks } = require('./riskConfig');
const { sanitizeForPrompt, logSecurityEvent, containsSecrets } = require('./contentSanitizer');

const KNOWLEDGE_DIR = path.join(BASE_DIR, 'knowledge');
const SKILL_QUEUE_FILE = path.join(KNOWLEDGE_DIR, 'skill-queue.json');
const PATCH_LOCK_PATH = path.join(KNOWLEDGE_DIR, 'patch-lock.json');
const IMPL_LOG_FILE = path.join(KNOWLEDGE_DIR, 'implementation-log.json');

// Target area → file mapping for pattern proposals
const TARGET_FILE_MAP = {
  research: 'agents/market-researcher/AGENT.md',
  build: 'agents/coder/AGENT.md',
  debug: 'agents/debugger/AGENT.md',
  marketing: 'agents/marketing/AGENT.md',
  distribution: 'agents/content/AGENT.md',
  iteration: 'agents/debugger/AGENT.md'
};

// ---------------------------------------------------------------------------
// Queue Management
// ---------------------------------------------------------------------------

function loadQueue() {
  try {
    if (fs.existsSync(SKILL_QUEUE_FILE)) {
      const data = JSON.parse(fs.readFileSync(SKILL_QUEUE_FILE, 'utf8'));
      return Array.isArray(data) ? data : (data.proposals || []);
    }
  } catch (e) { /* ignore */ }
  return [];
}

function saveQueue(queue) {
  try {
    const existing = fs.existsSync(SKILL_QUEUE_FILE) ? JSON.parse(fs.readFileSync(SKILL_QUEUE_FILE, 'utf8')) : { proposals: [] };
    if (!Array.isArray(existing) && existing.proposals) {
      existing.proposals = queue;
      fs.writeFileSync(SKILL_QUEUE_FILE, JSON.stringify(existing, null, 2), 'utf8');
    } else {
      fs.writeFileSync(SKILL_QUEUE_FILE, JSON.stringify({ proposals: queue }, null, 2), 'utf8');
    }
  } catch (e) { console.error('[implementer] Save queue error:', e.message); }
}

function logImplementation(entry) {
  let log = [];
  try { if (fs.existsSync(IMPL_LOG_FILE)) log = JSON.parse(fs.readFileSync(IMPL_LOG_FILE, 'utf8')); } catch (e) { /* ignore */ }
  log.push({ ...entry, timestamp: new Date().toISOString() });
  if (log.length > 200) log = log.slice(-200);
  fs.writeFileSync(IMPL_LOG_FILE, JSON.stringify(log, null, 2), 'utf8');
}

// ---------------------------------------------------------------------------
// Patch Lock (reuse from selfPatcher)
// ---------------------------------------------------------------------------

function isPatchLocked() {
  if (!fs.existsSync(PATCH_LOCK_PATH)) return false;
  try {
    const lock = JSON.parse(fs.readFileSync(PATCH_LOCK_PATH, 'utf8'));
    if (Date.now() - new Date(lock.lockedAt).getTime() > 15 * 60 * 1000) {
      releasePatchLock();
      return false;
    }
    return true;
  } catch (e) { return false; }
}

function acquirePatchLock(proposalId) {
  fs.writeFileSync(PATCH_LOCK_PATH, JSON.stringify({ entryId: proposalId, lockedAt: new Date().toISOString() }));
}

function releasePatchLock() {
  try { if (fs.existsSync(PATCH_LOCK_PATH)) fs.unlinkSync(PATCH_LOCK_PATH); } catch (e) { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Implementation Handlers
// ---------------------------------------------------------------------------

/**
 * Implement a [SKILL] proposal — create OpenClaw skill directory.
 */
async function implementSkill(proposal) {
  const skillName = proposal.name || 'unnamed-skill';
  const safeDesc = sanitizeForPrompt(proposal.description || '', 'skill-impl').text;
  const safeBenefit = sanitizeForPrompt(proposal.benefit || '', 'skill-impl').text;

  const task = `You are the Skill Generator agent. Create a new OpenClaw skill.

## SKILL TO CREATE:
- **Name:** ${skillName}
- **Description:** ${safeDesc}
- **Benefit:** ${safeBenefit}

## YOUR TASK:
1. Create the skill directory at ~/.openclaw/skills/${skillName}/
2. Write SKILL.md with: name, description, protocol, usage examples
3. Write any helper scripts in scripts/ if needed

## EXISTING SKILLS (reference for format):
Read: ~/.openclaw/skills/self-improving-agent/SKILL.md

## RULES:
- Keep skill focused — one capability
- Follow existing skill format
- Skills should be usable by agents without code changes

Go.`;

  const runId = await spawnAgent(`skill-impl-${skillName}`, 'claude-sonnet-4-6', 600, task, null);
  return runId ? 'spawned' : 'failed';
}

/**
 * Implement a [PATTERN] proposal — modify agent AGENT.md or other doc files.
 */
async function implementPattern(proposal) {
  const area = (proposal.targetArea || '').toLowerCase();
  const targetFile = TARGET_FILE_MAP[area];

  if (!targetFile) {
    console.log(`[implementer] No target file mapping for area: ${area}`);
    return 'skip';
  }

  const fullPath = path.join(BASE_DIR, targetFile);
  if (!fs.existsSync(fullPath)) {
    console.log(`[implementer] Target file not found: ${targetFile}`);
    return 'skip';
  }

  const risk = classifyRisk(targetFile);
  const safety = getSafetyChecks(targetFile);
  const currentContent = fs.readFileSync(fullPath, 'utf8');
  const stagingPath = path.join(BASE_DIR, 'knowledge', `staged-${proposal.id}.md`);

  // Backup if needed
  if (safety.backup) {
    const backupPath = fullPath + '.backup';
    fs.copyFileSync(fullPath, backupPath);
  }

  const safeImplDesc = sanitizeForPrompt(proposal.description || '', 'pattern-impl').text;
  const safeImplSteps = sanitizeForPrompt(proposal.implementation || '', 'pattern-impl').text;

  const task = `You are the System Improvement Agent. Apply a specific improvement to an agent protocol file.

## PROPOSAL:
- **Name:** ${proposal.name}
- **Description:** ${safeImplDesc}
- **Implementation:** ${safeImplSteps}

## TARGET FILE: ${targetFile}

## CURRENT CONTENT:
\`\`\`markdown
${currentContent}
\`\`\`

## YOUR TASK:
Write the COMPLETE modified file to: knowledge/staged-${proposal.id}.md

## RULES:
1. Keep ALL existing content — only ADD or MODIFY what the proposal describes
2. Do not remove existing sections, rules, or capabilities
3. Add new sections at logical positions (not at the very top or bottom)
4. Maintain the existing formatting style
5. If the proposal is vague, add a concrete, actionable section
6. Write the FULL file content — not just the diff

Go.`;

  const runId = await spawnAgent(`pattern-impl-${proposal.name}`, 'claude-sonnet-4-6', 600, task, null);
  if (!runId) return 'failed';

  // Store metadata for the validator to pick up
  proposal._staging = { stagingPath, targetFile: fullPath, risk, safety };
  return 'spawned';
}

/**
 * Implement a [TOOL] proposal — SECURE npm package installation.
 * Uses allowlist, blocks postinstall scripts, scans package contents.
 */
async function implementTool(proposal) {
  const impl = proposal.implementation || '';

  // Extract package name from implementation text
  const npmMatch = impl.match(/npm install[^`\n]*?(\S+)/i) || impl.match(/`([a-z@][a-z0-9\-_./]*)`/i);
  if (!npmMatch) {
    console.log(`[implementer] Could not extract package name from: ${impl.substring(0, 100)}`);
    return 'skip';
  }

  const packageName = npmMatch[1].replace(/[,;'"]/g, '').trim();
  if (!packageName || packageName.length < 2) return 'skip';

  // SECURITY: Validate package name (prevent command injection)
  if (!/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/.test(packageName)) {
    logSecurityEvent('package_blocked', { packageName, reason: 'Invalid package name characters' });
    console.error(`[security] Blocked package with invalid name: ${packageName}`);
    return 'blocked';
  }

  // SECURITY: Check allowlist/blocklist
  const policyPath = path.join(BASE_DIR, 'knowledge', 'security', 'package-policy.json');
  let policy = { allowlist: [], blocklist: [], blockPostinstallScripts: true };
  try { if (fs.existsSync(policyPath)) policy = JSON.parse(fs.readFileSync(policyPath, 'utf8')); } catch (e) {}

  if (policy.blocklist && policy.blocklist.includes(packageName)) {
    logSecurityEvent('package_blocked', { packageName, reason: 'Blocklisted' });
    console.error(`[security] Blocked blocklisted package: ${packageName}`);
    return 'blocked';
  }

  if (policy.allowlist && policy.allowlist.length > 0 && !policy.allowlist.includes(packageName)) {
    logSecurityEvent('package_blocked', { packageName, reason: 'Not on allowlist — requires manual approval' });
    console.log(`[security] Package "${packageName}" not on allowlist — flagging for manual review`);
    proposal.status = 'needs-review';
    proposal.reviewReason = `Package "${packageName}" not on allowlist`;
    return 'needs-review';
  }

  console.log(`[implementer] Installing package (secure): ${packageName}`);

  try {
    // SECURITY: Install with --ignore-scripts (blocks postinstall hooks)
    await execPromise(`npm install --save --ignore-scripts ${packageName}`, { cwd: BASE_DIR, timeout: 60000 });

    // SECURITY: Scan installed package for suspicious patterns
    const scanResult = scanPackageContents(packageName);
    if (!scanResult.safe) {
      console.error(`[security] Package ${packageName} flagged: ${scanResult.reason}`);
      logSecurityEvent('package_scan_failed', { packageName, reason: scanResult.reason, flags: scanResult.flags });
      // Uninstall the flagged package
      try { await execPromise(`npm uninstall ${packageName}`, { cwd: BASE_DIR, timeout: 30000 }); } catch (e2) {}
      return 'blocked';
    }

    // Validate it loads
    try {
      require.resolve(packageName);
      console.log(`[implementer] Package ${packageName} installed and verified`);
    } catch (e) {
      console.log(`[implementer] Package installed but not loadable from root: ${e.message}`);
    }

    logSecurityEvent('package_installed', { packageName, flags: scanResult.flags });

    // Git commit
    try {
      await execPromise(`git add package.json package-lock.json && git commit -m "tool: install ${packageName} (auto-implemented, security-scanned)"`, { cwd: BASE_DIR, timeout: 15000 });
    } catch (e) { /* git not available or nothing to commit */ }

    return 'success';
  } catch (e) {
    console.error(`[implementer] npm install ${packageName} failed:`, e.message);
    try { await execPromise(`npm uninstall ${packageName}`, { cwd: BASE_DIR, timeout: 30000 }); } catch (e2) {}
    return 'failed';
  }
}

/**
 * Scan installed package contents for suspicious patterns.
 */
function scanPackageContents(packageName) {
  const pkgDir = path.join(BASE_DIR, 'node_modules', packageName);
  if (!fs.existsSync(pkgDir)) return { safe: true, flags: [] };

  const flags = [];
  let fileCount = 0;
  const DANGER_PATTERNS = [
    { pattern: /eval\s*\(\s*[^)]*\bprocess\b/, label: 'eval-with-process' },
    { pattern: /new\s+Function\s*\(/, label: 'dynamic-function' },
    { pattern: /child_process/, label: 'child-process-access' },
    { pattern: /\.exec\s*\(\s*['"`]/, label: 'shell-execution' },
    { pattern: /\.spawn\s*\(\s*['"`]/, label: 'process-spawn' }
  ];

  function scanDir(dir, depth) {
    if (depth > 3 || fileCount > 200) return; // Limit scan depth and file count
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          scanDir(full, depth + 1);
        } else if (/\.(js|mjs|cjs)$/.test(entry.name)) {
          fileCount++;
          try {
            const content = fs.readFileSync(full, 'utf8');
            for (const { pattern, label } of DANGER_PATTERNS) {
              if (pattern.test(content)) {
                flags.push({ file: entry.name, label });
              }
            }
          } catch (e) { /* skip unreadable files */ }
        } else if (/\.(exe|sh|bat|cmd|ps1)$/.test(entry.name)) {
          flags.push({ file: entry.name, label: 'executable-file' });
        }
      }
    } catch (e) { /* ignore */ }
  }

  // Check package.json for lifecycle scripts
  try {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    const scripts = pkgJson.scripts || {};
    for (const hook of ['preinstall', 'postinstall', 'preuninstall', 'prepare']) {
      if (scripts[hook]) {
        flags.push({ file: 'package.json', label: `lifecycle-script:${hook}`, script: scripts[hook] });
      }
    }
  } catch (e) { /* ignore */ }

  scanDir(pkgDir, 0);

  // Executable files are hard block; others are warnings
  const hardBlocks = flags.filter(f => f.label === 'executable-file' || f.label === 'eval-with-process');
  return {
    safe: hardBlocks.length === 0,
    reason: hardBlocks.length > 0 ? hardBlocks.map(f => `${f.label} in ${f.file}`).join('; ') : null,
    flags
  };
}

/**
 * Implement an [INTEGRATION] proposal — create new service file.
 */
async function implementIntegration(proposal) {
  const serviceName = (proposal.name || 'new-service').replace(/[^a-z0-9-]/gi, '-');
  const targetDir = path.join(BASE_DIR, 'services', 'integrations');
  const targetFile = path.join(targetDir, `${serviceName}.js`);

  // Only handle additive (new files)
  if (fs.existsSync(targetFile)) {
    console.log(`[implementer] Integration file already exists: ${targetFile}`);
    return 'skip';
  }

  const safeIntDesc = sanitizeForPrompt(proposal.description || '', 'integration-impl').text;
  const safeIntImpl = sanitizeForPrompt(proposal.implementation || '', 'integration-impl').text;

  const task = `You are the Integration Builder agent. Create a new service integration file.

## PROPOSAL:
- **Name:** ${proposal.name}
- **Description:** ${safeIntDesc}
- **Implementation:** ${safeIntImpl}
- **Source:** ${proposal.sourceUrl || 'N/A'}

## YOUR TASK:
Write a Node.js service module to: services/integrations/${serviceName}.js

## RULES:
1. Export functions using module.exports
2. Handle errors gracefully (try/catch, return null on failure)
3. Include JSDoc comments for exported functions
4. Use require() for dependencies (no ES modules)
5. If the integration needs API keys, read from config/social-config.json or environment variables
6. Include a simple test/validation function that can verify the integration works

Go.`;

  const runId = await spawnAgent(`integration-impl-${serviceName}`, 'claude-sonnet-4-6', 600, task, null);
  return runId ? 'spawned' : 'failed';
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

/**
 * Route an approved proposal to the correct implementation handler.
 */
async function routeProposal(proposal) {
  if (isPatchLocked()) {
    console.log(`[implementer] Patch lock held — skipping ${proposal.name}`);
    return 'locked';
  }

  acquirePatchLock(proposal.id);
  const startTime = Date.now();

  try {
    const type = (proposal.type || '').toLowerCase();
    let result;

    switch (type) {
      case 'skill': result = await implementSkill(proposal); break;
      case 'pattern': result = await implementPattern(proposal); break;
      case 'tool': result = await implementTool(proposal); break;
      case 'integration': result = await implementIntegration(proposal); break;
      default: result = 'unknown-type';
    }

    // Track attempt
    if (!proposal.implementationAttempts) proposal.implementationAttempts = [];
    proposal.implementationAttempts.push({
      attemptedAt: new Date().toISOString(),
      method: type === 'tool' ? 'npm-install' : 'agent-spawn',
      result,
      duration: Math.round((Date.now() - startTime) / 1000)
    });

    // Update status
    if (result === 'success') {
      proposal.status = 'deployed';
      proposal.deployedAt = new Date().toISOString();
    } else if (result === 'spawned') {
      proposal.status = 'implementing';
      proposal.implementingAt = new Date().toISOString();
    } else if (result === 'failed' || result === 'skip') {
      proposal.retryCount = (proposal.retryCount || 0) + 1;
      if (proposal.retryCount >= (proposal.maxRetries || 2)) {
        proposal.status = 'failed';
      } else {
        proposal.status = 'approved'; // Will be retried next cycle
      }
    }

    logImplementation({ proposalId: proposal.id, name: proposal.name, type, result, duration: Math.round((Date.now() - startTime) / 1000) });

    return result;
  } finally {
    releasePatchLock();
  }
}

/**
 * Dispatch: find highest-priority approved proposal and implement it.
 */
async function dispatchNextProposal() {
  if (isPatchLocked()) return null;

  const queue = loadQueue();

  // Check for stuck implementations (> 15 min)
  const now = Date.now();
  let changed = false;
  for (const p of queue) {
    if (p.status === 'implementing' && p.implementingAt) {
      const elapsed = now - new Date(p.implementingAt).getTime();
      if (elapsed > 15 * 60 * 1000) {
        console.log(`[implementer] Timed out: ${p.name} (${Math.round(elapsed / 60000)}min)`);
        p.retryCount = (p.retryCount || 0) + 1;
        if (p.retryCount >= (p.maxRetries || 2)) {
          p.status = 'failed';
          p.failReason = 'Implementation timed out after retries';
        } else {
          p.status = 'approved';
        }
        if (!p.implementationAttempts) p.implementationAttempts = [];
        p.implementationAttempts.push({ attemptedAt: p.implementingAt, method: 'agent-spawn', result: 'timeout', duration: Math.round(elapsed / 1000) });
        changed = true;
      }
    }
  }

  // Find highest-priority approved proposal
  const priorities = { high: 3, medium: 2, low: 1 };
  const approved = queue
    .filter(p => p.status === 'approved')
    .sort((a, b) => (priorities[b.priority] || 0) - (priorities[a.priority] || 0));

  if (approved.length === 0) {
    if (changed) saveQueue(queue);
    return null;
  }

  const proposal = approved[0];
  console.log(`[implementer] Dispatching: [${proposal.type}] ${proposal.name} (priority: ${proposal.priority})`);

  const result = await routeProposal(proposal);
  saveQueue(queue);

  return { proposal: proposal.name, result };
}

/**
 * Clean up orphaned proposals stuck at "implementing" (from crash).
 */
function cleanupOrphans() {
  const queue = loadQueue();
  let cleaned = 0;

  for (const p of queue) {
    if (p.status === 'implementing') {
      p.retryCount = (p.retryCount || 0) + 1;
      if (p.retryCount >= (p.maxRetries || 2)) {
        p.status = 'failed';
        p.failReason = 'Orphaned during system restart';
      } else {
        p.status = 'approved';
      }
      cleaned++;
    }
  }

  if (cleaned > 0) {
    saveQueue(queue);
    console.log(`[implementer] Cleaned up ${cleaned} orphaned proposals`);
  }
  return cleaned;
}

module.exports = { routeProposal, dispatchNextProposal, cleanupOrphans };
