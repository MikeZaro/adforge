const fs = require('fs');
const path = require('path');
const { BASE_DIR, CONFIG_DIR } = require('../../shared/config');
const { loadPipelineState } = require('./pipelineState');
const { normalizeWaitlistData } = require('../integrations/waitlistService');

function loadSocialConfig() {
  const configPath = path.join(CONFIG_DIR, 'social-config.json');
  if (fs.existsSync(configPath)) {
    try { return JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch (e) { return null; }
  }
  return null;
}

function loadEngagementData(slug, date) {
  const filePath = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content', 'ENGAGEMENT.json');
  if (fs.existsSync(filePath)) {
    try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch (e) { /* ignore */ }
  }
  return [];
}

function saveEngagementData(slug, date, data) {
  const dir = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content');
  if (!fs.existsSync(dir)) return;
  fs.writeFileSync(path.join(dir, 'ENGAGEMENT.json'), JSON.stringify(data, null, 2), 'utf8');
}

function loadPostedIds(slug, date) {
  const filePath = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content', 'POSTED-IDS.json');
  if (fs.existsSync(filePath)) {
    try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch (e) { /* ignore */ }
  }
  return [];
}

async function fetchTwitterEngagement(tweetIds) {
  const config = loadSocialConfig();
  if (!config || !config.twitter || !config.twitter.bearer_token) return [];

  const { TwitterApi } = require('twitter-api-v2');
  const client = new TwitterApi(config.twitter.bearer_token);

  const results = [];
  // Twitter API allows up to 100 tweet IDs per lookup
  const batchSize = 100;
  for (let i = 0; i < tweetIds.length; i += batchSize) {
    const batch = tweetIds.slice(i, i + batchSize);
    try {
      const response = await client.v2.tweets(batch, {
        'tweet.fields': 'public_metrics,created_at'
      });
      if (response.data) {
        for (const tweet of response.data) {
          const m = tweet.public_metrics || {};
          results.push({
            id: tweet.id,
            metrics: {
              impressions: m.impression_count || 0,
              likes: m.like_count || 0,
              retweets: m.retweet_count || 0,
              replies: m.reply_count || 0,
              quotes: m.quote_count || 0,
              bookmarks: m.bookmark_count || 0
            }
          });
        }
      }
    } catch (e) {
      console.error(`[engagement] Twitter API error:`, e.message);
    }
  }
  return results;
}

async function collectEngagementForProduct(date, slug) {
  const postedIds = loadPostedIds(slug, date);
  if (postedIds.length === 0) return [];

  const twitterIds = postedIds.filter(p => p.platform === 'twitter').map(p => p.id);
  const twitterMetrics = twitterIds.length > 0 ? await fetchTwitterEngagement(twitterIds) : [];

  // Merge metrics with posted data
  const existing = loadEngagementData(slug, date);
  const engagementMap = new Map(existing.map(e => [e.postId, e]));

  for (const posted of postedIds) {
    const metrics = twitterMetrics.find(t => t.id === posted.id);
    const entry = engagementMap.get(posted.id) || {
      postId: posted.id,
      platform: posted.platform,
      section: posted.section,
      type: posted.type,
      contentRef: posted.contentRef || null,
      postedAt: posted.postedAt,
      metrics: { impressions: 0, likes: 0, retweets: 0, replies: 0, quotes: 0, bookmarks: 0 },
      conversions: 0
    };

    if (metrics) {
      entry.metrics = metrics.metrics;
    }
    if (posted.contentRef && !entry.contentRef) {
      entry.contentRef = posted.contentRef;
    }

    entry.fetchedAt = new Date().toISOString();
    engagementMap.set(posted.id, entry);
  }

  // Count conversions from waitlist data
  const waitlistFile = path.join(BASE_DIR, 'products', 'waitlists', `${slug}.json`);
  if (fs.existsSync(waitlistFile)) {
    try {
      const waitlist = normalizeWaitlistData(JSON.parse(fs.readFileSync(waitlistFile, 'utf8'))).emails;
      for (const entry of engagementMap.values()) {
        entry.conversions = waitlist.filter(w => w.utmContent && w.utmContent === entry.section).length;
      }
    } catch (e) { /* ignore */ }
  }

  const data = Array.from(engagementMap.values());
  saveEngagementData(slug, date, data);
  return data;
}

async function collectAllEngagement() {
  const state = loadPipelineState();
  let totalProducts = 0;

  for (const [date, dayState] of Object.entries(state)) {
    if (!dayState.slug) continue;
    if (!dayState.socialPost || !['active', 'complete'].includes(dayState.socialPost.status)) continue;

    try {
      const data = await collectEngagementForProduct(date, dayState.slug);
      if (data.length > 0) totalProducts++;
    } catch (e) {
      console.error(`[engagement] Failed for ${date}/${dayState.slug}:`, e.message);
    }
  }

  console.log(`[distribution] Collected engagement for ${totalProducts} products`);
  return totalProducts;
}

module.exports = {
  loadEngagementData,
  saveEngagementData,
  fetchTwitterEngagement,
  collectEngagementForProduct,
  collectAllEngagement
};
