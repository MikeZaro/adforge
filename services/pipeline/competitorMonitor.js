/**
 * Competitor Monitor — Scans social platforms for competitor mentions.
 * Produces COMPETITOR-BRIEF.md for content agents to differentiate against.
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const { BASE_DIR, CONFIG_DIR } = require('../../shared/config');

function loadCompetitorConfig() {
  try {
    const file = path.join(CONFIG_DIR, 'competitor-config.json');
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) { /* ignore */ }
  return { default_competitors: [], products: {} };
}

function getCompetitorsForSlug(slug) {
  const config = loadCompetitorConfig();
  if (config.products && config.products[slug] && config.products[slug].competitors) {
    return config.products[slug].competitors;
  }
  return config.default_competitors || [];
}

/**
 * Search Hacker News for competitor mentions (free, no auth).
 */
async function searchHNForCompetitors(keywords) {
  if (!keywords || keywords.length === 0) return [];

  const results = [];
  for (const keyword of keywords.slice(0, 5)) {
    try {
      const data = await new Promise((resolve, reject) => {
        const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(keyword)}&tags=story&hitsPerPage=5&numericFilters=points>5`;
        https.get(url, (res) => {
          let body = '';
          res.on('data', d => body += d);
          res.on('end', () => {
            try { resolve(JSON.parse(body)); } catch (e) { resolve({ hits: [] }); }
          });
        }).on('error', reject);
      });

      for (const hit of (data.hits || [])) {
        results.push({
          source: 'hackernews',
          competitor: keyword,
          title: hit.title,
          points: hit.points,
          comments: hit.num_comments,
          url: `https://news.ycombinator.com/item?id=${hit.objectID}`,
          date: hit.created_at
        });
      }
    } catch (e) { /* skip */ }
  }
  return results;
}

/**
 * Search Reddit for competitor mentions.
 */
async function searchRedditForCompetitors(keywords) {
  let socialConfig;
  try {
    const configPath = path.join(CONFIG_DIR, 'social-config.json');
    if (fs.existsSync(configPath)) socialConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (e) { return []; }

  if (!socialConfig || !socialConfig.reddit || !socialConfig.reddit.client_id) return [];

  const results = [];
  try {
    const Snoowrap = require('snoowrap');
    const client = new Snoowrap({
      userAgent: socialConfig.reddit.user_agent || 'mamba-competitor-monitor',
      clientId: socialConfig.reddit.client_id,
      clientSecret: socialConfig.reddit.client_secret,
      username: socialConfig.reddit.username,
      password: socialConfig.reddit.password
    });

    for (const keyword of keywords.slice(0, 5)) {
      try {
        const posts = await client.search({ query: keyword, sort: 'relevance', time: 'week', limit: 5 });
        for (const post of posts) {
          if (post.score < 3) continue;
          results.push({
            source: 'reddit',
            competitor: keyword,
            title: post.title,
            subreddit: post.subreddit_name_prefixed,
            score: post.score,
            comments: post.num_comments,
            url: `https://reddit.com${post.permalink}`,
            date: new Date(post.created_utc * 1000).toISOString()
          });
        }
        await new Promise(r => setTimeout(r, 1500));
      } catch (e) { /* skip */ }
    }
  } catch (e) { /* snoowrap not available */ }
  return results;
}

/**
 * Generate COMPETITOR-BRIEF.md for a product.
 */
async function generateCompetitorBrief(slug, date) {
  const competitors = getCompetitorsForSlug(slug);
  if (competitors.length === 0) return null;

  const [hnResults, redditResults] = await Promise.all([
    searchHNForCompetitors(competitors),
    searchRedditForCompetitors(competitors)
  ]);

  const allResults = [...hnResults, ...redditResults];
  if (allResults.length === 0) return null;

  // Build markdown brief
  let brief = `# Competitor Brief: ${slug}\n\n`;
  brief += `**Generated:** ${new Date().toISOString()}\n`;
  brief += `**Competitors tracked:** ${competitors.join(', ')}\n\n`;

  // Group by competitor
  const byCompetitor = {};
  for (const r of allResults) {
    if (!byCompetitor[r.competitor]) byCompetitor[r.competitor] = [];
    byCompetitor[r.competitor].push(r);
  }

  for (const [comp, mentions] of Object.entries(byCompetitor)) {
    brief += `## ${comp}\n`;
    brief += `${mentions.length} recent mentions\n\n`;
    for (const m of mentions.slice(0, 5)) {
      brief += `- [${m.source}] "${m.title}" (${m.points || m.score || 0} points, ${m.comments || 0} comments)\n`;
    }
    brief += '\n';
  }

  brief += '## Differentiation Opportunities\n';
  brief += 'Use these competitor mentions to position our product differently. Focus on gaps they leave, complaints users have, and features they lack.\n';

  // Save
  const productDir = path.join(BASE_DIR, 'products', `${date}-${slug}`);
  if (!fs.existsSync(productDir)) fs.mkdirSync(productDir, { recursive: true });
  fs.writeFileSync(path.join(productDir, 'COMPETITOR-BRIEF.md'), brief, 'utf8');
  console.log(`[competitor] Brief generated for ${slug}: ${allResults.length} mentions across ${competitors.length} competitors`);

  return brief;
}

/**
 * Run competitor scan for all active products.
 */
async function scanAllCompetitors() {
  const { loadPipelineState } = require('./pipelineState');
  const state = loadPipelineState();
  let scanned = 0;

  for (const [date, ds] of Object.entries(state)) {
    if (!ds || !ds.slug) continue;
    if (ds.funnelStage === 'graveyard' || ds.skipped) continue;

    const competitors = getCompetitorsForSlug(ds.slug);
    if (competitors.length === 0) continue;

    await generateCompetitorBrief(ds.slug, date);
    scanned++;
  }

  return scanned;
}

module.exports = { generateCompetitorBrief, scanAllCompetitors, getCompetitorsForSlug };
