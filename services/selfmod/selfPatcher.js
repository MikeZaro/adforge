/**
 * Self-Patcher
 *
 * Detects patchable patterns from learnings, spawns a self-patch agent
 * to make changes, then validates and applies them safely.
 */

const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);
const { BASE_DIR, TASKS_DIR, KNOWLEDGE_DIR } = require('../../shared/config');
const { parseLearnings } = require('./learningPromoter');
const { classifyRisk, canAutoPatch, getSafetyChecks } = require('./riskConfig');
const { createBackup, validateSyntax, rollback, gitCommitPatch, logPatch, updatePatchStatus } = require('./patchValidator');
const { isAnomalous } = require('./errorTracker');

const PATCH_LOCK_PATH = path.join(KNOWLEDGE_DIR, 'patch-lock.json');

// ===== DETECT PATCHABLE PATTERNS =====

function detectPatchablePatterns() {
  const entries = parseLearnings();
  const patchable = [];

  for (const entry of entries) {
    // Only patch errors that recur 3+ times and have a suggested fix
    if (entry.source !== 'errors') continue;
    if (entry.recurrence < 3) continue;
    if (!entry.action) continue; // No suggested fix
    if (entry.status === 'promoted' || entry.status === 'resolved') continue;

    // Try to identify the target file from the entry
    const fileMatch = (entry.action + ' ' + (entry.summary || '')).match(
      /(?:in|file|modify|update|fix)\s+[`"]?([a-zA-Z0-9_./-]+\.[a-z]+)[`"]?/i
    );

    if (fileMatch) {
      const targetFile = path.resolve(BASE_DIR, fileMatch[1]);
      if (fs.existsSync(targetFile) && canAutoPatch(targetFile, isPM2Running())) {
        patchable.push({
          entryId: entry.id,
          targetFile,
          description: entry.summary || entry.category,
          suggestedFix: entry.action,
          risk: classifyRisk(targetFile),
          safety: getSafetyChecks(targetFile)
        });
      }
    }
  }

  return patchable;
}

// ===== SPAWN SELF-PATCH AGENT =====

async function spawnSelfPatchAgent(patchSpec) {
  // Acquire lock — only one patch at a time
  if (isPatchLocked()) {
    console.log('[self-patch] Another patch is in progress, skipping');
    return null;
  }
  acquirePatchLock(patchSpec.entryId);

  const patchId = `self-patch-${Date.now()}`;
  const targetContent = fs.readFileSync(patchSpec.targetFile, 'utf8');
  const stagingPath = path.join(TASKS_DIR, `${patchId}.staged`);
  const relativePath = path.relative(BASE_DIR, patchSpec.targetFile).replace(/\\/g, '/');

  const taskPrompt = `# Self-Patch Mission: ${patchSpec.description}

## Target File
\`${relativePath}\`

## Current Content
\`\`\`
${targetContent}
\`\`\`

## Required Change
${patchSpec.suggestedFix}

## STRICT RULES
1. ONLY modify the content of the target file described above
2. Write the COMPLETE modified file to: \`${stagingPath.replace(/\\/g, '/')}\`
3. Do NOT change function signatures or exports
4. Do NOT remove existing functionality
5. Do NOT restructure the file
6. Only add: try/catch blocks, retry logic, input validation, fix hardcoded values, add error handling
7. Keep changes MINIMAL — smallest possible diff to fix the issue
8. Write the full file content, not a partial diff

## Output
Write the complete modified file to: \`${stagingPath.replace(/\\/g, '/')}\`
`;

  // Write task file
  const taskFile = path.join(TASKS_DIR, `${patchId}.md`);
  const logFile = path.join(TASKS_DIR, `${patchId}.log`);
  fs.writeFileSync(taskFile, taskPrompt, 'utf8');

  // Create runner script (same pattern as agentService.js)
  const sessionId = `${patchId}-${Date.now()}`;
  const taskFilePosix = taskFile.replace(/\\/g, '/');
  const runnerScript = path.join(TASKS_DIR, `${patchId}-run.sh`);
  fs.writeFileSync(runnerScript, [
    '#!/bin/bash',
    `cd "${BASE_DIR.replace(/\\/g, '/')}"`,
    `openclaw agent --local --session-id "${sessionId}" --thinking medium --timeout 120 --message "Read the file at ${taskFilePosix} for your complete mission instructions. Follow them exactly." > "${logFile.replace(/\\/g, '/')}" 2>&1`,
    `echo "EXIT_CODE=$?" >> "${logFile.replace(/\\/g, '/')}"`,
  ].join('\n'), 'utf8');

  const { spawn } = require('child_process');
  const child = spawn('bash', [runnerScript.replace(/\\/g, '/')], {
    detached: true,
    stdio: 'ignore',
    cwd: BASE_DIR
  });
  child.unref();

  console.log(`[self-patch] Spawned ${patchId} for ${relativePath} (PID: ${child.pid})`);

  // Store patch metadata for applySelfPatch to use later
  const metaPath = path.join(TASKS_DIR, `${patchId}.meta.json`);
  fs.writeFileSync(metaPath, JSON.stringify({
    patchId,
    entryId: patchSpec.entryId,
    targetFile: patchSpec.targetFile,
    stagingPath,
    description: patchSpec.description,
    risk: patchSpec.risk,
    safety: patchSpec.safety,
    spawnedAt: new Date().toISOString()
  }, null, 2));

  return patchId;
}

// ===== APPLY SELF-PATCH =====

async function applySelfPatch(patchId) {
  const metaPath = path.join(TASKS_DIR, `${patchId}.meta.json`);

  if (!fs.existsSync(metaPath)) {
    console.error(`[self-patch] No metadata found for ${patchId}`);
    releasePatchLock();
    return { success: false, error: 'No metadata' };
  }

  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const { targetFile, stagingPath, description, safety } = meta;

  try {
    // 1. Check staged file exists
    if (!fs.existsSync(stagingPath)) {
      console.error(`[self-patch] Staged file not found: ${stagingPath}`);
      return { success: false, error: 'Staged file missing — agent may have failed' };
    }

    // 2. Backup original if needed
    let backupPath = null;
    if (safety.backup) {
      backupPath = createBackup(targetFile);
    }

    // 3. Copy staged file over original
    fs.copyFileSync(stagingPath, targetFile);
    console.log(`[self-patch] Applied staged changes to ${path.relative(BASE_DIR, targetFile)}`);

    // 4. Validate syntax
    if (safety.validate) {
      const validation = await validateSyntax(targetFile);
      if (!validation.valid) {
        console.error(`[self-patch] Validation failed: ${validation.error}`);
        if (backupPath) {
          rollback(targetFile, backupPath);
          console.log(`[self-patch] Rolled back due to syntax error`);
        }
        return { success: false, error: validation.error };
      }
    }

    // 5. Log the patch
    logPatch(patchId, targetFile, description, backupPath || 'none');

    // 6. Git commit
    const commitHash = await gitCommitPatch(targetFile, description);
    if (commitHash) {
      updatePatchStatus(patchId, { commitHash, status: safety.monitor ? 'applied' : 'validated' });
    }

    // 7. Clean up staging files
    try {
      fs.unlinkSync(stagingPath);
      fs.unlinkSync(metaPath);
    } catch (e) { /* ignore cleanup errors */ }

    console.log(`[self-patch] Successfully applied ${patchId}: ${description}`);
    return { success: true, commitHash, patchId };

  } catch (err) {
    console.error(`[self-patch] Apply failed:`, err.message);
    return { success: false, error: err.message };
  } finally {
    releasePatchLock();
  }
}

// ===== RUN SELF-PATCH CYCLE =====

async function runSelfPatchCycle() {
  try {
    // Don't patch during anomalous error rates
    if (isAnomalous(5)) {
      console.log('[self-patch] Error rate anomalous, skipping patch cycle');
      return { skipped: true, reason: 'anomalous_error_rate' };
    }

    const patchable = detectPatchablePatterns();
    if (patchable.length === 0) {
      return { patched: 0 };
    }

    console.log(`[self-patch] Found ${patchable.length} patchable patterns`);

    // Only patch one at a time for safety
    const spec = patchable[0];
    const patchId = await spawnSelfPatchAgent(spec);

    return { patched: patchId ? 1 : 0, patchId };
  } catch (err) {
    console.error('[self-patch] Cycle failed:', err.message);
    return { patched: 0, error: err.message };
  }
}

// ===== RESTART (for critical file patches) =====

async function requestRestart(reason) {
  const restartPath = path.join(BASE_DIR, 'dashboard', 'restart-pending.json');
  fs.writeFileSync(restartPath, JSON.stringify({
    reason,
    requestedAt: new Date().toISOString()
  }, null, 2));

  try {
    await execPromise('pm2 restart mamba-dashboard', { timeout: 15000 });
    console.log(`[self-patch] Restart requested: ${reason}`);
  } catch (e) {
    console.error('[self-patch] PM2 restart failed:', e.message);
  }
}

function checkPostRestart() {
  const restartPath = path.join(BASE_DIR, 'dashboard', 'restart-pending.json');
  if (!fs.existsSync(restartPath)) return;

  try {
    const info = JSON.parse(fs.readFileSync(restartPath, 'utf8'));
    console.log(`[self-patch] Post-restart check — reason: ${info.reason}`);

    // Simple health: if we got here, the server started OK
    fs.unlinkSync(restartPath);
    console.log('[self-patch] Post-restart health check passed');
  } catch (e) {
    console.error('[self-patch] Post-restart check failed:', e.message);
  }
}

// ===== LOCK MANAGEMENT =====

function isPatchLocked() {
  if (!fs.existsSync(PATCH_LOCK_PATH)) return false;
  try {
    const lock = JSON.parse(fs.readFileSync(PATCH_LOCK_PATH, 'utf8'));
    // Auto-expire locks older than 10 minutes
    if (Date.now() - new Date(lock.lockedAt).getTime() > 10 * 60 * 1000) {
      releasePatchLock();
      return false;
    }
    return true;
  } catch (e) { return false; }
}

function acquirePatchLock(entryId) {
  fs.writeFileSync(PATCH_LOCK_PATH, JSON.stringify({
    entryId,
    lockedAt: new Date().toISOString()
  }));
}

function releasePatchLock() {
  try { if (fs.existsSync(PATCH_LOCK_PATH)) fs.unlinkSync(PATCH_LOCK_PATH); }
  catch (e) { /* ignore */ }
}

// ===== PM2 DETECTION =====

function isPM2Running() {
  try {
    return !!process.env.PM2_HOME || !!process.env.pm_id;
  } catch (e) { return false; }
}

module.exports = {
  detectPatchablePatterns,
  spawnSelfPatchAgent,
  applySelfPatch,
  runSelfPatchCycle,
  requestRestart,
  checkPostRestart
};
