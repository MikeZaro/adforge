/**
 * Proposal Validator — Captures before/after metrics and validates
 * that implementations actually improved something.
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { validateStagedContent, logSecurityEvent, containsSecrets } = require('./contentSanitizer');

const SKILL_QUEUE_FILE = path.join(BASE_DIR, 'knowledge', 'skill-queue.json');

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
  } catch (e) { /* ignore */ }
}

/**
 * Get current error rate from the error tracker.
 */
function getCurrentErrorRate() {
  try {
    const errorRatePath = path.join(BASE_DIR, 'knowledge', 'error-rate.json');
    if (!fs.existsSync(errorRatePath)) return 0;
    const data = JSON.parse(fs.readFileSync(errorRatePath, 'utf8'));
    const errors = Array.isArray(data) ? data : (data.errors || []);
    // Count errors in the last hour
    const oneHourAgo = Date.now() - (60 * 60 * 1000);
    const recent = errors.filter(e => {
      const ts = e.timestamp || e.ts;
      return ts && new Date(ts).getTime() > oneHourAgo;
    });
    return recent.length;
  } catch (e) { return 0; }
}

/**
 * Capture baseline metrics before implementation.
 * Called by the implementer before spawning the agent.
 */
function captureBaseline(proposalId) {
  const queue = loadQueue();
  const proposal = queue.find(p => p.id === proposalId);
  if (!proposal) return;

  proposal.baselineErrorRate = getCurrentErrorRate();
  proposal.baselineCapturedAt = new Date().toISOString();
  saveQueue(queue);
}

/**
 * Validate proposals that have been deployed for > 24 hours.
 * Called hourly by the scheduler.
 */
function validateDeployedProposals() {
  const queue = loadQueue();
  const now = Date.now();
  let validated = 0;

  for (const proposal of queue) {
    // Check deployed proposals that haven't been validated yet
    if (proposal.status !== 'deployed' && proposal.status !== 'monitoring') continue;
    if (proposal.validatedAt) continue;
    if (!proposal.deployedAt) continue;

    const hoursSinceDeployment = (now - new Date(proposal.deployedAt).getTime()) / (1000 * 60 * 60);

    // After 30 minutes: transition to monitoring (if no anomalies)
    if (hoursSinceDeployment >= 0.5 && proposal.status === 'deployed') {
      // Simple check: are there new errors mentioning this proposal's area?
      const currentErrors = getCurrentErrorRate();
      const baseline = proposal.baselineErrorRate || 0;

      if (currentErrors > baseline * 2 && currentErrors > 5) {
        // Significant error increase — flag as degraded
        proposal.status = 'degraded';
        proposal.degradedAt = new Date().toISOString();
        proposal.degradedReason = `Error rate increased from ${baseline} to ${currentErrors} after deployment`;
        console.log(`[validator] Degraded: ${proposal.name} — error rate spike`);
      } else {
        proposal.status = 'monitoring';
        console.log(`[validator] Monitoring: ${proposal.name} (30min check passed)`);
      }
      validated++;
    }

    // After 24 hours: final validation
    if (hoursSinceDeployment >= 24 && proposal.status === 'monitoring') {
      const currentErrors = getCurrentErrorRate();
      const baseline = proposal.baselineErrorRate || 0;

      if (currentErrors > baseline * 1.5 && currentErrors > 3) {
        proposal.status = 'degraded';
        proposal.degradedAt = new Date().toISOString();
        proposal.degradedReason = `Error rate elevated at 24h: ${currentErrors} vs baseline ${baseline}`;
        console.log(`[validator] Degraded at 24h: ${proposal.name}`);
      } else {
        proposal.status = 'validated';
        proposal.validatedAt = new Date().toISOString();
        console.log(`[validator] Validated: ${proposal.name} (24h check passed)`);
      }
      validated++;
    }
  }

  if (validated > 0) saveQueue(queue);
  return validated;
}

/**
 * Check for staged pattern files that need to be applied.
 * Called after pattern implementation agents complete.
 */
function applyStagePatterns() {
  const queue = loadQueue();
  const knowledgeDir = path.join(BASE_DIR, 'knowledge');
  let applied = 0;

  for (const proposal of queue) {
    if (proposal.status !== 'implementing') continue;
    if (!proposal._staging) continue;

    const { stagingPath, targetFile, safety } = proposal._staging;
    const fullStagingPath = path.join(BASE_DIR, stagingPath || `knowledge/staged-${proposal.id}.md`);

    if (!fs.existsSync(fullStagingPath)) continue; // Agent hasn't written yet

    try {
      const stagedContent = fs.readFileSync(fullStagingPath, 'utf8');

      // Basic validation: content is not empty and not significantly shorter
      if (stagedContent.length < 100) {
        console.log(`[validator] Staged file too short for ${proposal.name}, skipping`);
        continue;
      }

      const originalContent = fs.existsSync(targetFile) ? fs.readFileSync(targetFile, 'utf8') : '';
      if (stagedContent.length < originalContent.length * 0.5) {
        console.log(`[validator] Staged file lost >50% of content for ${proposal.name}, skipping`);
        continue;
      }

      // SECURITY: Semantic validation before applying
      if (originalContent) {
        const validation = validateStagedContent(originalContent, stagedContent);
        if (!validation.safe) {
          console.error(`[security] BLOCKED staged file for ${proposal.name}:`, validation.issues);
          logSecurityEvent('staged_file_blocked', { proposal: proposal.name, issues: validation.issues });
          proposal.status = 'blocked';
          proposal.blockReason = validation.issues.join('; ');
          applied++; // Count as processed so it doesn't retry
          continue;
        }
      }

      // SECURITY: Check for embedded secrets
      if (containsSecrets(stagedContent)) {
        console.error(`[security] BLOCKED: staged file contains embedded secrets for ${proposal.name}`);
        logSecurityEvent('secrets_in_staged_file', { proposal: proposal.name });
        proposal.status = 'blocked';
        proposal.blockReason = 'Staged file contains embedded secrets';
        continue;
      }

      // Apply
      fs.writeFileSync(targetFile, stagedContent, 'utf8');
      proposal.status = 'deployed';
      proposal.deployedAt = new Date().toISOString();
      applied++;

      // Git commit
      try {
        const { execSync } = require('child_process');
        execSync(`git add "${targetFile}" && git commit -m "pattern: ${proposal.name} (auto-implemented)"`, { cwd: BASE_DIR, timeout: 10000 });
      } catch (e) { /* git not available */ }

      // Clean up staging file
      try { fs.unlinkSync(fullStagingPath); } catch (e) { /* ignore */ }

      console.log(`[validator] Applied pattern: ${proposal.name} → ${targetFile}`);
    } catch (e) {
      console.error(`[validator] Failed to apply ${proposal.name}:`, e.message);
    }
  }

  if (applied > 0) saveQueue(queue);
  return applied;
}

module.exports = { captureBaseline, validateDeployedProposals, applyStagePatterns, getCurrentErrorRate };
