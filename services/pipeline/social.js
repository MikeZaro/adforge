const fs = require('fs');
const path = require('path');
const { BASE_DIR, CONFIG_DIR } = require('../../shared/config');
const { getPipelineDayState, savePipelineState } = require('./pipelineState');
const { postToReddit, parseRedditContent, canPostToSubreddit } = require('./redditPoster');
const { postToLinkedIn, parseLinkedInContent } = require('./linkedinPoster');

let socialConfig = null;

function isSocialPostingEnabled() {
  if (process.env.MAMBA_ENABLE_SOCIAL_POSTING === '1') return true;
  return !!(socialConfig && socialConfig.posting_enabled === true);
}

function buildUtmUrl(baseUrl, platform, contentType, slug, sectionId) {
  if (!baseUrl) return baseUrl;
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}utm_source=${encodeURIComponent(platform)}&utm_medium=social&utm_campaign=${encodeURIComponent(slug)}&utm_content=${encodeURIComponent(sectionId || contentType)}`;
}

function injectUtmLinks(text, landingUrl, platform, contentType, slug, sectionId) {
  if (!landingUrl || !text) return text;
  const utmUrl = buildUtmUrl(landingUrl, platform, contentType, slug, sectionId);
  // Replace exact landing URL occurrences (with or without trailing slash)
  const escaped = landingUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(escaped + '/?', 'g'), utmUrl);
}

function loadSocialConfig() {
  const configPath = path.join(CONFIG_DIR, 'social-config.json');
  if (fs.existsSync(configPath)) {
    try {
      socialConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (e) { console.log('[social] Failed to load config:', e.message); }
  }
}

async function postToTwitter(tweets) {
  if (!isSocialPostingEnabled()) return [];
  if (!socialConfig || !socialConfig.twitter || !socialConfig.twitter.api_key) return [];

  const { TwitterApi } = require('twitter-api-v2');
  const client = new TwitterApi({
    appKey: socialConfig.twitter.api_key,
    appSecret: socialConfig.twitter.api_secret,
    accessToken: socialConfig.twitter.access_token,
    accessSecret: socialConfig.twitter.access_token_secret
  });

  const rw = client.readWrite;
  const posted = [];

  let lastTweetId = null;
  for (const tweet of tweets) {
    try {
      const params = { text: tweet.substring(0, 280) };
      if (lastTweetId) params.reply = { in_reply_to_tweet_id: lastTweetId };

      const result = await rw.v2.tweet(params);
      lastTweetId = result.data.id;
      posted.push({ text: tweet.substring(0, 50), id: result.data.id, url: `https://x.com/i/status/${result.data.id}` });

      await new Promise(r => setTimeout(r, 2000));
    } catch (e) {
      console.error(`[twitter] Failed to post tweet:`, e.message);
      posted.push({ text: tweet.substring(0, 50), error: e.message });
    }
  }

  return posted;
}

function parseTwitterThreads(content) {
  const threads = [];
  const sections = content.split(/\n---\n|\n#{2}\s/);
  for (const section of sections) {
    const tweets = section
      .split(/\n(?=\d+[.)\s]|\n(?=[A-Z🔥💡🧵🚀]))/g)
      .map(t => t.replace(/^\d+[.)]\s*/, '').trim())
      .filter(t => t.length > 10 && t.length < 300);
    if (tweets.length >= 3) threads.push(tweets);
  }
  return threads;
}

