const fs = require('fs');
const path = require('path');
const https = require('https');
const { BASE_DIR, CONFIG_DIR } = require('../../shared/config');
const { recordExternalRequest } = require('../analytics/factoryCostTelemetry');

function loadSocialConfig() {
  const configPath = path.join(CONFIG_DIR, 'social-config.json');
  if (fs.existsSync(configPath)) {
    try { return JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch (e) { return null; }
  }
  return null;
}

/**
 * Search recent high-engagement tweets matching product keywords.
 * Returns trending hashtags and conversation themes.
 */
async function collectTwitterTrends(keywords) {
  const config = loadSocialConfig();
  if (!config || !config.twitter || !config.twitter.bearer_token) return { hashtags: [], themes: [] };

  try {
    const { TwitterApi } = require('twitter-api-v2');
    const client = new TwitterApi(config.twitter.bearer_token);
    recordExternalRequest({
      service: 'twitter',
      category: 'trend_search',
      units: 1,
      metadata: { keywords: keywords.slice(0, 3) }
    });

    const query = keywords.slice(0, 3).join(' OR ') + ' -is:retweet lang:en';
    const result = await client.v2.search(query, {
      max_results: 20,
      'tweet.fields': 'public_metrics,entities,created_at',
      sort_order: 'relevancy'
    });

    const hashtags = {};
    const themes = [];

    if (result.data && result.data.data) {
      for (const tweet of result.data.data) {
        // Extract hashtags
        if (tweet.entities && tweet.entities.hashtags) {
          for (const ht of tweet.entities.hashtags) {
            const tag = ht.tag.toLowerCase();
            hashtags[tag] = (hashtags[tag] || 0) + 1;
          }
        }

        // Extract high-engagement tweets as conversation themes
        const m = tweet.public_metrics || {};
        const engagement = (m.like_count || 0) + (m.retweet_count || 0) + (m.reply_count || 0);
        if (engagement > 10) {
          themes.push({
            text: tweet.text.substring(0, 200),
            engagement,
            createdAt: tweet.created_at
          });
        }
      }
    }

    // Sort hashtags by frequency, themes by engagement
    const topHashtags = Object.entries(hashtags)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([tag, count]) => ({ tag: `#${tag}`, count }));

    themes.sort((a, b) => b.engagement - a.engagement);

    return { hashtags: topHashtags, themes: themes.slice(0, 5) };
  } catch (e) {
    console.error('[trends] Twitter trend collection failed:', e.message);
    return { hashtags: [], themes: [] };
  }
}

/**
 * Fetch hot/rising posts from target subreddits.
 */
async function collectRedditTrends(subreddits) {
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

    const trends = [];
    for (const sub of subreddits.slice(0, 5)) {
      try {
        recordExternalRequest({
          service: 'reddit',
          category: 'subreddit_hot',
          units: 1,
          metadata: { subreddit: sub.replace(/^r\//, '') }
        });
        const hot = await client.getSubreddit(sub.replace(/^r\//, '')).getHot({ limit: 5 });
        for (const post of hot) {
          if (post.score > 10) {
            trends.push({
              subreddit: `r/${sub.replace(/^r\//, '')}`,
              title: post.title,
              score: post.score,
              comments: post.num_comments,
              url: `https://reddit.com${post.permalink}`
            });
          }
        }
        await new Promise(r => setTimeout(r, 1500));
      } catch (e) {
        console.error(`[trends] Reddit r/${sub} failed:`, e.message);
      }
    }

    return trends.sort((a, b) => b.score - a.score).slice(0, 10);
  } catch (e) {
    console.error('[trends] Reddit trend collection failed:', e.message);
    return [];
  }
}

/**
 * Search HN's free Algolia API for recent stories matching keywords.
 */
async function collectHNTrends(keywords) {
  return new Promise((resolve) => {
    const query = encodeURIComponent(keywords.slice(0, 3).join(' '));
    const url = `https://hn.algolia.com/api/v1/search?query=${query}&tags=story&hitsPerPage=10&numericFilters=points>10`;
    recordExternalRequest({
      service: 'hackernews',
      category: 'trend_search',
      units: 1,
      metadata: { keywords: keywords.slice(0, 3) }
    });

    https.get(url, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const result = JSON.parse(data);
          const stories = (result.hits || []).map(hit => ({
            title: hit.title,
            points: hit.points,
            comments: hit.num_comments,
            url: `https://news.ycombinator.com/item?id=${hit.objectID}`,
            createdAt: hit.created_at
          }));
          resolve(stories.slice(0, 5));
        } catch (e) {
          resolve([]);
        }
      });
    }).on('error', () => resolve([]));
  });
}

/**
 * Generate a trend brief for a product, saved to its content directory.
 * @param {string} slug - Product slug
 * @param {string} date - Pipeline date
 * @param {string[]} keywords - Product-related keywords to search for
 * @param {string[]} subreddits - Target subreddits from marketing plan
 */
async function generateTrendBrief(slug, date, keywords, subreddits) {
  if (!keywords || keywords.length === 0) return null;

  const briefDir = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content');
  if (!fs.existsSync(briefDir)) return null;

  const briefPath = path.join(briefDir, 'TREND-BRIEF.md');

  console.log(`[trends] Collecting trends for ${slug}...`);

  const [twitter, reddit, hn] = await Promise.all([
    collectTwitterTrends(keywords),
    subreddits && subreddits.length > 0 ? collectRedditTrends(subreddits) : Promise.resolve([]),
    collectHNTrends(keywords)
  ]);

  let brief = `# Trend Brief: ${slug}\n**Generated:** ${new Date().toISOString()}\n\n`;

  // Twitter trends
  if (twitter.hashtags.length > 0 || twitter.themes.length > 0) {
    brief += `## Twitter/X Trends\n\n`;
    if (twitter.hashtags.length > 0) {
      brief += `### Trending Hashtags\n`;
      brief += twitter.hashtags.map(h => `- ${h.tag} (${h.count} mentions)`).join('\n') + '\n\n';
    }
    if (twitter.themes.length > 0) {
      brief += `### Active Conversations\n`;
      brief += twitter.themes.map(t => `- "${t.text}" (${t.engagement} engagement)`).join('\n') + '\n\n';
    }
  }

  // Reddit trends
  if (reddit.length > 0) {
    brief += `## Reddit Trends\n\n`;
    brief += reddit.map(r => `- [${r.title}](${r.url}) — ${r.subreddit} (${r.score} upvotes, ${r.comments} comments)`).join('\n') + '\n\n';
  }

  // HN trends
  if (hn.length > 0) {
    brief += `## Hacker News Trends\n\n`;
    brief += hn.map(h => `- [${h.title}](${h.url}) (${h.points} points, ${h.comments} comments)`).join('\n') + '\n\n';
  }

  if (twitter.hashtags.length === 0 && twitter.themes.length === 0 && reddit.length === 0 && hn.length === 0) {
    brief += `No significant trends found for these keywords. Use general best practices.\n`;
  }

  brief += `\n## How to Use\n`;
  brief += `- Reference trending topics in your hooks when they align with the product's problem\n`;
  brief += `- Use trending hashtags in Twitter posts\n`;
  brief += `- Join active Reddit conversations by adding value (not just promoting)\n`;
  brief += `- If an HN story is relevant, time your Show HN to ride the wave\n`;

  fs.writeFileSync(briefPath, brief, 'utf8');
  console.log(`[trends] Trend brief saved for ${slug}`);
  return briefPath;
}

module.exports = { collectTwitterTrends, collectRedditTrends, collectHNTrends, generateTrendBrief };
