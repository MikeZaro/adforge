const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { loadEngagementData } = require('./engagementTracker');
const { spawnAgent } = require('../agents/agentService');
const { getPipelineDayState, savePipelineState, loadPipelineState } = require('./pipelineState');
const { getChannelIntelligence } = require('./channelScoring');
const { getMessageIntelligence } = require('./messageBank');

const MAX_ITERATIONS = 5;
const MIN_IMPRESSIONS = 100;
const MIN_HOURS_BETWEEN_ITERATIONS = 24;

/**
 * Score each posted piece of content by engagement performance.
 * Classifies as "winner" (top 25%), "average" (middle 50%), "underperformer" (bottom 25%).
 */
function scoreContentPerformance(slug, date) {
  const engagement = loadEngagementData(slug, date);
  if (!engagement || engagement.length === 0) return [];

  // Compute engagement rate for each post
  const scored = engagement
    .filter(e => e.metrics && (e.metrics.impressions > 0 || e.metrics.likes > 0))
    .map(e => {
      const m = e.metrics;
      const totalEngagement = (m.likes || 0) + (m.retweets || 0) + (m.replies || 0) + (m.quotes || 0);
      const impressions = m.impressions || 1;
      const engagementRate = totalEngagement / impressions;
      return {
        ...e,
        engagementRate,
        totalEngagement,
        conversions: e.conversions || 0
      };
    });

  if (scored.length === 0) return [];

  // Sort by engagement rate
  scored.sort((a, b) => b.engagementRate - a.engagementRate);

  const topCutoff = Math.ceil(scored.length * 0.25);
  const bottomCutoff = Math.floor(scored.length * 0.75);

  return scored.map((item, idx) => ({
    ...item,
    classification: idx < topCutoff ? 'winner' : idx >= bottomCutoff ? 'underperformer' : 'average'
  }));
}

/**
 * Generate an iteration brief showing what worked and what didn't.
 */
function generateIterationBrief(slug, date) {
  const scored = scoreContentPerformance(slug, date);
  if (scored.length === 0) return null;

  const winners = scored.filter(s => s.classification === 'winner');
  const underperformers = scored.filter(s => s.classification === 'underperformer');

  let brief = `# Content Performance — ${slug} (${date})\n\n`;
  brief += `## Performance Summary\n`;
  brief += `| Post | Platform | Impressions | Eng Rate | Conversions | Classification |\n`;
  brief += `|------|----------|-------------|----------|-------------|----------------|\n`;

  for (const item of scored) {
    brief += `| ${item.section || item.postId} | ${item.platform} | ${item.metrics.impressions} | ${(item.engagementRate * 100).toFixed(1)}% | ${item.conversions} | ${item.classification} |\n`;
  }

  brief += '\n';

  if (winners.length > 0) {
    brief += `## Winning Patterns (keep these)\n`;
    for (const w of winners) {
      brief += `- **${w.section}** (${w.platform}): ${(w.engagementRate * 100).toFixed(1)}% engagement, ${w.conversions} conversions\n`;
    }
    brief += '\n';
  }

  if (underperformers.length > 0) {
    brief += `## Underperformers (rewrite these)\n`;
    for (const u of underperformers) {
      brief += `- **${u.section}** (${u.platform}): ${(u.engagementRate * 100).toFixed(1)}% engagement, ${u.conversions} conversions\n`;
    }
    brief += '\n';
  }

  return brief;
}

/**
 * Check if content should be regenerated based on performance data.
 */
function shouldRegenerateContent(slug, date) {
  const state = loadPipelineState();
  const dayState = state[date];
  if (!dayState) return false;

  // Check circuit breaker
  if (!dayState.contentIteration) dayState.contentIteration = { status: 'pending', iteration: 0, lastIteratedAt: null };
  const iter = dayState.contentIteration;

  if (iter.iteration >= MAX_ITERATIONS) return false;
  if (iter.status === 'running') return false;

  // Check time since last iteration
  if (iter.lastIteratedAt) {
    const hoursSince = (Date.now() - new Date(iter.lastIteratedAt).getTime()) / (1000 * 60 * 60);
    if (hoursSince < MIN_HOURS_BETWEEN_ITERATIONS) return false;
  }

  // Check that we have enough engagement data
  const engagement = loadEngagementData(slug, date);
  if (!engagement || engagement.length === 0) return false;

  const totalImpressions = engagement.reduce((sum, e) => sum + ((e.metrics && e.metrics.impressions) || 0), 0);
  if (totalImpressions < MIN_IMPRESSIONS) return false;

  // Check for underperformers
  const scored = scoreContentPerformance(slug, date);
  const underperformers = scored.filter(s => s.classification === 'underperformer');
  return underperformers.length >= 2;
}

