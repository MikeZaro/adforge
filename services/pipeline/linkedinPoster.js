const fs = require('fs');
const path = require('path');
const https = require('https');
const { CONFIG_DIR } = require('../../shared/config');

function getLinkedInConfig() {
  const configPath = path.join(CONFIG_DIR, 'social-config.json');
  if (!fs.existsSync(configPath)) return null;

  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  if (!config.linkedin || !config.linkedin.access_token) return null;
  return config.linkedin;
}

/**
 * Post a text share to LinkedIn.
 * Returns { id, url } on success, { error } on failure.
 */
async function postToLinkedIn(text, articleUrl) {
  const config = getLinkedInConfig();
  if (!config) return { error: 'LinkedIn not configured' };

  const personUrn = config.person_urn;
  if (!personUrn) return { error: 'LinkedIn person_urn not configured' };

  const payload = {
    author: personUrn,
    lifecycleState: 'PUBLISHED',
    specificContent: {
      'com.linkedin.ugc.ShareContent': {
        shareCommentary: { text },
        shareMediaCategory: articleUrl ? 'ARTICLE' : 'NONE'
      }
    },
    visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' }
  };

  if (articleUrl) {
    payload.specificContent['com.linkedin.ugc.ShareContent'].media = [{
      status: 'READY',
      originalUrl: articleUrl
    }];
  }

  return new Promise((resolve) => {
    const body = JSON.stringify(payload);
    const req = https.request({
      hostname: 'api.linkedin.com',
      path: '/v2/ugcPosts',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${config.access_token}`,
        'Content-Type': 'application/json',
        'X-Restli-Protocol-Version': '2.0.0',
        'Content-Length': Buffer.byteLength(body)
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode === 201) {
          try {
            const result = JSON.parse(data);
            const postId = result.id || '';
            const url = `https://www.linkedin.com/feed/update/${postId}`;
            console.log(`[linkedin] Posted: ${url}`);
            resolve({ id: postId, url });
          } catch (e) {
            console.log(`[linkedin] Posted (status 201), parse warning: ${e.message}`);
            resolve({ id: 'unknown', url: 'https://www.linkedin.com/feed/' });
          }
        } else if (res.statusCode === 401) {
          console.error('[linkedin] Access token expired (401). Refresh your LinkedIn token.');
          resolve({ error: 'LinkedIn access token expired. Refresh at config/social-config.json' });
        } else {
          console.error(`[linkedin] Post failed (${res.statusCode}): ${data.substring(0, 300)}`);
          resolve({ error: `HTTP ${res.statusCode}: ${data.substring(0, 200)}` });
        }
      });
    });

    req.on('error', (e) => {
      console.error('[linkedin] Request error:', e.message);
      resolve({ error: e.message });
    });

    req.write(body);
    req.end();
  });
}

/**
 * Parse LinkedIn content from a content file.
 */
function parseLinkedInContent(contentDir) {
  const filePath = path.join(contentDir, 'linkedin-post.md');
  if (!fs.existsSync(filePath)) {
    const alt = path.join(contentDir, 'linkedin-posts.md');
    if (!fs.existsSync(alt)) return null;
    return fs.readFileSync(alt, 'utf8').replace(/^#[^\n]*\n/, '').trim();
  }

  const content = fs.readFileSync(filePath, 'utf8');
  // Strip markdown headers and formatting, return the post body
  return content
    .replace(/^#[^\n]*\n/gm, '')
    .replace(/^\*\*Platform:\*\*[^\n]*\n/gm, '')
    .replace(/^\*\*Type:\*\*[^\n]*\n/gm, '')
    .replace(/^---\s*$/gm, '')
    .trim();
}

module.exports = { postToLinkedIn, parseLinkedInContent };
