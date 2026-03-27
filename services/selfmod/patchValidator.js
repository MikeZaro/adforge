/**
 * Patch Validator
 *
 * Backup, syntax validation, rollback, and git commit for self-patches.
 */

const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);
const { BASE_DIR, KNOWLEDGE_DIR } = require('../../shared/config');

const BACKUPS_DIR = path.join(BASE_DIR, 'backups');
const PATCH_LOG_PATH = path.join(KNOWLEDGE_DIR, 'patch-log.json');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// ===== BACKUP =====

function createBackup(filePath) {
  ensureDir(BACKUPS_DIR);
  const timestamp = Date.now();
  const filename = path.basename(filePath);
  const backupPath = path.join(BACKUPS_DIR, `${timestamp}-${filename}`);
  fs.copyFileSync(filePath, backupPath);
  console.log(`[patch] Backup created: ${backupPath}`);
  return backupPath;
}

// ===== SYNTAX VALIDATION =====

async function validateSyntax(filePath) {
  const ext = path.extname(filePath).toLowerCase();

  // Markdown — always valid
  if (ext === '.md') return { valid: true, error: null };

  // JSON — parse check
  if (ext === '.json') {
    try {
      JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return { valid: true, error: null };
    } catch (e) {
      return { valid: false, error: `JSON parse error: ${e.message}` };
    }
  }

  // JavaScript — node --check
  if (ext === '.js') {
    try {
      await execPromise(`node --check "${filePath}"`, { timeout: 10000 });
      return { valid: true, error: null };
    } catch (e) {
      return { valid: false, error: e.stderr || e.message };
    }
  }

  // Unknown type — assume valid but warn
  return { valid: true, error: null };
}

// ===== ROLLBACK =====

function rollback(filePath, backupPath) {
  if (!fs.existsSync(backupPath)) {
    console.error(`[patch] Backup not found for rollback: ${backupPath}`);
    return false;
  }

  fs.copyFileSync(backupPath, filePath);
  console.log(`[patch] Rolled back ${filePath} from ${backupPath}`);

  // Log the rollback
  logPatchEvent(filePath, 'rolled-back', `Restored from ${path.basename(backupPath)}`);
  return true;
}

// ===== GIT COMMIT =====

async function gitCommitPatch(filePath, message) {
  try {
    const relativePath = path.relative(BASE_DIR, filePath).replace(/\\/g, '/');

    // Check for unstaged changes to this file first
    const { stdout: status } = await execPromise(
      `git status --porcelain "${relativePath}"`,
      { cwd: BASE_DIR, timeout: 10000 }
    );

    if (!status.trim()) {
      console.log(`[patch] No changes to commit for ${relativePath}`);
      return null;
    }

    await execPromise(
      `git add "${relativePath}"`,
      { cwd: BASE_DIR, timeout: 10000 }
    );

    const commitMsg = `[self-patch] ${message}`;
    const { stdout } = await execPromise(
      `git commit -m "${commitMsg.replace(/"/g, '\\"')}"`,
      { cwd: BASE_DIR, timeout: 15000 }
    );

    const hashMatch = stdout.match(/\[[\w-]+\s+([a-f0-9]+)\]/);
    const hash = hashMatch ? hashMatch[1] : 'unknown';
    console.log(`[patch] Committed: ${hash} — ${commitMsg}`);
    return hash;
  } catch (e) {
    console.error(`[patch] Git commit failed:`, e.message);
    return null;
  }
}

// ===== PATCH LOG =====

function loadPatchLog() {
  if (fs.existsSync(PATCH_LOG_PATH)) {
    try { return JSON.parse(fs.readFileSync(PATCH_LOG_PATH, 'utf8')); }
    catch (e) { return { patches: [] }; }
  }
  return { patches: [] };
}

function savePatchLog(log) {
  ensureDir(KNOWLEDGE_DIR);
  log.lastUpdated = new Date().toISOString();
  fs.writeFileSync(PATCH_LOG_PATH, JSON.stringify(log, null, 2));
}

function logPatch(patchId, filePath, description, backupPath) {
  const log = loadPatchLog();
  log.patches.push({
    id: patchId,
    file: path.relative(BASE_DIR, filePath),
    description,
    backupPath: path.relative(BASE_DIR, backupPath),
    appliedAt: new Date().toISOString(),
    commitHash: null,
    status: 'applied',
    validatedAt: null,
    errorCountBefore: 0,
    errorCountAfter: 0
  });
  savePatchLog(log);
}

function updatePatchStatus(patchId, updates) {
  const log = loadPatchLog();
  const patch = log.patches.find(p => p.id === patchId);
  if (patch) Object.assign(patch, updates);
  savePatchLog(log);
}

function logPatchEvent(filePath, status, description) {
  const log = loadPatchLog();
  // Find most recent patch for this file
  const relPath = path.relative(BASE_DIR, filePath);
  const patch = [...log.patches].reverse().find(p => p.file === relPath);
  if (patch) {
    patch.status = status;
    patch.description += ` | ${description}`;
    savePatchLog(log);
  }
}

function getPatchStats() {
  const log = loadPatchLog();
  const patches = log.patches;
  const total = patches.length;
  const validated = patches.filter(p => p.status === 'validated').length;
  const rolledBack = patches.filter(p => p.status === 'rolled-back').length;
  const applied = patches.filter(p => p.status === 'applied').length;

  return {
    total,
    validated,
    rolledBack,
    applied,
    successRate: total > 0 ? ((validated / total) * 100).toFixed(1) + '%' : 'N/A',
    patches: patches.slice(-20) // Last 20 for display
  };
}

module.exports = {
  createBackup,
  validateSyntax,
  rollback,
  gitCommitPatch,
  loadPatchLog,
  logPatch,
  updatePatchStatus,
  getPatchStats
};