function parseContentSchedule(contentDir) {
  const planFile = path.join(contentDir, 'CONTENT-PLAN.md');
  if (!fs.existsSync(planFile)) return [];

  const content = fs.readFileSync(planFile, 'utf8');
  const schedule = [];

  // Try standard 7-column format first
  const lines = content.split('\n');
  let inTable = false;
  for (const line of lines) {
    if (line.includes('| Day') && line.includes('Platform')) { inTable = true; continue; }
    if (inTable && line.startsWith('|---')) continue;
    if (inTable && line.startsWith('|')) {
      const cells = line.split('|').map(c => c.trim()).filter(c => c);
      if (cells.length >= 7) {
        schedule.push({
          day: parseInt(cells[0]) || 1,
          date: cells[1],
          time: cells[2],
          platform: cells[3].toLowerCase(),
          type: cells[4].toLowerCase(),
          file: cells[5],
          section: cells[6],
          posted: false
        });
      }
    } else if (inTable && !line.startsWith('|')) {
      inTable = false;
    }
  }

  if (schedule.length > 0) return schedule;

  // Fallback: parse flexible format
  const dayRegex = /###\s*Day\s*(\d+)\s*\((\w+)\)/g;
  let dayMatch;
  const dayBlocks = [];
  while ((dayMatch = dayRegex.exec(content)) !== null) {
    dayBlocks.push({ day: parseInt(dayMatch[1]), label: dayMatch[2], startIdx: dayMatch.index });
  }

  const dirName = path.basename(contentDir.replace(/[\/\\]content$/, ''));
  const dateMatch = dirName.match(/^(\d{4}-\d{2}-\d{2})/);
  const startDate = dateMatch ? new Date(dateMatch[1] + 'T12:00:00') : new Date();

  for (let i = 0; i < dayBlocks.length; i++) {
    const block = dayBlocks[i];
    const endIdx = (i + 1 < dayBlocks.length) ? dayBlocks[i + 1].startIdx : content.length;
    const blockText = content.substring(block.startIdx, endIdx);

    const postDate = new Date(startDate);
    postDate.setDate(postDate.getDate() + block.day - 1);
    const dateStr = postDate.toISOString().split('T')[0];

    const tableLines = blockText.split('\n').filter(l => l.startsWith('|') && !l.includes('---') && !l.includes('Time'));
    for (const tl of tableLines) {
      const cells = tl.split('|').map(c => c.trim()).filter(c => c);
      if (cells.length < 2) continue;

      const timeStr = cells[0].replace(/\s*(AM|PM|ET)\s*/gi, m => m.toUpperCase().trim() === 'ET' ? '' : m).trim();
      const timeMatch = timeStr.match(/(\d{1,2}):?(\d{2})?\s*(AM|PM)?/i);
      let hour = timeMatch ? parseInt(timeMatch[1]) : 9;
      const min = timeMatch && timeMatch[2] ? timeMatch[2] : '00';
      if (timeMatch && timeMatch[3] && timeMatch[3].toUpperCase() === 'PM' && hour < 12) hour += 12;
      if (timeMatch && timeMatch[3] && timeMatch[3].toUpperCase() === 'AM' && hour === 12) hour = 0;
      const time24 = `${String(hour).padStart(2, '0')}:${min}`;

      const platformRaw = cells[1].toLowerCase();
      let platform = 'twitter';
      if (platformRaw.includes('twitter') || platformRaw.includes('/x')) platform = 'twitter';
      else if (platformRaw.includes('reddit')) platform = 'reddit';
      else if (platformRaw.includes('linkedin')) platform = 'linkedin';
      else if (platformRaw.includes('hacker')) platform = 'hackernews';
      else if (platformRaw.includes('monitor') || platformRaw.includes('-')) continue;

      const contentRef = cells.length > 2 ? cells[2] : '';

      let file = 'twitter-threads.md';
      let section = '';
      let type = 'tweet';

      if (platform === 'twitter') {
        file = 'twitter-threads.md';
        const threadMatch = contentRef.match(/Thread\s*(\d+)/i);
        if (threadMatch) { section = `Thread ${threadMatch[1]}`; type = 'thread'; }
        else if (contentRef.toLowerCase().includes('thread')) { section = 'Thread 1'; type = 'thread'; }
        else { section = contentRef.replace(/\*\*/g, '').trim(); type = 'tweet'; }
      } else if (platform === 'reddit') {
        file = 'reddit-posts.md';
        const postMatch = contentRef.match(/Post\s*(\d+)/i);
        if (postMatch) section = `Post ${postMatch[1]}`;
        else section = contentRef.replace(/\*\*/g, '').trim();
        type = 'post';
      } else if (platform === 'linkedin') {
        file = 'linkedin-post.md'; section = 'linkedin'; type = 'post';
      } else if (platform === 'hackernews') {
        file = 'hacker-news.md'; section = 'show-hn'; type = 'post';
      }

      const sectionId = `day${block.day}-${platform}-${section}`.replace(/\s+/g, '-').toLowerCase();

      schedule.push({
        day: block.day, date: dateStr, time: time24, platform, type, file,
        section: sectionId, contentRef: contentRef.replace(/\*\*/g, '').trim(), posted: false
      });
    }
  }

  return schedule;
}

