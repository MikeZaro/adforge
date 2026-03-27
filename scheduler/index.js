const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

const BASE_DIR = path.join(__dirname, '..');
const TASKS_DIR = path.join(BASE_DIR, 'dashboard', 'tasks');

// checkPipeline will be injected at startup
let checkPipeline = null;
let pipelineCheckQueued = false;

function startScheduler(services) {
  checkPipeline = services.checkPipeline;

  // Pipeline check every 3 minutes
  setInterval(() => {
    checkPipeline().catch(err => console.error('[scheduler] Pipeline check failed:', err.message));
  }, 3 * 60 * 1000);

  // Skill discovery every hour (6AM-10PM)
  setInterval(async () => {
    try {
      const hour = new Date().getHours();
      if (hour < 6 || hour > 22) return;
      console.log('[skills] Running hourly skill discovery...');
      const { stdout } = await execPromise(
        `node "${path.join(BASE_DIR, 'scripts', 'self-improve.js')}" --step discover`,
        { cwd: BASE_DIR, timeout: 30000 }
      );
      const lines = stdout.split('\n').filter(l => l.includes('Proposed:'));
      if (lines.length > 0) console.log('[skills]', lines[0].trim());
      else console.log('[skills] No new skill proposed this hour');
    } catch (e) { console.error('[skills] Discovery failed:', e.message); }
  }, 60 * 60 * 1000);

  // Watch agent logs for completion
  if (!fs.existsSync(TASKS_DIR)) fs.mkdirSync(TASKS_DIR, { recursive: true });

  fs.watch(TASKS_DIR, { persistent: false }, (eventType, filename) => {
    if (!filename || !filename.endsWith('.log') || pipelineCheckQueued) return;

    try {
      const logPath = path.join(TASKS_DIR, filename);
      if (!fs.existsSync(logPath)) return;
      const content = fs.readFileSync(logPath, 'utf8');
      if (!content.includes('EXIT_CODE=')) return;

      console.log(`[watcher] Agent finished (${filename}) — triggering pipeline check`);
      pipelineCheckQueued = true;
      setTimeout(async () => {
        pipelineCheckQueued = false;
        try { await checkPipeline(); } catch (e) { console.error('[watcher] Pipeline check failed:', e.message); }
      }, 5000);
    } catch (e) { /* ignore */ }
  });

  // Learning promotion every 6 hours
  setInterval(async () => {
    try {
      const { runPromotionCycle } = require('../services/selfmod/learningPromoter');
      const result = await runPromotionCycle();
      if (result.promoted > 0) console.log(`[promoter] Promoted ${result.promoted} learnings`);
    } catch (e) { console.error('[promoter] Promotion cycle failed:', e.message); }
  }, 6 * 60 * 60 * 1000);

  // Patch monitoring every 5 minutes
  setInterval(async () => {
    try {
      const { checkPatches } = require('../services/selfmod/patchMonitor');
      await checkPatches();
    } catch (e) { /* patchMonitor not critical */ }
  }, 5 * 60 * 1000);

  // Watch for self-patch agent completion
  fs.watch(TASKS_DIR, { persistent: false }, (eventType, filename) => {
    if (!filename || !filename.startsWith('self-patch-') || !filename.endsWith('.log')) return;
    try {
      const logPath = path.join(TASKS_DIR, filename);
      if (!fs.existsSync(logPath)) return;
      const content = fs.readFileSync(logPath, 'utf8');
      if (!content.includes('EXIT_CODE=')) return;
      const patchId = filename.replace('.log', '');
      console.log(`[watcher] Self-patch agent finished (${patchId}) — applying patch`);
      const { applySelfPatch } = require('../services/selfmod/selfPatcher');
      applySelfPatch(patchId).catch(e => console.error('[self-patch] Apply failed:', e.message));
    } catch (e) { /* ignore */ }
  });

  console.log('  Scheduler: pipeline (3min), skills (1hr), promoter (6hr), patch-monitor (5min), log watcher (live)');
}

module.exports = { startScheduler };
