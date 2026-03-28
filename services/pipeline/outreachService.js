/**
 * Influencer/Outreach Tracking — Identifies relevant influencers and tracks outreach pipeline.
 * Status flow: identified → contacted → responded → converted
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR, CONFIG_DIR } = require('../../shared/config');

function loadOutreachData(slug, date) {
  const file = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'OUTREACH.json');
  if (!fs.existsSync(file)) return { influencers: [], generatedAt: null };
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { influencers: [], generatedAt: null }; }
}

function saveOutreachData(slug, date, data) {
  const dir = path.join(BASE_DIR, 'products', `${date}-${slug}`);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'OUTREACH.json'), JSON.stringify(data, null, 2), 'utf8');
}

/**
 * Search Twitter for potential influencers in a product's niche.
 */
async function findTwitterInfluencers(keywords) {
  let socialConfig;
  try {
    const configPath = path.join(CONFIG_DIR, 'social-config.json');
    if (fs.existsSync(configPath)) socialConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (e) { return []; }

  if (!socialConfig || !socialConfig.twitter || !socialConfig.twitter.bearer_token) return [];

  const influencers = [];
  try {
    const { TwitterApi } = require('twitter-api-v2');
    const client = new TwitterApi(socialConfig.twitter.bearer_token);

    for (const keyword of keywords.slice(0, 3)) {
      try {
        const search = await client.v2.search(`${keyword} -is:retweet -is:reply`, {
          max_results: 20,
          'tweet.fields': 'author_id,public_metrics,created_at',
          expansions: 'author_id',
          'user.fields': 'username,name,public_metrics,description'
        });

        if (search.includes && search.includes.users) {
          for (const user of search.includes.users) {
            const followers = user.public_metrics ? user.public_metrics.followers_count : 0;
            if (followers < 500) continue; // minimum threshold

            if (!influencers.find(i => i.handle === `@${user.username}`)) {
              influencers.push({
                id: `tw-${user.username}`,
                platform: 'twitter',
                name: user.name,
                handle: `@${user.username}`,
                followers,
                bio: user.description || '',
                relevanceScore: Math.min(10, Math.log10(followers + 1) * 2),
                reason: `Tweets about "${keyword}" — ${followers.toLocaleString()} followers`,
                status: 'identified',
                outreachMessage: null,
                contactedAt: null,
                notes: ''
              });
            }
          }
        }
        await new Promise(r => setTimeout(r, 1500));
      } catch (e) { /* skip */ }
    }
  } catch (e) { /* twitter-api-v2 not available */ }

  return influencers.sort((a, b) => b.followers - a.followers).slice(0, 20);
}

/**
 * Identify influencers for a product and save to OUTREACH.json.
 */
async function identifyInfluencers(slug, date, keywords) {
  const existing = loadOutreachData(slug, date);
  const existingIds = new Set(existing.influencers.map(i => i.id));

  const twitterInfluencers = await findTwitterInfluencers(keywords);
  let added = 0;

  for (const inf of twitterInfluencers) {
    if (!existingIds.has(inf.id)) {
      existing.influencers.push(inf);
      added++;
    }
  }

  if (added > 0) {
    existing.generatedAt = new Date().toISOString();
    saveOutreachData(slug, date, existing);
    console.log(`[outreach] Found ${added} new influencers for ${slug}`);
  }

  return added;
}

/**
 * Update outreach status for a specific influencer.
 */
function updateOutreachStatus(slug, date, influencerId, newStatus, notes) {
  const data = loadOutreachData(slug, date);
  const inf = data.influencers.find(i => i.id === influencerId);
  if (!inf) return false;

  inf.status = newStatus;
  if (newStatus === 'contacted') inf.contactedAt = new Date().toISOString();
  if (notes) inf.notes = notes;

  saveOutreachData(slug, date, data);
  return true;
}

/**
 * Generate a personalized outreach message for an influencer.
 */
function generateOutreachMessage(influencer, productName, oneLiner) {
  const templates = {
    twitter: `Hey ${influencer.name.split(' ')[0]}! I noticed you talk a lot about this space. I just built ${productName} — ${oneLiner}. Would love your take on it. Happy to give you early access!`,
    default: `Hi ${influencer.name.split(' ')[0]}, I saw your posts about this topic and thought you might find ${productName} interesting. ${oneLiner}. Would love to hear your thoughts — happy to give you a free trial.`
  };
  return templates[influencer.platform] || templates.default;
}

module.exports = { loadOutreachData, saveOutreachData, identifyInfluencers, updateOutreachStatus, generateOutreachMessage };