function getPostContent(contentDir, fileName, sectionName, contentRef) {
  const filePath = path.join(contentDir, fileName);
  if (!fs.existsSync(filePath)) {
    const alts = ['twitter-threads.md', 'twitter-posts.md', 'reddit-posts.md', 'linkedin-post.md', 'linkedin-posts.md', 'hacker-news.md', 'hackernews-post.md'];
    for (const alt of alts) {
      const altPath = path.join(contentDir, alt);
      if (fs.existsSync(altPath) && alt.includes(fileName.split('-')[0])) {
        return getPostContent(contentDir, alt, sectionName, contentRef);
      }
    }
    return null;
  }

  const content = fs.readFileSync(filePath, 'utf8');

  const sectionRegex = new RegExp(`## ${sectionName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
  const match = content.match(sectionRegex);
  if (match) return match[1].trim();

  if (contentRef) {
    const threadNum = contentRef.match(/Thread\s*(\d+)/i);
    const postNum = contentRef.match(/Post\s*(\d+)/i);
    if (threadNum) {
      const regex = new RegExp(`## (?:Thread\\s*${threadNum[1]}[^\\n]*)\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
      const m = content.match(regex);
      if (m) return m[1].trim();
    }
    if (postNum) {
      const regex = new RegExp(`## (?:Post\\s*${postNum[1]}[^\\n]*)\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
      const m = content.match(regex);
      if (m) return m[1].trim();
    }
    const keywords = contentRef.replace(/[()]/g, '').split(/\s+/).filter(w => w.length > 3);
    for (const kw of keywords) {
      const regex = new RegExp(`## [^\\n]*${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n]*\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
      const m = content.match(regex);
      if (m) return m[1].trim();
    }
  }

  const parts = sectionName.replace(/^day\d+-\w+-/, '');
  if (parts) {
    const regex = new RegExp(`## [^\\n]*${parts.replace(/-/g, '\\s*')}[^\\n]*\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
    const m = content.match(regex);
    if (m) return m[1].trim();
  }

  const firstSection = content.match(/## [^\n]+\n([\s\S]*?)(?=\n## |$)/);
  if (firstSection && (fileName.includes('linkedin') || fileName.includes('hacker'))) {
    return firstSection[1].trim();
  }

  return null;
}

async function checkAndPostSocial(date, state) {
  const dayState = getPipelineDayState(state, date);
  const slug = dayState.slug;
  if (!slug) return 'skip';

  const productDir = path.join(BASE_DIR, 'products', `${date}-${slug}`);
  const contentDir = path.join(productDir, 'content');
  const socialReport = path.join(contentDir, 'SOCIAL-REPORT.md');

  loadSocialConfig();
  if (!socialConfig) {
    dayState.socialPost.status = 'complete';
    return 'complete';
  }

  if (!isSocialPostingEnabled()) {
    dayState.socialPost.status = 'paused';
    if (!dayState.socialPost.note) {
      dayState.socialPost.note = 'Social posting disabled. Set social-config.json posting_enabled=true or MAMBA_ENABLE_SOCIAL_POSTING=1.';
    }
    return 'paused';
  }

  const schedule = parseContentSchedule(contentDir);
  if (schedule.length === 0) {
    const twitterFile = path.join(contentDir, 'twitter-posts.md');
    if (!fs.existsSync(twitterFile) && !fs.existsSync(path.join(contentDir, 'twitter-threads.md'))) {
      return 'skip';
    }
    dayState.socialPost.status = 'active';
    return 'active';
  }

  if (!dayState.socialPost.posted) dayState.socialPost.posted = [];
  dayState.socialPost.status = 'active';

  const now = new Date();
  const productName = dayState.topProduct || slug;
  let newPosts = [];
  const landingUrl = dayState.landingPage && dayState.landingPage.liveUrl;

  // Prepare all ready items (scheduled time has passed, not already posted)
  const readyItems = schedule.filter(item => {
    if (dayState.socialPost.posted.includes(item.section)) return false;
    const scheduledDate = new Date(`${item.date}T${item.time}:00`);
    if (isNaN(scheduledDate.getTime()) || scheduledDate > now) return false;
    const content = getPostContent(contentDir, item.file, item.section, item.contentRef);
    if (!content) {
      console.log(`[social] No content found for ${item.section} in ${item.file} (ref: ${item.contentRef || 'none'})`);
      return false;
    }
    item._content = content;
    return true;
  });

  // Inject UTM links into all ready items
  for (const item of readyItems) {
    if (landingUrl) {
      item._content = injectUtmLinks(item._content, landingUrl, item.platform, item.type, slug, item.section);
    }
  }

  // Group by platform for concurrent posting
  const byPlatform = {};
  for (const item of readyItems) {
    if (!byPlatform[item.platform]) byPlatform[item.platform] = [];
    byPlatform[item.platform].push(item);
  }

  // Post to all platforms concurrently (sequential within each platform for rate limits)
  const platformTasks = Object.entries(byPlatform).map(async ([platform, items]) => {
    const platformPosts = [];

    for (const item of items) {
      const postContent = item._content;
      console.log(`[social] Posting ${platform}/${item.section} for ${productName}`);

      if (platform === 'twitter' && socialConfig.twitter && socialConfig.twitter.api_key) {
        try {
          if (item.type === 'thread') {
            const tweets = postContent
              .split(/\n+(?=\*{0,2}Tweet\s*\d|\d+[.)]\s)/)
              .map(t => t.replace(/^\*{0,2}Tweet\s*\d+\s*(?:\([^)]*\))?:?\*{0,2}\s*/i, '').replace(/^---\s*$/gm, '').trim())
              .filter(t => t.length > 10 && !t.startsWith('|') && !t.startsWith('#'));
            const results = await postToTwitter(tweets.length > 0 ? tweets : [postContent.substring(0, 280)]);
            platformPosts.push({ platform: 'twitter', section: item.section, contentRef: item.contentRef, type: 'thread', urls: results.filter(r => r.url).map(r => r.url), postedAt: new Date().toISOString() });
          } else {
            const results = await postToTwitter([postContent.substring(0, 280)]);
            platformPosts.push({ platform: 'twitter', section: item.section, contentRef: item.contentRef, type: 'tweet', urls: results.filter(r => r.url).map(r => r.url), postedAt: new Date().toISOString() });
          }
          dayState.socialPost.posted.push(item.section);
        } catch (e) {
          console.error(`[social] Twitter ${item.section} failed:`, e.message);
          platformPosts.push({ platform: 'twitter', section: item.section, error: e.message });
        }
      }

      if (platform === 'reddit' && socialConfig.reddit && socialConfig.reddit.client_id) {
        try {
          const redditPost = parseRedditContent(contentDir, item.contentRef || item.section);
          if (redditPost && redditPost.subreddit) {
            const postedIdsFile = path.join(contentDir, 'POSTED-IDS.json');
            const postedIds = fs.existsSync(postedIdsFile) ? JSON.parse(fs.readFileSync(postedIdsFile, 'utf8')) : [];
            if (canPostToSubreddit(postedIds, redditPost.subreddit)) {
              const result = await postToReddit(redditPost.subreddit, redditPost.title, redditPost.body);
              if (result.url) {
                platformPosts.push({ platform: 'reddit', section: item.section, contentRef: item.contentRef, type: 'post', urls: [result.url], subreddit: result.subreddit, postId: result.id, postedAt: new Date().toISOString() });
                dayState.socialPost.posted.push(item.section);
              } else {
                platformPosts.push({ platform: 'reddit', section: item.section, error: result.error });
              }
            }
          }
        } catch (e) {
          console.error(`[social] Reddit ${item.section} failed:`, e.message);
          platformPosts.push({ platform: 'reddit', section: item.section, error: e.message });
        }
      }

      if (platform === 'linkedin' && socialConfig.linkedin && socialConfig.linkedin.access_token) {
        try {
          const linkedInText = parseLinkedInContent(contentDir) || postContent;
          if (linkedInText) {
            const articleUrl = landingUrl ? buildUtmUrl(landingUrl, 'linkedin', 'post', slug, item.section) : null;
            const result = await postToLinkedIn(linkedInText, articleUrl);
            if (result.url) {
              platformPosts.push({ platform: 'linkedin', section: item.section, contentRef: item.contentRef, type: 'post', urls: [result.url], postId: result.id, postedAt: new Date().toISOString() });
              dayState.socialPost.posted.push(item.section);
            } else {
              platformPosts.push({ platform: 'linkedin', section: item.section, error: result.error });
            }
          }
        } catch (e) {
          console.error(`[social] LinkedIn ${item.section} failed:`, e.message);
          platformPosts.push({ platform: 'linkedin', section: item.section, error: e.message });
        }
      }

      if (platform === 'hackernews') {
        dayState.socialPost.hn_needs_manual_post = true;
        platformPosts.push({ platform: 'hackernews', section: item.section, type: 'manual', note: 'HN posting requires manual submission. Content ready in hacker-news.md' });
        dayState.socialPost.posted.push(item.section);
      }

      // Short delay between posts on the same platform (rate limit respect)
      await new Promise(r => setTimeout(r, 2000));
    }

    return platformPosts;
  });

  // Await all platforms concurrently
  const platformResults = await Promise.all(platformTasks);
  for (const posts of platformResults) {
    newPosts.push(...posts);
  }

  if (newPosts.length > 0 || !fs.existsSync(socialReport)) {
    let report = `# Social Media Report: ${productName}\n\n`;
    report += `**Last updated:** ${now.toISOString()}\n`;
    report += `**Posts scheduled:** ${schedule.length}\n`;
    report += `**Posts completed:** ${dayState.socialPost.posted.length}\n\n`;

    for (const post of newPosts) {
      report += `## ${post.platform} — ${post.section}\n`;
      if (post.urls && post.urls.length > 0) {
        post.urls.forEach(u => { report += `- ${u}\n`; });
      } else if (post.error) {
        report += `- Failed: ${post.error}\n`;
      }
      report += '\n';
    }

    if (fs.existsSync(socialReport)) {
      const existing = fs.readFileSync(socialReport, 'utf8');
      fs.writeFileSync(socialReport, existing + '\n' + report, 'utf8');
    } else {
      fs.writeFileSync(socialReport, report, 'utf8');
    }
  }

  // Persist posted tweet IDs for engagement tracking
  if (newPosts.length > 0) {
    const postedIdsFile = path.join(contentDir, 'POSTED-IDS.json');
    let postedIds = [];
    if (fs.existsSync(postedIdsFile)) {
      try { postedIds = JSON.parse(fs.readFileSync(postedIdsFile, 'utf8')); } catch (e) { /* ignore */ }
    }
    for (const post of newPosts) {
      if (post.urls) {
          const tweetIds = post.urls.map(u => u.match(/status\/(\d+)/)).filter(Boolean).map(m => m[1]);
          for (const tid of tweetIds) {
            if (!postedIds.some(p => p.id === tid)) {
              postedIds.push({ id: tid, platform: post.platform, section: post.section, contentRef: post.contentRef || null, type: post.type, postedAt: now.toISOString() });
            }
          }
        }
      }
    fs.writeFileSync(postedIdsFile, JSON.stringify(postedIds, null, 2), 'utf8');
  }

  const allPosted = schedule.every(s => dayState.socialPost.posted.includes(s.section));
  if (allPosted) {
    dayState.socialPost.status = 'complete';
    console.log(`[social] All ${schedule.length} posts complete for ${productName}`);
  }

  dayState.socialPost.file = `products/${date}-${slug}/content/SOCIAL-REPORT.md`;
  return dayState.socialPost.status;
}

module.exports = {
  loadSocialConfig,
  postToTwitter,
  parseTwitterThreads,
  parseContentSchedule,
  getPostContent,
  checkAndPostSocial,
  buildUtmUrl,
  injectUtmLinks
};
