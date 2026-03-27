const fs = require('fs');
const path = require('path');
const { CONFIG_DIR } = require('../../shared/config');

let redditClient = null;

function getRedditClient() {
  if (redditClient) return redditClient;

  const configPath = path.join(CONFIG_DIR, 'social-config.json');
  if (!fs.existsSync(configPath)) return null;

  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  if (!config.reddit || !config.reddit.client_id) return null;

  const Snoowrap = require('snoowrap');
  redditClient = new Snoowrap({
    userAgent: config.reddit.user_agent || 'adforge:v1.0',
    clientId: config.reddit.client_id,
    clientSecret: config.reddit.client_secret,
    username: config.reddit.username,
    password: config.reddit.password
  });

  redditClient.config({ requestDelay: 1500, continueAfterRatelimitError: true });
  return redditClient;
}

/**
 * Post a self-post to a subreddit.
 * Returns { id, url, subreddit } on success, { error } on failure.
 */
async function postToReddit(subreddit, title, body) {
  const client = getRedditClient();
  if (!client) return { error: 'Reddit client not configured' };

  try {
    const sub = subreddit.replace(/^r\//, '');
    const submission = await client.getSubreddit(sub).submitSelfpost({ title, text: body });
    const url = `https://www.reddit.com${submission.permalink}`;
    console.log(`[reddit] Posted to r/${sub}: ${url}`);
    return { id: submission.name, url, subreddit: sub };
  } catch (e) {
    console.error(`[reddit] Failed to post to r/${subreddit}:`, e.message);
    return { error: e.message };
  }
}

/**
 * Parse Reddit post content from a content file.
 * Expects markdown with sections like:
 *   ## Post 1 — r/healthIT
 *   **Subreddit:** r/healthIT
 *   **Title:** ...
 *   **Body:**
 *   ...
 */
function parseRedditContent(contentDir, sectionName) {
  const filePath = path.join(contentDir, 'reddit-posts.md');
  if (!fs.existsSync(filePath)) return null;

  const content = fs.readFileSync(filePath, 'utf8');

  // Try matching by section name first
  const sectionRegex = new RegExp(`## ${sectionName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?(?=\\n## |$)`, 'i');
  let block = content.match(sectionRegex);

  // Fallback: try Post N pattern
  if (!block) {
    const postNum = sectionName.match(/post\s*(\d+)/i);
    if (postNum) {
      const regex = new RegExp(`## (?:Post\\s*${postNum[1]}[^\\n]*)\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
      block = content.match(regex);
    }
  }

  if (!block) return null;

  const text = block[0] || block[1] || '';

  // Extract structured fields
  const subMatch = text.match(/\*\*Subreddit:\*\*\s*r?\/?([\w]+)/i);
  const titleMatch = text.match(/\*\*Title:\*\*\s*(.+)/i);
  const bodyMatch = text.match(/\*\*Body:\*\*\s*\n([\s\S]*?)(?=\n\*\*|\n## |$)/i);

  if (!titleMatch) return null;

  return {
    subreddit: subMatch ? subMatch[1] : null,
    title: titleMatch[1].trim().replace(/^["']|["']$/g, ''),
    body: bodyMatch ? bodyMatch[1].trim() : text
  };
}

/**
 * Check if we've posted to this subreddit recently (within 48 hours).
 */
function canPostToSubreddit(postedIds, subreddit) {
  if (!postedIds || !Array.isArray(postedIds)) return true;

  const cutoff = Date.now() - (48 * 60 * 60 * 1000);
  const sub = subreddit.replace(/^r\//, '').toLowerCase();

  return !postedIds.some(p =>
    p.platform === 'reddit' &&
    (p.subreddit || '').toLowerCase() === sub &&
    new Date(p.postedAt).getTime() > cutoff
  );
}

module.exports = { postToReddit, parseRedditContent, canPostToSubreddit };
