/**
 * Content Repurposer — Takes winning content from one platform and adapts it for others.
 * Multiplies content output without proportional cost increase.
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { spawnAgent } = require('../agents/agentService');

/**
 * Identify top-performing content that has no equivalent on other platforms.
 */
function identifyRepurposeCandidates(slug, date) {
  const contentDir = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content');
  const engPath = path.join(contentDir, 'ENGAGEMENT.json');
  if (!fs.existsSync(engPath)) return [];

  let engagement;
  try { engagement = JSON.parse(fs.readFileSync(engPath, 'utf8')); } catch (e) { return []; }
  if (!Array.isArray(engagement) || engagement.length < 3) return [];

  // Score each post by engagement rate
  const scored = engagement
    .filter(e => e.metrics)
    .map(e => {
      const m = e.metrics;
      const totalEng = (m.likes || 0) + (m.retweets || 0) + (m.replies || 0) + (m.quotes || 0) + (m.ups || 0) + (m.num_comments || 0);
      const impressions = m.impressions || (m.ups ? m.ups * 10 : 1);
      return { ...e, engRate: totalEng / Math.max(impressions, 1), totalEng };
    })
    .sort((a, b) => b.engRate - a.engRate);

  // Find the median
  const median = scored[Math.floor(scored.length / 2)].engRate;

  // Winners are above median with meaningful engagement
  const winners = scored.filter(s => s.engRate > median && s.totalEng >= 5);
  if (winners.length === 0) return [];

  // Check which platforms each winner is on
  const allPlatforms = new Set(['twitter', 'reddit', 'linkedin']);
  const postedPlatforms = new Set(engagement.map(e => e.platform));

  const candidates = [];
  for (const winner of winners.slice(0, 3)) {
    const missingPlatforms = [...allPlatforms].filter(p => p !== winner.platform && postedPlatforms.has(p));
    if (missingPlatforms.length === 0) continue;

    // Get the actual content
    const content = getPostContent(contentDir, winner);
    if (!content) continue;

    candidates.push({
      sourcePlatform: winner.platform,
      sourceSection: winner.section || winner.postId,
      sourceContent: content,
      engRate: winner.engRate,
      totalEng: winner.totalEng,
      targetPlatforms: missingPlatforms
    });
  }

  return candidates;
}

function getPostContent(contentDir, post) {
  const fileMap = {
    twitter: ['twitter-threads.md', 'twitter-posts.md'],
    reddit: ['reddit-posts.md'],
    linkedin: ['linkedin-post.md', 'linkedin-posts.md']
  };
  const files = fileMap[post.platform] || [];
  for (const file of files) {
    const filePath = path.join(contentDir, file);
    if (!fs.existsSync(filePath)) continue;
    const content = fs.readFileSync(filePath, 'utf8');
    // Try to find the section
    const section = post.section || post.postId || '';
    const regex = new RegExp(`## [^\\n]*${section.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}[^\\n]*\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
    const match = content.match(regex);
    if (match) return match[1].trim();
    // Fallback: return first section
    const first = content.match(/## [^\n]+\n([\s\S]*?)(?=\n## |$)/);
    if (first) return first[1].trim();
  }
  return null;
}

const PLATFORM_CONSTRAINTS = {
  twitter: 'Twitter/X: Max 280 characters per tweet. Thread format: numbered tweets. Casual, punchy tone. Use line breaks for readability.',
  reddit: 'Reddit: Value-first, no hard sell. Title is critical. Long-form body welcome. Authentic, conversational tone. Mention the subreddit community.',
  linkedin: 'LinkedIn: Professional but human. Longer posts perform well (1000-1500 chars). Start with a hook. Use line breaks between paragraphs. End with a question or CTA.'
};

/**
 * Spawn a haiku agent to repurpose winning content for a target platform.
 */
async function spawnRepurposeAgent(slug, date, candidate) {
  const productDir = path.join(BASE_DIR, 'products', `${date}-${slug}`);
  const contentDir = path.join(productDir, 'content');

  for (const targetPlatform of candidate.targetPlatforms) {
    const task = `You are a content adaptation specialist. Take this high-performing ${candidate.sourcePlatform} post and adapt it for ${targetPlatform}.

## Source Content (${candidate.sourcePlatform}, ${(candidate.engRate * 100).toFixed(1)}% engagement rate)
${candidate.sourceContent}

## Target Platform Constraints
${PLATFORM_CONSTRAINTS[targetPlatform] || ''}

## Instructions
1. Keep the core hook that made this content successful
2. Adapt the format and tone for ${targetPlatform}
3. Include a CTA with the landing page URL
4. Write the adapted content directly — no meta-commentary

## Output
Write the adapted content to: ${contentDir.replace(/\\/g, '/')}/${targetPlatform}-repurposed.md

Use this format:
## repurposed-from-${candidate.sourcePlatform}
${targetPlatform === 'reddit' ? '**Subreddit:** r/[relevant]\n**Title:** [title]\n**Body:**\n' : ''}[adapted content]
`;

    const label = `repurpose-${slug}-${candidate.sourcePlatform}-to-${targetPlatform}`;
    await spawnAgent(label, 'claude-haiku-4-5', 300, task, 'content', 'low');
    console.log(`[repurpose] Spawned: ${candidate.sourcePlatform} → ${targetPlatform} for ${slug}`);
  }
}

/**
 * Check all products for repurposing opportunities. Called from scheduler.
 */
async function checkRepurposingOpportunities() {
  const { loadPipelineState } = require('./pipelineState');
  const state = loadPipelineState();
  let spawned = 0;

  for (const [date, dayState] of Object.entries(state)) {
    if (!dayState || !dayState.slug) continue;
    if (!dayState.socialPost || dayState.socialPost.status === 'pending') continue;
    if (dayState.funnelStage === 'graveyard') continue;

    const candidates = identifyRepurposeCandidates(dayState.slug, date);
    for (const candidate of candidates.slice(0, 2)) {
      await spawnRepurposeAgent(dayState.slug, date, candidate);
      spawned++;
    }
  }

  return spawned;
}

module.exports = { identifyRepurposeCandidates, spawnRepurposeAgent, checkRepurposingOpportunities };
