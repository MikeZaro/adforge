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

async function fetchRedditEngagement(postIds) {
  const config = loadSocialConfig();
  if (!config || !config.reddit || !config.reddit.client_id) return [];

  try {
    const Snoowrap = require('snoowrap');
    const client = new Snoowrap({
      userAgent: config.reddit.user_agent || 'adforge:v1.0',
      clientId: config.reddit.client_id,
      clientSecret: config.reddit.client_secret,
      username: config.reddit.username,
      password: config.reddit.password
    });

    const results = [];
    for (const postId of postIds) {
      try {
        const submission = await client.getSubmission(postId.replace(/^t3_/, '')).fetch();
        results.push({
          id: postId,
          metrics: {
            impressions: submission.view_count || submission.score * 10, // Reddit doesn't expose view count to API; estimate
            likes: submission.ups || 0,
            retweets: submission.num_crossposts || 0,
            replies: submission.num_comments || 0,
            quotes: 0,
            bookmarks: 0
          }
        });
        await new Promise(r => setTimeout(r, 1500)); // Respect rate limits
      } catch (e) {
        console.error(`[engagement] Reddit fetch failed for ${postId}:`, e.message);
      }
    }
    return results;
  } catch (e) {
    console.error('[engagement] Reddit engagement error:', e.message);
    return [];
  }
}

async function fetchLinkedInEngagement(postIds) {
  const config = loadSocialConfig();
  if (!config || !config.linkedin || !config.linkedin.access_token) return [];

  const https = require('https');
  const results = [];

  for (const postId of postIds) {
    try {
      const data = await new Promise((resolve, reject) => {
        const urn = encodeURIComponent(postId);
        const req = https.get({
          hostname: 'api.linkedin.com',
          path: `/v2/socialActions/${urn}`,
          headers: {
            'Authorization': `Bearer ${config.linkedin.access_token}`,
            'X-Restli-Protocol-Version': '2.0.0'
          }
        }, (res) => {
          let body = '';
          res.on('data', chunk => { body += chunk; });
          res.on('end', () => {
            if (res.statusCode === 200) {
              try { resolve(JSON.parse(body)); } catch (e) { resolve(null); }
            } else {
              resolve(null);
            }
          });
        });
        req.on('error', () => resolve(null));
      });

      if (data) {
        results.push({
          id: postId,
          metrics: {
            impressions: 0, // LinkedIn doesn't expose impressions via this endpoint for personal profiles
            likes: (data.likesSummary && data.likesSummary.totalLikes) || 0,
            retweets: 0,
            replies: (data.commentsSummary && data.commentsSummary.totalFirstLevelComments) || 0,
            quotes: 0,
            bookmarks: 0
          }
        });
      }
    } catch (e) {
      console.error(`[engagement] LinkedIn fetch failed for ${postId}:`, e.message);
    }
  }
  return results;
}

async function collectEngagementForProduct(date, slug) {
  const postedIds = loadPostedIds(slug, date);
  if (postedIds.length === 0) return [];

  // Fetch engagement from all platforms
  const twitterIds = postedIds.filter(p => p.platform === 'twitter').map(p => p.id);
  const twitterMetrics = twitterIds.length > 0 ? await fetchTwitterEngagement(twitterIds) : [];

  const redditIds = postedIds.filter(p => p.platform === 'reddit').map(p => p.id || p.postId).filter(Boolean);
  const redditMetrics = redditIds.length > 0 ? await fetchRedditEngagement(redditIds) : [];

  const linkedInIds = postedIds.filter(p => p.platform === 'linkedin').map(p => p.id || p.postId).filter(Boolean);
  const linkedInMetrics = linkedInIds.length > 0 ? await fetchLinkedInEngagement(linkedInIds) : [];

  const allMetrics = [...twitterMetrics, ...redditMetrics, ...linkedInMetrics];

  // Merge metrics with posted data
  const existing = loadEngagementData(slug, date);
  const engagementMap = new Map(existing.map(e => [e.postId, e]));

  for (const posted of postedIds) {
    const postIdentifier = posted.id || posted.postId;
    const metrics = allMetrics.find(t => t.id === postIdentifier);
    const entry = engagementMap.get(postIdentifier) || {
      postId: postIdentifier,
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
    engagementMap.set(postIdentifier, entry);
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

/**
 * Compute attribution data — which posts drove which signups.
 * Cross-references POSTED-IDS.json with waitlist UTM data.
 */
function computeAttributionData(slug, date) {
  const contentDir = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content');
  const postedIdsFile = path.join(contentDir, 'POSTED-IDS.json');
  const waitlistFile = path.join(BASE_DIR, 'products', 'waitlists', `${slug}.json`);

  if (!fs.existsSync(postedIdsFile) || !fs.existsSync(waitlistFile)) return [];

  let postedIds, waitlist;
  try {
    postedIds = JSON.parse(fs.readFileSync(postedIdsFile, 'utf8'));
    waitlist = JSON.parse(fs.readFileSync(waitlistFile, 'utf8'));
  } catch (e) { return []; }

  const attribution = [];

  for (const post of postedIds) {
    const section = post.section || '';
    const platform = post.platform || '';

    // Count signups where utmContent matches this post's section
    const signups = waitlist.filter(w =>
      (w.utmContent && w.utmContent === section) ||
      (w.utmSource && w.utmSource === platform && w.utmCampaign && w.utmCampaign.includes(slug))
    );

    const qualified = signups.filter(w => w.leadTier === 'hot' || w.leadTier === 'warm');

    // Load engagement metrics for this post
    const engData = loadEngagementData(slug, date);
    const metrics = engData.find(e => e.section === section || (e.postId === post.id));

    attribution.push({
      section,
      platform,
      postId: post.id,
      postedAt: post.postedAt,
      signups: signups.length,
      qualifiedLeads: qualified.length,
      engagement: metrics && metrics.metrics ? {
        impressions: metrics.metrics.impressions || 0,
        likes: (metrics.metrics.likes || 0) + (metrics.metrics.ups || 0),
        replies: (metrics.metrics.replies || 0) + (metrics.metrics.num_comments || 0)
      } : null,
      conversionRate: metrics && metrics.metrics && metrics.metrics.impressions > 0
        ? ((signups.length / metrics.metrics.impressions) * 100).toFixed(2) + '%'
        : 'N/A'
    });
  }

  return attribution.sort((a, b) => b.signups - a.signups);
}

module.exports = {
  loadEngagementData,
  saveEngagementData,
  fetchTwitterEngagement,
  collectEngagementForProduct,
  collectAllEngagement,
  computeAttributionData
};