/**
 * Spawn a content iteration agent to rewrite underperforming content.
 */
async function spawnContentIteration(slug, date, state) {
  const dayState = getPipelineDayState(state, date);
  if (!dayState.contentIteration) dayState.contentIteration = { status: 'pending', iteration: 0, lastIteratedAt: null };
  const iter = dayState.contentIteration;

  const productName = dayState.topProduct || slug;
  const productDir = path.join(BASE_DIR, 'products', `${date}-${slug}`);
  const contentDir = path.join(productDir, 'content');

  // Generate iteration brief
  const iterBrief = generateIterationBrief(slug, date);
  if (!iterBrief) return 'skip';

  // Save iteration brief
  const iterBriefPath = path.join(contentDir, 'ITERATION-BRIEF.md');
  fs.writeFileSync(iterBriefPath, iterBrief, 'utf8');

  // Load additional intelligence
  const channelIntel = getChannelIntelligence() || '';
  const messageIntel = getMessageIntelligence() || '';

  // Check for trend brief
  const trendBriefPath = path.join(contentDir, 'TREND-BRIEF.md');
  const hasTrends = fs.existsSync(trendBriefPath);

  const task = `You are the Content agent running ITERATION ${iter.iteration + 1} for ${productName}.

CRITICAL: Read these files:
1. products/${date}-${slug}/content/ITERATION-BRIEF.md — Performance data showing what worked and what didn't
2. products/${date}-${slug}/content/CONTENT-PLAN.md — Current posting schedule
3. products/${date}-${slug}/MARKETING-PLAN.md — Target audience and messaging
4. research/${date}-pain-points.md — Original pain point evidence
${hasTrends ? `5. products/${date}-${slug}/content/TREND-BRIEF.md — Current trending topics on target platforms` : ''}

${channelIntel ? `## CHANNEL INTELLIGENCE\n${channelIntel}\n` : ''}
${messageIntel ? `## WINNING MESSAGE PATTERNS\n${messageIntel}\n` : ''}

## YOUR MISSION
1. Read the ITERATION-BRIEF.md to see which posts are winners vs underperformers
2. Keep all "winner" posts UNCHANGED — do not edit files where winning content lives
3. Rewrite all "underperformer" posts using patterns from winners + current trends
4. Create 2 NEW posts testing angles not yet tried
5. Update CONTENT-PLAN.md — append new schedule entries at the bottom (mark with "## Content Complete" at end)
6. Write new/revised posts to the appropriate content files

RULES:
- Use the same authentic founder voice as existing content
- Incorporate trending topics naturally — don't force them
- Each rewrite should test a different hook or angle
- Include the landing page URL in CTAs
- Mark iteration number in revised content for tracking

Go.`;

  iter.status = 'running';
  iter.iteration += 1;
  iter.startTime = new Date().toISOString();
  savePipelineState(state);

  const runId = await spawnAgent(`content-iter-${date}-${iter.iteration}`, 'claude-sonnet-4-6', 900, task, 'content', 'low');
  if (runId) {
    iter.runId = runId;
    savePipelineState(state);
    console.log(`[content-iter] Iteration ${iter.iteration} spawned for ${date}: ${productName}`);
  }

  return 'spawned';
}

/**
 * Check if content iteration should run and spawn if needed.
 */
async function checkAndIterateContent(date, state) {
  const dayState = getPipelineDayState(state, date);
  const slug = dayState.slug;
  if (!slug) return 'skip';

  if (!dayState.contentIteration) dayState.contentIteration = { status: 'pending', iteration: 0, lastIteratedAt: null };

  // Check if previous iteration completed (content plan updated)
  if (dayState.contentIteration.status === 'running') {
    const contentDir = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content');
    const planFile = path.join(contentDir, 'CONTENT-PLAN.md');
    if (fs.existsSync(planFile)) {
      const content = fs.readFileSync(planFile, 'utf8');
      // Check if plan was updated after iteration started
      const stats = fs.statSync(planFile);
      if (stats.mtime > new Date(dayState.contentIteration.startTime)) {
        dayState.contentIteration.status = 'complete';
        dayState.contentIteration.lastIteratedAt = new Date().toISOString();
        console.log(`[content-iter] Iteration ${dayState.contentIteration.iteration} complete for ${date}`);
      }
    }
    return dayState.contentIteration.status;
  }

  // Check if we should iterate
  if (!shouldRegenerateContent(slug, date)) return 'skip';

  return await spawnContentIteration(slug, date, state);
}

module.exports = {
  scoreContentPerformance,
  generateIterationBrief,
  shouldRegenerateContent,
  checkAndIterateContent,
  spawnContentIteration
};
