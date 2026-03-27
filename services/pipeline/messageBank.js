const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { loadPipelineState } = require('./pipelineState');
const { loadEngagementData } = require('./engagementTracker');

const BANK_FILE = path.join(BASE_DIR, 'knowledge', 'winning-messages.json');

function loadMessageBank() {
  if (fs.existsSync(BANK_FILE)) {
    try { return JSON.parse(fs.readFileSync(BANK_FILE, 'utf8')); } catch (e) { /* ignore */ }
  }
  return { hooks: [], ctas: [], angles: [], updatedAt: null };
}

function saveMessageBank(data) {
  const dir = path.dirname(BANK_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(BANK_FILE, JSON.stringify(data, null, 2), 'utf8');
}

function extractHook(content) {
  if (!content) return null;
  // First meaningful line that isn't a header or empty
  const lines = content.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#') && !l.startsWith('|') && !l.startsWith('---'));
  if (lines.length === 0) return null;
  // Clean markdown formatting
  return lines[0].replace(/^\*{1,2}/, '').replace(/\*{1,2}$/, '').replace(/^\d+[.)]\s*/, '').trim();
}

function extractCta(content) {
  if (!content) return null;
  const lines = content.split('\n').map(l => l.trim());
  // Look for lines with URLs or CTA-like phrases
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (line.match(/https?:\/\//) || line.match(/sign up|join|get started|try|check out|grab|claim/i)) {
      return line.replace(/^\*{1,2}/, '').replace(/\*{1,2}$/, '').trim();
    }
  }
  return null;
}

