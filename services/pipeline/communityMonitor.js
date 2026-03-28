/**
 * Community Reply Monitor — Fetches replies and comments on posted social content.
 * Flags high-value replies (questions, complaints, feature requests).
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR, CONFIG_DIR } = require('../../shared/config');

let socialConfig = null;

function loadSocialConfig() {
  if (socialConfig) return socialConfig;
  try {
    const configPath = path.join(CONFIG_DIR, 'social-config.json');
    if (fs.existsSync(configPath)) socialConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (e) { /* ignore */ }
  return socialConfig;
}

function loadPostedIds(contentDir) {
  const file = path.join(contentDir, 'POSTED-IDS.json');
  if (!fs.existsSync(file)) return [];
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return []; }
}

function loadCommunityData(contentDir) {
  const file = path.join(contentDir, 'COMMUNITY.json');
  if (!fs.existsSync(file)) return [];
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return []; }
}

function saveCommunityData(contentDir, data) {
  fs.writeFileSync(path.join(contentDir, 'COMMUNITY.json'), JSON.stringify(data, null, 2), 'utf8');
}

// ---------------------------------------------------------------------------
// Flag detection — keyword-based classification
// ---------------------------------------------------------------------------

const FLAG_PATTERNS = {
  question: [/\?/, /\bhow\b/i, /\bwhen\b/i, /\bwhat\b/i, /\bwhy\b/i, /\bcan\s+(you|i|it)\b/i, /\bdoes\b/i, /\bis\s+(there|this|it)\b/i],
  complaint: [/\bdoesn'?t\s+work/i, /\bbroken\b/i, /\bissue\b/i, /\bbug\b/i, /\bfail/i, /\bworse\b/i, /\bterrible\b/i, /\bawful\b/i, /\bnot\s+working/i],
  feature_request: [/\bwish\b/i, /\bwould\s+be\s+(great|nice|cool)/i, /\bplease\s+add/i, /\bneeds?\s+to\b/i, /\bshould\s+have/i, /\bfeature\b/i, /\bcan\s+you\s+add/i],
  praise: [/\bamazing\b/i, /\bawesome\b/i, /\blove\s+(this|it)\b/i, /\bgreat\b/i, /\bexactly\s+what/i, /\bperfect\b/i, /\bfinally\b/i]
};

function flagReply(text) {
  if (!text) return [];
  const flags = [];
  for (const [flag, patterns] of Object.entries(FLAG_PATTERNS)) {
    if (patterns.some(p => p.test(text))) flags.push(flag);
  }
  return flags;
}

// ---------------------------------------------------------------------------
// Platform-specific fetchers
// ---------------------------------------------------------------------------

async function fetchTwitterReplies(tweetIds) {
  const config = loadSocialConfig();
  if (!config || !config.twitter || !config.twitter.bearer_token) return [];

  try {
    const { TwitterApi } = require('twitter-api-v2');
    const client = new TwitterApi(config.twitter.bearer_token);
    const replies = [];

    for (const tweetId of tweetIds.slice(0, 10)) {
      try {
        const search = await client.v2.search(`conversation_id:${tweetId} -is:retweet`, {
          max_results: 20,
          'tweet.fields': 'author_id,created_at,public_metrics,conversation_id',
          'user.fields': 'username'
        });

        if (search.data && search.data.data) {
          for (const tweet of search.data.data) {
            if (tweet.id === tweetId) continue; // skip the original
            replies.push({
              id: tweet.id,
              author: tweet.author_id,
              text: tweet.text,
              createdAt: tweet.created_at,
              metrics: tweet.public_metrics || {},
              flags: flagReply(tweet.text),
              platform: 'twitter',
              parentId: tweetId
            });
          }
        }
        await new Promise(r => setTimeout(r, 1500));
      } catch (e) {
        console.error(`[community] Twitter reply fetch failed for ${tweetId}:`, e.message);
      }
    }
    return replies;
  } catch (e) {
    console.error('[community] Twitter module error:', e.message);
    return [];
  }
}

async function fetchRedditComments(postIds) {
  const config = loadSocialConfig();
  if (!config || !config.reddit || !config.reddit.client_id) return [];

  try {
    const Snoowrap = require('snoowrap');
    const client = new Snoowrap({
      userAgent: config.reddit.user_agent || 'mamba-community-monitor',
      clientId: config.reddit.client_id,
      clientSecret: config.reddit.client_secret,
      username: config.reddit.username,
      password: config.reddit.password
    });

    const replies = [];
    for (const postId of postIds.slice(0, 10)) {
      try {
        const submission = await client.getSubmission(postId).expandReplies({ limit: 20, depth: 1 });
        if (submission.comments) {
          for (const comment of submission.comments.slice(0, 20)) {
            replies.push({
              id: comment.id,
              author: comment.author ? comment.author.name : '[deleted]',
              text: comment.body || '',
              createdAt: comment.created_utc ? new Date(comment.created_utc * 1000).toISOString() : null,
              metrics: { ups: comment.ups || 0 },
              flags: flagReply(comment.body || ''),
              platform: 'reddit',
              parentId: postId
            });
          }
        }
        await new Promise(r => setTimeout(r, 1500));
      } catch (e) {
        console.error(`[community] Reddit comment fetch failed for ${postId}:`, e.message);
      }
    }
    return replies;
  } catch (e) {
    console.error('[community] Reddit module error:', e.message);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Main collection function
// ---------------------------------------------------------------------------

async function collectCommunityData(slug, date) {
  const productDir = path.join(BASE_DIR, 'products', `${date}-${slug}`);
  const contentDir = path.join(productDir, 'content');
  if (!fs.existsSync(contentDir)) return 0;

  const postedIds = loadPostedIds(contentDir);
  if (postedIds.length === 0) return 0;

  const existing = loadCommunityData(contentDir);
  const existingReplyIds = new Set();
  for (const entry of existing) {
    for (const r of (entry.replies || [])) existingReplyIds.add(r.id);
  }

  // Collect Twitter replies
  const tweetIds = postedIds.filter(p => p.platform === 'twitter').map(p => p.id);
  const twitterReplies = await fetchTwitterReplies(tweetIds);

  // Collect Reddit comments
  const redditIds = postedIds.filter(p => p.platform === 'reddit').map(p => p.postId || p.id);
  const redditComments = await fetchRedditComments(redditIds);

  // Merge all replies
  const allNew = [...twitterReplies, ...redditComments].filter(r => !existingReplyIds.has(r.id));
  if (allNew.length === 0) return 0;

  // Group by parent post
  const byParent = {};
  for (const reply of allNew) {
    const key = `${reply.platform}-${reply.parentId}`;
    if (!byParent[key]) byParent[key] = { postId: reply.parentId, platform: reply.platform, replies: [] };
    byParent[key].replies.push(reply);
  }

  // Merge with existing data
  for (const [key, group] of Object.entries(byParent)) {
    const existingEntry = existing.find(e => e.postId === group.postId && e.platform === group.platform);
    if (existingEntry) {
      existingEntry.replies.push(...group.replies);
      existingEntry.fetchedAt = new Date().toISOString();
    } else {
      existing.push({ ...group, fetchedAt: new Date().toISOString() });
    }
  }

  saveCommunityData(contentDir, existing);
  const flagged = allNew.filter(r => r.flags.length > 0).length;
  console.log(`[community] ${slug}: ${allNew.length} new replies (${flagged} flagged)`);
  return allNew.length;
}

/**
 * Collect community data across all active products.
 */
async function collectAllCommunityData() {
  const { loadPipelineState } = require('./pipelineState');
  const state = loadPipelineState();
  let total = 0;

  for (const [date, dayState] of Object.entries(state)) {
    if (!dayState || !dayState.slug) continue;
    if (!dayState.socialPost || dayState.socialPost.status === 'pending') continue;
    if (dayState.funnelStage === 'graveyard') continue;

    try {
      total += await collectCommunityData(dayState.slug, date);
    } catch (e) {
      console.error(`[community] Failed for ${date}:`, e.message);
    }
  }

  return total;
}

module.exports = { collectCommunityData, collectAllCommunityData, flagReply, loadCommunityData };
