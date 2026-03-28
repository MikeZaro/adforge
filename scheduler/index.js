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

  // Feedback aggregation + drip email queue every 15 minutes
  setInterval(async () => {
    try {
      const { aggregateAllFeedback } = require('../services/feedback/feedbackAggregator');
      const results = aggregateAllFeedback();
      if (results.length > 0) console.log(`[feedback] Aggregated feedback for ${results.length} products`);
    } catch (e) { console.error('[feedback] Aggregation failed:', e.message); }

    // Process drip email queue
    try {
      const { processDripQueue } = require('../services/marketing/dripEngine');
      await processDripQueue();
    } catch (e) { console.error('[drip] Queue processing failed:', e.message); }

    // Process lead score trigger actions
    try {
      const { processAllLeadActions } = require('../services/marketing/leadActions');
      const actions = await processAllLeadActions();
      if (actions > 0) console.log(`[lead-actions] ${actions} actions triggered`);
    } catch (e) { console.error('[lead-actions] Failed:', e.message); }
  }, 15 * 60 * 1000);

  // Email reply processing every 5 minutes
  setInterval(async () => {
    try {
      const { checkForReplies } = require('../services/feedback/emailReplyProcessor');
      await checkForReplies();
    } catch (e) { /* email reply processing not critical */ }
  }, 5 * 60 * 1000);

  // Engagement collection + channel scoring + message extraction + A/B evaluation every 2 hours
  setInterval(async () => {
    try {
      const hour = new Date().getHours();
      if (hour < 6 || hour > 22) return;
      console.log('[distribution] Running engagement collection cycle...');
      const { collectAllEngagement } = require('../services/pipeline/engagementTracker');
      const { scoreChannels } = require('../services/pipeline/channelScoring');
      const { extractWinningMessages } = require('../services/pipeline/messageBank');
      const { evaluateAllTests } = require('../services/pipeline/abTestManager');

      await collectAllEngagement();
      scoreChannels();
      extractWinningMessages();
      evaluateAllTests();

      // Community reply monitoring (piggyback on engagement cycle)
      try {
        const { collectAllCommunityData } = require('../services/pipeline/communityMonitor');
        const replies = await collectAllCommunityData();
        if (replies > 0) console.log(`[community] Collected ${replies} new replies`);
      } catch (ce) { console.error('[community] Failed:', ce.message); }

      console.log('[distribution] Engagement cycle complete');
    } catch (e) { console.error('[distribution] Engagement cycle failed:', e.message); }
  }, 2 * 60 * 60 * 1000);

  // Trend collection every 6 hours
  setInterval(async () => {
    try {
      const hour = new Date().getHours();
      if (hour < 6 || hour > 22) return;
      console.log('[trends] Running trend collection...');
      const { generateTrendBrief } = require('../services/pipeline/trendCollector');
      const { loadPipelineState } = require('../services/pipeline/pipelineState');
      const state = loadPipelineState();
      const today = new Date().toISOString().split('T')[0];
      const dayState = state[today];

      if (dayState && dayState.slug && dayState.topProduct) {
        // Extract keywords from product name and marketing plan
        const keywords = dayState.topProduct.split(/[\s—–-]+/).filter(w => w.length > 3).slice(0, 5);
        // Try to extract subreddits from marketing plan
        const planFile = path.join(BASE_DIR, 'products', `${today}-${dayState.slug}`, 'MARKETING-PLAN.md');
        let subreddits = [];
        if (fs.existsSync(planFile)) {
          const plan = fs.readFileSync(planFile, 'utf8');
          const subMatches = plan.match(/r\/\w+/g);
          if (subMatches) subreddits = [...new Set(subMatches)].slice(0, 5);
        }
        await generateTrendBrief(dayState.slug, today, keywords, subreddits);
      }
    } catch (e) { console.error('[trends] Trend collection failed:', e.message); }
  }, 6 * 60 * 60 * 1000);

  // Landing page optimization every 12 hours
  setInterval(async () => {
    try {
      const hour = new Date().getHours();
      if (hour < 6 || hour > 22) return;
      const { runLandingOptimization } = require('../services/analytics/landingOptimizer');
      runLandingOptimization();
    } catch (e) { console.error('[landing-opt] Optimization failed:', e.message); }
  }, 12 * 60 * 60 * 1000);

  // Daily iteration sweep — ensure at least 1 iteration per deployed product per day
  let lastDailySweepHour = -1;
  setInterval(async () => {
    const hour = new Date().getHours();
    if (hour !== 9 || lastDailySweepHour === hour) return; // Only at 9 AM, once
    lastDailySweepHour = hour;
    try {
      console.log('[daily-iterate] Running daily iteration sweep...');
      const { ensureDailyIterations } = require('../services/pipeline/pipelineService');
      await ensureDailyIterations();
    } catch (e) { console.error('[daily-iterate] Sweep failed:', e.message); }
  }, 60 * 60 * 1000);

  // Meta-research: external intelligence scout — daily at 11 AM
  let lastMetaResearchHour = -1;
  setInterval(async () => {
    const hour = new Date().getHours();
    if (hour !== 11 || lastMetaResearchHour === hour) return;
    lastMetaResearchHour = hour;
    try {
      console.log('[meta-research] Running daily external intelligence scout...');
      const { runMetaResearch } = require('../services/pipeline/pipelineService');
      await runMetaResearch();
    } catch (e) { console.error('[meta-research] Failed:', e.message); }
  }, 60 * 60 * 1000);

  // Auto-approve proposals every 30 minutes
  setInterval(async () => {
    try {
      const hour = new Date().getHours();
      if (hour < 6 || hour > 22) return;
      const { scanAndApprove } = require('../services/selfmod/proposalAutoApprover');
      const approved = scanAndApprove();
      if (approved > 0) console.log(`[auto-approve] Approved ${approved} proposals`);
    } catch (e) { console.error('[auto-approve] Failed:', e.message); }
  }, 30 * 60 * 1000);

  // Implement proposals every 15 minutes
  setInterval(async () => {
    try {
      const hour = new Date().getHours();
      if (hour < 6 || hour > 22) return;
      const { dispatchNextProposal } = require('../services/selfmod/proposalImplementer');
      const result = await dispatchNextProposal();
      if (result) console.log(`[implementer] Dispatched: ${result.proposal} → ${result.result}`);

      // Also check for staged patterns to apply
      const { applyStagePatterns } = require('../services/selfmod/proposalValidator');
      applyStagePatterns();
    } catch (e) { console.error('[implementer] Failed:', e.message); }
  }, 15 * 60 * 1000);

  // Validate deployed proposals every hour
  setInterval(async () => {
    try {
      const { validateDeployedProposals } = require('../services/selfmod/proposalValidator');
      const validated = validateDeployedProposals();
      if (validated > 0) console.log(`[validator] Validated ${validated} proposals`);
    } catch (e) { console.error('[validator] Failed:', e.message); }
  }, 60 * 60 * 1000);

  // Daily funnel sweep at 10 AM — evaluate promotions and culling
  let lastFunnelSweepHour = -1;
  setInterval(async () => {
    const hour = new Date().getHours();
    if (hour !== 10 || lastFunnelSweepHour === hour) return;
    lastFunnelSweepHour = hour;
    try {
      console.log('[funnel] Running daily funnel sweep...');
      const { runFunnelSweep } = require('../services/pipeline/pipelineService');
      await runFunnelSweep();
    } catch (e) { console.error('[funnel] Sweep failed:', e.message); }
  }, 60 * 60 * 1000);

  // Daily competitor scan at 8 AM
  let lastCompetitorScanHour = -1;
  setInterval(async () => {
    const hour = new Date().getHours();
    if (hour !== 8 || lastCompetitorScanHour === hour) return;
    lastCompetitorScanHour = hour;
    try {
      const { scanAllCompetitors } = require('../services/pipeline/competitorMonitor');
      const scanned = await scanAllCompetitors();
      if (scanned > 0) console.log(`[competitor] Scanned ${scanned} products`);
    } catch (e) { console.error('[competitor] Scan failed:', e.message); }
  }, 60 * 60 * 1000);

  // Content repurposing check every 12 hours
  setInterval(async () => {
    try {
      const hour = new Date().getHours();
      if (hour < 6 || hour > 22) return;
      const { checkRepurposingOpportunities } = require('../services/pipeline/contentRepurposer');
      const spawned = await checkRepurposingOpportunities();
      if (spawned > 0) console.log(`[repurpose] Spawned ${spawned} repurposing agents`);
    } catch (e) { console.error('[repurpose] Failed:', e.message); }
  }, 12 * 60 * 60 * 1000);

  // Weekly marketing intelligence scout — Monday 7 AM
  let lastMktIntelDay = -1;
  setInterval(async () => {
    const now = new Date();
    const dayOfYear = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 86400000);
    if (now.getDay() !== 1 || now.getHours() !== 7 || lastMktIntelDay === dayOfYear) return;
    lastMktIntelDay = dayOfYear;
    try {
      console.log('[mkt-intel] Running weekly marketing intelligence scout...');
      const { runMarketingIntelligence } = require('../services/pipeline/marketingIntelligence');
      await runMarketingIntelligence();

      // Also run weekly cross-product audience sharing
      try {
        const { runCrossPromotionSweep } = require('../services/marketing/audienceSharing');
        await runCrossPromotionSweep();
      } catch (ce) { console.error('[cross-promo] Failed:', ce.message); }
    } catch (e) { console.error('[mkt-intel] Failed:', e.message); }
  }, 60 * 60 * 1000);

  // Marketing asset iteration sweep — daily at 9:30 AM
  let lastMktIterHour = -1;
  setInterval(async () => {
    const hour = new Date().getHours();
    const minute = new Date().getMinutes();
    if (hour !== 9 || minute < 30 || lastMktIterHour === hour) return;
    lastMktIterHour = hour;
    try {
      console.log('[mkt-iter] Running marketing asset iteration sweep...');
      const { ensureMarketingIterations } = require('../services/pipeline/marketingAssetIterator');
      await ensureMarketingIterations();
    } catch (e) { console.error('[mkt-iter] Sweep failed:', e.message); }
  }, 60 * 60 * 1000);

  console.log('  Scheduler: pipeline (3min), skills (1hr), promoter (6hr), patch-monitor (5min), feedback (15min), email-replies (5min), distribution+A/B+community (2hr), trends (6hr), landing-opt (12hr), repurpose (12hr), competitor (8AM), daily-iterate (9AM), mkt-asset-iter (9:30AM), funnel-sweep (10AM), meta-research (11AM), mkt-intel (Mon 7AM), auto-approve (30min), implement (15min), validate (1hr), log watcher (live)');
}

module.exports = { startScheduler };