function classifyAngle(section, content) {
  const lower = (section + ' ' + (content || '')).toLowerCase();
  if (lower.includes('behind') || lower.includes('building') || lower.includes('journey')) return 'behind-the-scenes';
  if (lower.includes('problem') || lower.includes('pain') || lower.includes('struggle') || lower.includes('frustrated')) return 'problem-focused';
  if (lower.includes('launch') || lower.includes('introducing') || lower.includes('announcing')) return 'launch-announcement';
  if (lower.includes('how') || lower.includes('tutorial') || lower.includes('guide')) return 'educational';
  if (lower.includes('result') || lower.includes('saved') || lower.includes('case study')) return 'results-focused';
  return 'general';
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getSectionCandidates(section, contentRef) {
  const candidates = [];

  if (contentRef) {
    candidates.push(contentRef.trim());
    const threadMatch = contentRef.match(/Thread\s*(\d+)/i);
    const postMatch = contentRef.match(/Post\s*(\d+)/i);
    if (threadMatch) candidates.push(`Thread ${threadMatch[1]}`);
    if (postMatch) candidates.push(`Post ${postMatch[1]}`);
  }

  if (section) {
    const simplified = section.replace(/^day\d+-\w+-/, '').replace(/-/g, ' ').trim();
    if (simplified) candidates.push(simplified);
  }

  return [...new Set(candidates.filter(Boolean))];
}

function findSectionContent(content, candidates) {
  for (const candidate of candidates) {
    const regex = new RegExp(`## [^\\n]*${escapeRegex(candidate).replace(/\\ /g, '[\\\\s-]+')}[^\\n]*\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
    const match = content.match(regex);
    if (match) return match[1].trim();
  }

  return null;
}

function getPostContent(slug, date, section, contentRef) {
  const contentDir = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content');
  const files = ['twitter-threads.md', 'reddit-posts.md', 'linkedin-post.md', 'hacker-news.md'];
  const candidates = getSectionCandidates(section, contentRef);

  for (const file of files) {
    const filePath = path.join(contentDir, file);
    if (!fs.existsSync(filePath)) continue;
    const content = fs.readFileSync(filePath, 'utf8');

    const matched = findSectionContent(content, candidates);
    if (matched) {
      return matched;
    }
  }

  return null;
}

function extractWinningMessages() {
  const state = loadPipelineState();
  const allEngagement = [];

  // Collect all engagement data across products
  for (const [date, dayState] of Object.entries(state)) {
    if (!dayState.slug) continue;
    const engagement = loadEngagementData(dayState.slug, date);
    for (const post of engagement) {
      const totalEng = (post.metrics.likes || 0) + (post.metrics.retweets || 0) + (post.metrics.replies || 0) + (post.metrics.quotes || 0);
      allEngagement.push({ ...post, date, slug: dayState.slug, productName: dayState.topProduct || dayState.slug, totalEngagement: totalEng });
    }
  }

  if (allEngagement.length === 0) {
    console.log('[distribution] No engagement data to extract messages from');
    return loadMessageBank();
  }

  // Find median engagement
  const sorted = [...allEngagement].sort((a, b) => a.totalEngagement - b.totalEngagement);
  const median = sorted[Math.floor(sorted.length / 2)].totalEngagement;

  // Extract winning messages (above median)
  const winners = allEngagement.filter(e => e.totalEngagement > median || e.conversions > 0);
  const hooks = [];
  const ctas = [];
  const angleStats = new Map();

  for (const winner of winners) {
    const content = getPostContent(winner.slug, winner.date, winner.section, winner.contentRef);
    if (!content) continue;

    const hook = extractHook(content);
    if (hook && hook.length > 20) {
      hooks.push({
        text: hook,
        platform: winner.platform,
        contentType: winner.type,
        category: winner.slug,
        product: winner.productName,
        engagement: winner.totalEngagement,
        conversions: winner.conversions || 0
      });
    }

    const cta = extractCta(content);
    if (cta && cta.length > 10) {
      ctas.push({
        text: cta,
        platform: winner.platform,
        engagement: winner.totalEngagement,
        conversions: winner.conversions || 0
      });
    }

    const angle = classifyAngle(winner.section, content);
    if (!angleStats.has(angle)) {
      angleStats.set(angle, { type: angle, totalEngagement: 0, count: 0, totalConversions: 0 });
    }
    const a = angleStats.get(angle);
    a.totalEngagement += winner.totalEngagement;
    a.totalConversions += winner.conversions || 0;
    a.count++;
  }

  // Sort hooks by engagement
  hooks.sort((a, b) => b.engagement - a.engagement);

  // Build angles summary
  const angles = Array.from(angleStats.values()).map(a => ({
    type: a.type,
    avgEngagement: Math.round(a.totalEngagement / a.count),
    totalConversions: a.totalConversions,
    postCount: a.count
  })).sort((a, b) => b.avgEngagement - a.avgEngagement);

  const bank = { hooks: hooks.slice(0, 20), ctas: ctas.slice(0, 10), angles, updatedAt: new Date().toISOString() };
  saveMessageBank(bank);

  console.log(`[distribution] Message bank updated: ${hooks.length} hooks, ${ctas.length} CTAs, ${angles.length} angles`);
  return bank;
}

function getMessageIntelligence() {
  const bank = loadMessageBank();
  if (!bank.hooks || bank.hooks.length === 0) return '';

  let text = 'Winning hooks (reuse/adapt these patterns):\n';
  for (let i = 0; i < Math.min(bank.hooks.length, 5); i++) {
    const h = bank.hooks[i];
    text += `- "${h.text}" (${h.platform}, ${h.engagement} engagements, ${h.conversions} conversions)\n`;
  }

  if (bank.angles && bank.angles.length > 0) {
    text += '\nBest performing angles:\n';
    for (const a of bank.angles.slice(0, 3)) {
      text += `- ${a.type}: avg ${a.avgEngagement} engagement, ${a.totalConversions} conversions (${a.postCount} posts)\n`;
    }
  }

  return text;
}

/**
 * Suggest cross-platform adaptations of winning content.
 * When a post wins big on one platform, suggest adapting it for others.
 */
function getCrossPollinationSuggestions() {
  const state = loadPipelineState();
  const suggestions = [];
  const platformMap = { twitter: ['reddit', 'linkedin'], reddit: ['twitter', 'linkedin'], linkedin: ['twitter', 'reddit'] };

  for (const [date, dayState] of Object.entries(state)) {
    if (!dayState.slug) continue;
    const engagement = loadEngagementData(dayState.slug, date);

    // Find top performers per platform
    const byPlatform = {};
    for (const post of engagement) {
      if (!post.platform) continue;
      if (!byPlatform[post.platform]) byPlatform[post.platform] = [];
      const m = post.metrics || {};
      const totalEng = (m.likes || 0) + (m.retweets || 0) + (m.replies || 0) + (m.quotes || 0);
      const impressions = m.impressions || 1;
      byPlatform[post.platform].push({ ...post, totalEngagement: totalEng, engRate: totalEng / impressions });
    }

    for (const [platform, posts] of Object.entries(byPlatform)) {
      const sorted = posts.sort((a, b) => b.engRate - a.engRate);
      const topPost = sorted[0];
      if (!topPost || topPost.engRate < 0.02) continue; // Only suggest if 2%+ engagement rate

      const targets = platformMap[platform] || [];
      // Check which platforms this content hasn't been posted to
      const postedPlatforms = new Set(engagement.map(e => e.platform));
      const unposted = targets.filter(t => !postedPlatforms.has(t));

      for (const target of unposted) {
        const angle = classifyAngle(topPost.section || '', '');
        suggestions.push({
          source: `${platform} "${topPost.section || topPost.postId}" (${angle}, ${(topPost.engRate * 100).toFixed(1)}% engagement)`,
          target,
          product: dayState.topProduct || dayState.slug,
          date
        });
      }

      // Also suggest for platforms where existing content underperforms
      for (const target of targets.filter(t => postedPlatforms.has(t))) {
        const targetPosts = byPlatform[target] || [];
        const avgTargetEng = targetPosts.length > 0
          ? targetPosts.reduce((s, p) => s + p.engRate, 0) / targetPosts.length
          : 0;
        if (topPost.engRate > avgTargetEng * 2) {
          suggestions.push({
            source: `${platform} "${topPost.section || topPost.postId}" (${(topPost.engRate * 100).toFixed(1)}% eng)`,
            target,
            reason: `current ${target} avg is ${(avgTargetEng * 100).toFixed(1)}% — adapt winning ${platform} content`,
            product: dayState.topProduct || dayState.slug,
            date
          });
        }
      }
    }
  }

  return suggestions;
}

/**
 * Format cross-pollination suggestions for agent prompts.
 */
function getCrossPollinationIntelligence() {
  const suggestions = getCrossPollinationSuggestions();
  if (suggestions.length === 0) return '';

  let text = 'CROSS-PLATFORM ADAPTATION SUGGESTIONS:\n';
  for (const s of suggestions.slice(0, 5)) {
    text += `- ${s.source} → adapt for ${s.target}`;
    if (s.reason) text += ` (${s.reason})`;
    text += '\n';
  }
  return text;
}

module.exports = {
  extractWinningMessages,
  getMessageIntelligence,
  loadMessageBank,
  getCrossPollinationSuggestions,
  getCrossPollinationIntelligence
};
