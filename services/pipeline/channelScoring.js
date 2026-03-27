const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { loadPipelineState } = require('./pipelineState');
const { loadEngagementData } = require('./engagementTracker');

const SCORES_FILE = path.join(BASE_DIR, 'knowledge', 'channel-scores.json');

function loadChannelScores() {
  if (fs.existsSync(SCORES_FILE)) {
    try { return JSON.parse(fs.readFileSync(SCORES_FILE, 'utf8')); } catch (e) { /* ignore */ }
  }
  return { channels: [], updatedAt: null };
}

function saveChannelScores(data) {
  const dir = path.dirname(SCORES_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(SCORES_FILE, JSON.stringify(data, null, 2), 'utf8');
}

function scoreChannels() {
  const state = loadPipelineState();
  const channelMap = new Map(); // key: "platform:contentType"

  for (const [date, dayState] of Object.entries(state)) {
    if (!dayState.slug) continue;
    if (!dayState.socialPost || !['active', 'complete'].includes(dayState.socialPost.status)) continue;

    const engagement = loadEngagementData(dayState.slug, date);
    if (engagement.length === 0) continue;

    for (const post of engagement) {
      const key = `${post.platform}:${post.type}`;
      if (!channelMap.has(key)) {
        channelMap.set(key, {
          platform: post.platform,
          contentType: post.type,
          totalImpressions: 0,
          totalEngagement: 0,
          totalConversions: 0,
          postCount: 0,
          products: []
        });
      }

      const ch = channelMap.get(key);
      const eng = (post.metrics.likes || 0) + (post.metrics.retweets || 0) + (post.metrics.replies || 0) + (post.metrics.quotes || 0);
      ch.totalImpressions += post.metrics.impressions || 0;
      ch.totalEngagement += eng;
      ch.totalConversions += post.conversions || 0;
      ch.postCount++;

      if (!ch.products.includes(dayState.slug)) {
        ch.products.push(dayState.slug);
      }
    }
  }

  // Compute scores
  const channels = [];
  for (const ch of channelMap.values()) {
    const engagementRate = ch.totalImpressions > 0 ? ch.totalEngagement / ch.totalImpressions : 0;
    const conversionRate = ch.totalImpressions > 0 ? ch.totalConversions / ch.totalImpressions : 0;

    // Weighted score: 50% conversion rate, 30% engagement rate, 20% volume
    const volumeScore = Math.min(ch.postCount / 10, 1) * 20;
    const engScore = Math.min(engagementRate / 0.05, 1) * 30; // 5% engagement = perfect
    const convScore = Math.min(conversionRate / 0.03, 1) * 50; // 3% conversion = perfect

    channels.push({
      platform: ch.platform,
      contentType: ch.contentType,
      score: Math.round((volumeScore + engScore + convScore) * 10) / 10,
      postCount: ch.postCount,
      totalImpressions: ch.totalImpressions,
      engagementRate: Math.round(engagementRate * 10000) / 100,
      conversionRate: Math.round(conversionRate * 10000) / 100,
      totalConversions: ch.totalConversions,
      products: ch.products
    });
  }

  // Sort by score descending
  channels.sort((a, b) => b.score - a.score);

  const result = { channels, updatedAt: new Date().toISOString() };
  saveChannelScores(result);

  console.log(`[distribution] Channel scores updated: ${channels.length} channels ranked`);
  return result;
}

function getChannelRankings() {
  const data = loadChannelScores();
  return data.channels || [];
}

function getChannelIntelligence() {
  const rankings = getChannelRankings();
  if (rankings.length === 0) return '';

  let text = 'Top performing channels (ranked by conversion):\n';
  for (let i = 0; i < Math.min(rankings.length, 10); i++) {
    const ch = rankings[i];
    text += `${i + 1}. ${ch.platform} ${ch.contentType}s -- ${ch.conversionRate}% conversion, ${ch.engagementRate}% engagement (${ch.postCount} posts)\n`;
  }
  return text;
}

module.exports = {
  scoreChannels,
  getChannelRankings,
  getChannelIntelligence,
  loadChannelScores
};
