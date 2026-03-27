/**
 * Patch Monitor
 *
 * Tracks outcomes of self-patches. After a 30-minute observation window,
 * validates or auto-reverts patches based on error rate changes.
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR, KNOWLEDGE_DIR } = require('../../shared/config');
const { loadPatchLog, updatePatchStatus, rollback } = require('./patchValidator');
const { isAnomalous, getErrorRate } = require('./errorTracker');

const OBSERVATION_WINDOW_MS = 30 * 60 * 1000; // 30 minutes

async function checkPatches() {
  const log = loadPatchLog();
  const now = Date.now();

  for (const patch of log.patches) {
    if (patch.status !== 'applied') continue;

    const appliedAt = new Date(patch.appliedAt).getTime();
    const elapsed = now - appliedAt;

    // Still within observation window — just track errors
    if (elapsed < OBSERVATION_WINDOW_MS) continue;

    // Observation window passed — evaluate
    await evaluatePatch(patch);
  }
}

async function evaluatePatch(patch) {
  const anomalous = isAnomalous(30);
  const errorRate = getErrorRate(30);

  if (anomalous) {
    // Error rate is elevated — this patch may be the cause
    console.log(`[patch-monitor] Patch ${patch.id} may have caused errors (rate: ${errorRate.toFixed(3)}/min). Rolling back.`);

    const backupPath = path.resolve(BASE_DIR, patch.backupPath);
    const targetFile = path.resolve(BASE_DIR, patch.file);

    if (fs.existsSync(backupPath)) {
      rollback(targetFile, backupPath);
      updatePatchStatus(patch.id, {
        status: 'rolled-back',
        validatedAt: new Date().toISOString(),
        errorCountAfter: Math.round(errorRate * 30),
        rollbackReason: `Anomalous error rate: ${errorRate.toFixed(3)}/min`
      });

      // Log to .learnings/ERRORS.md
      logPatchFailure(patch, errorRate);
    } else {
      console.error(`[patch-monitor] Cannot rollback ${patch.id} — backup missing`);
      updatePatchStatus(patch.id, {
        status: 'failed-no-backup',
        validatedAt: new Date().toISOString()
      });
    }
  } else {
    // No anomaly — patch is good
    console.log(`[patch-monitor] Patch ${patch.id} validated — no anomalous errors`);
    updatePatchStatus(patch.id, {
      status: 'validated',
      validatedAt: new Date().toISOString(),
      errorCountAfter: Math.round(errorRate * 30)
    });
  }
}

function logPatchFailure(patch, errorRate) {
  const errorsPath = path.join(BASE_DIR, '.learnings', 'ERRORS.md');
  if (!fs.existsSync(errorsPath)) return;

  const today = new Date().toISOString().split('T')[0].replace(/-/g, '');
  const entry = `

## [ERR-${today}-AUTO] self_patch_failure
- **Logged**: ${new Date().toISOString()}
- **Priority**: high
- **Status**: resolved
- **Area**: self-modification
- **Agent**: patch-monitor
- **Recurrence-Count**: 1

### Summary
Self-patch "${patch.description}" to \`${patch.file}\` caused elevated error rate (${errorRate.toFixed(3)}/min). Auto-rolled back.

### Resolution
Patch auto-reverted to backup. The suggested fix in the source learning may need manual review.
`;

  fs.appendFileSync(errorsPath, entry);
}

function getPatchHealth() {
  const log = loadPatchLog();
  const patches = log.patches;

  const recent = patches.filter(p => {
    const age = Date.now() - new Date(p.appliedAt).getTime();
    return age < 7 * 24 * 60 * 60 * 1000; // Last 7 days
  });

  return {
    total: patches.length,
    recentWeek: recent.length,
    validated: recent.filter(p => p.status === 'validated').length,
    rolledBack: recent.filter(p => p.status === 'rolled-back').length,
    pending: recent.filter(p => p.status === 'applied').length,
    successRate: recent.length > 0
      ? ((recent.filter(p => p.status === 'validated').length / recent.length) * 100).toFixed(1) + '%'
      : 'N/A'
  };
}

module.exports = { checkPatches, evaluatePatch, getPatchHealth };
