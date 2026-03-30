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

function canDirectPostToTwitter() {
  loadSocialConfig();
  return isSocialPostingEnabled() && !!(socialConfig && socialConfig.twitter && socialConfig.twitter.api_key);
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

// ---------------------------------------------------------------------------
// Draft Management
// ---------------------------------------------------------------------------

function getDraftsPath(contentDir) {
  return path.join(contentDir, 'SOCIAL-DRAFTS.json');
}

function loadDrafts(contentDir) {
  const draftsPath = getDraftsPath(contentDir);
  if (fs.existsSync(draftsPath)) {
    try { return JSON.parse(fs.readFileSync(draftsPath, 'utf8')); } catch (e) { /* ignore */ }
  }
  return { drafts: [] };
}

function saveDrafts(contentDir, draftsData) {
  fs.writeFileSync(getDraftsPath(contentDir), JSON.stringify(draftsData, null, 2), 'utf8');
}

function savePostedIds(contentDir, platform, sectionId, type, postedAt, urls = []) {
  const postedIdsFile = path.join(contentDir, 'POSTED-IDS.json');
  let postedIds = [];
  if (fs.existsSync(postedIdsFile)) {
    try { postedIds = JSON.parse(fs.readFileSync(postedIdsFile, 'utf8')); } catch (e) { /* ignore */ }
  }
  for (const url of urls) {
    const tweetMatch = String(url || '').match(/status\/(\d+)/);
    if (tweetMatch && !postedIds.some((p) => p.id === tweetMatch[1])) {
      postedIds.push({ id: tweetMatch[1], platform, section: sectionId, type, postedAt });
    }
  }
  if (postedIds.length > 0) {
    fs.writeFileSync(postedIdsFile, JSON.stringify(postedIds, null, 2), 'utf8');
  }
}

function buildDraftRecord(item, productName, slug, landingUrl, now, contentDir) {
  let content;
  if (item.platform === 'twitter' && item.type === 'thread') {
    content = item._content
      .split(/\n+(?=\*{0,2}Tweet\s*\d|\d+[.)]\s)/)
      .map(t => t.replace(/^\*{0,2}Tweet\s*\d+\s*(?:\([^)]*\))?:?\*{0,2}\s*/i, '').replace(/^---\s*$/gm, '').trim())
      .filter(t => t.length > 10 && !t.startsWith('|') && !t.startsWith('#'));
    if (content.length === 0) content = [item._content.substring(0, 280)];
  } else if (item.platform === 'reddit') {
    const redditPost = parseRedditContent(contentDir, item.contentRef || item.section);
    content = redditPost || { title: productName, body: item._content, subreddit: 'entrepreneur' };
  } else if (item.platform === 'linkedin') {
    content = parseLinkedInContent(contentDir) || item._content;
  } else {
    content = item._content;
  }

  return {
    id: item.section,
    platform: item.platform,
    type: item.type || 'post',
    content,
    slug,
    productName,
    landingUrl: landingUrl || null,
    scheduledFor: `${item.date}T${item.time}:00`,
    status: 'pending',
    createdAt: now.toISOString()
  };
}

/**
 * Load all pending drafts across all products.
 */
function getAllPendingDrafts() {
  const productsDir = path.join(BASE_DIR, 'products');
  if (!fs.existsSync(productsDir)) return [];
  const allDrafts = [];
  try {
    for (const dir of fs.readdirSync(productsDir)) {
      const contentDir = path.join(productsDir, dir, 'content');
      const draftsPath = getDraftsPath(contentDir);
      if (fs.existsSync(draftsPath)) {
        try {
          const data = JSON.parse(fs.readFileSync(draftsPath, 'utf8'));
          for (const d of (data.drafts || [])) {
            if (d.status === 'pending') {
              allDrafts.push({ ...d, _contentDir: contentDir, _productDir: dir });
            }
          }
        } catch (e) { /* skip corrupt */ }
      }
    }
  } catch (e) { /* ignore */ }
  return allDrafts;
}

// ---------------------------------------------------------------------------
// checkAndPostSocial — Now saves drafts instead of auto-posting
// ---------------------------------------------------------------------------

async function checkAndPostSocial(date, state) {
  const dayState = getPipelineDayState(state, date);
  const slug = dayState.slug;
  if (!slug) return 'skip';

  const productDir = path.join(BASE_DIR, 'products', `${date}-${slug}`);
  const contentDir = path.join(productDir, 'content');

  loadSocialConfig();
  if (!socialConfig) {
    dayState.socialPost.status = 'complete';
    return 'complete';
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

  // Load existing drafts to avoid duplicates
  const draftsData = loadDrafts(contentDir);
  const existingIds = new Set(draftsData.drafts.map(d => d.id));

  if (!dayState.socialPost.posted) dayState.socialPost.posted = [];
  dayState.socialPost.status = 'active';

  const now = new Date();
  const productName = dayState.topProduct || slug;
  const landingUrl = dayState.landingPage && dayState.landingPage.liveUrl;
  let newDrafts = 0;
  let directPosts = 0;

  // Prepare all ready items (scheduled time has passed, not already drafted/posted)
  const readyItems = schedule.filter(item => {
    if (dayState.socialPost.posted.includes(item.section)) return false;
    if (existingIds.has(item.section)) return false;
    const scheduledDate = new Date(`${item.date}T${item.time}:00`);
    if (isNaN(scheduledDate.getTime()) || scheduledDate > now) return false;
    const content = getPostContent(contentDir, item.file, item.section, item.contentRef);
    if (!content) return false;
    item._content = content;
    return true;
  });

  // Inject UTM links and publish directly to Twitter when possible; otherwise save drafts.
  for (const item of readyItems) {
    if (landingUrl) {
      item._content = injectUtmLinks(item._content, landingUrl, item.platform, item.type, slug, item.section);
    }

    const draftRecord = buildDraftRecord(item, productName, slug, landingUrl, now, contentDir);
    if (item.platform === 'twitter' && canDirectPostToTwitter()) {
      const tweets = Array.isArray(draftRecord.content)
        ? draftRecord.content
        : [String(draftRecord.content || '').substring(0, 280)];
      const posted = await postToTwitter(tweets);
      const urls = posted.filter((r) => r.url).map((r) => r.url);
      if (urls.length > 0) {
        const postedAt = new Date().toISOString();
        dayState.socialPost.posted.push(item.section);
        savePostedIds(contentDir, 'twitter', item.section, item.type || 'post', postedAt, urls);
        directPosts++;
        console.log(`[social] Auto-posted twitter/${item.section} for ${productName}`);
        continue;
      }
      draftRecord.lastError = posted.map((r) => r.error).filter(Boolean).join(', ') || 'Twitter auto-post failed';
      draftRecord.autoPostAttemptedAt = new Date().toISOString();
    }

    draftsData.drafts.push(draftRecord);
    newDrafts++;
  }

  if (newDrafts > 0 || directPosts > 0) {
    saveDrafts(contentDir, draftsData);
    dayState.socialPost.pendingDrafts = draftsData.drafts.filter(d => d.status === 'pending').length;
    dayState.socialPost.status = dayState.socialPost.pendingDrafts > 0 ? 'drafts_ready' : 'active';
  }

  if (directPosts > 0) {
    console.log(`[social] ${directPosts} twitter post(s) published directly for ${productName}`);
  }

  if (newDrafts > 0) {
    console.log(`[social] ${newDrafts} draft(s) saved for ${productName} — awaiting approval`);

    // Send email notification
    try {
      const { getEmailConfig } = require('../integrations/emailService');
      const emailConfig = getEmailConfig();
      if (emailConfig && emailConfig.defaults && emailConfig.defaults.smtp_user) {
        const nodemailer = require('nodemailer');
        const transport = nodemailer.createTransport({
          host: emailConfig.defaults.smtp_host || 'smtp.gmail.com',
          port: emailConfig.defaults.smtp_port || 587,
          secure: false,
          auth: { user: emailConfig.defaults.smtp_user, pass: emailConfig.defaults.smtp_pass }
        });

        const draftSummary = draftsData.drafts
          .filter(d => d.status === 'pending')
          .map(d => `- [${d.platform.toUpperCase()}] ${(Array.isArray(d.content) ? d.content[0] : (typeof d.content === 'string' ? d.content : d.content.title || '')).substring(0, 80)}...`)
          .join('\n');

        await transport.sendMail({
          from: emailConfig.defaults.smtp_user,
          to: emailConfig.defaults.smtp_user,
          subject: `[Mamba] ${draftsData.drafts.filter(d => d.status === 'pending').length} social drafts ready for ${productName}`,
          text: `Social media drafts are ready for review.\n\nProduct: ${productName}\nDrafts:\n${draftSummary}\n\nReview and approve at: http://localhost:3000 (Drafts tab)`,
          html: `<h2>Social Drafts Ready</h2><p><strong>Product:</strong> ${productName}</p><pre>${draftSummary}</pre><p><a href="http://localhost:3000">Open Dashboard to review &amp; post</a></p>`
        });
        console.log(`[social] Notification email sent for ${productName} drafts`);
      }
    } catch (e) {
      console.log(`[social] Email notification skipped: ${e.message}`);
    }
  }

  // Check if all items are either posted or drafted
  const allHandled = schedule.every(s =>
    dayState.socialPost.posted.includes(s.section) ||
    draftsData.drafts.some(d => d.id === s.section)
  );
  if (allHandled && dayState.socialPost.posted.length === schedule.length) {
    dayState.socialPost.status = 'complete';
  }

  dayState.socialPost.file = `products/${date}-${slug}/content/SOCIAL-REPORT.md`;
  return dayState.socialPost.status;
}

// ---------------------------------------------------------------------------
// Post an approved draft (called from dashboard)
// ---------------------------------------------------------------------------

async function postApprovedDraft(draftId, productDir) {
  const contentDir = path.join(productDir, 'content');
  const draftsData = loadDrafts(contentDir);
  const draft = draftsData.drafts.find(d => d.id === draftId && d.status === 'pending');
  if (!draft) return { ok: false, error: 'Draft not found or already posted' };

  loadSocialConfig();
  if (!socialConfig) return { ok: false, error: 'Social config not loaded' };

  let result = { ok: false, error: 'Platform not configured' };

  if (draft.platform === 'twitter') {
    if (!socialConfig.twitter || !socialConfig.twitter.api_key) return { ok: false, error: 'Twitter not configured' };
    const tweets = Array.isArray(draft.content) ? draft.content : [String(draft.content).substring(0, 280)];
    const posted = await postToTwitter(tweets);
    const urls = posted.filter(r => r.url).map(r => r.url);
    result = urls.length > 0 ? { ok: true, urls, platform: 'twitter' } : { ok: false, error: posted.map(r => r.error).filter(Boolean).join(', ') || 'No tweets posted' };
  }

  if (draft.platform === 'reddit') {
    if (!socialConfig.reddit || !socialConfig.reddit.client_id) return { ok: false, error: 'Reddit not configured' };
    const post = typeof draft.content === 'object' && !Array.isArray(draft.content) ? draft.content : { title: draft.productName, body: String(draft.content), subreddit: 'entrepreneur' };
    const posted = await postToReddit(post.subreddit || 'entrepreneur', post.title, post.body);
    result = posted.url ? { ok: true, urls: [posted.url], platform: 'reddit' } : { ok: false, error: posted.error || 'Reddit post failed' };
  }

  if (draft.platform === 'linkedin') {
    if (!socialConfig.linkedin || !socialConfig.linkedin.access_token) return { ok: false, error: 'LinkedIn not configured' };
    const text = typeof draft.content === 'string' ? draft.content : JSON.stringify(draft.content);
    const articleUrl = draft.landingUrl ? buildUtmUrl(draft.landingUrl, 'linkedin', 'post', draft.slug, draft.id) : null;
    const posted = await postToLinkedIn(text, articleUrl);
    result = posted.url ? { ok: true, urls: [posted.url], platform: 'linkedin' } : { ok: false, error: posted.error || 'LinkedIn post failed' };
  }

  if (draft.platform === 'hackernews') {
    result = { ok: true, urls: [], platform: 'hackernews', note: 'Copy content and post manually to news.ycombinator.com' };
  }

  // Update draft status
  if (result.ok) {
    draft.status = 'posted';
    draft.postedAt = new Date().toISOString();
    draft.urls = result.urls || [];
    saveDrafts(contentDir, draftsData);

    // Save to POSTED-IDS.json for engagement tracking
    const postedIdsFile = path.join(contentDir, 'POSTED-IDS.json');
    let postedIds = [];
    if (fs.existsSync(postedIdsFile)) {
      try { postedIds = JSON.parse(fs.readFileSync(postedIdsFile, 'utf8')); } catch (e) { /* ignore */ }
    }
    for (const url of (result.urls || [])) {
      const tweetMatch = url.match(/status\/(\d+)/);
      if (tweetMatch && !postedIds.some(p => p.id === tweetMatch[1])) {
        postedIds.push({ id: tweetMatch[1], platform: draft.platform, section: draft.id, type: draft.type, postedAt: draft.postedAt });
      }
    }
    if (postedIds.length > 0) {
      fs.writeFileSync(postedIdsFile, JSON.stringify(postedIds, null, 2), 'utf8');
    }

    console.log(`[social] Draft posted: ${draft.platform}/${draft.id} for ${draft.productName}`);
  }

  return result;
}

/**
 * Edit a draft's content before posting.
 */
function editDraft(draftId, productDir, newContent) {
  const contentDir = path.join(productDir, 'content');
  const draftsData = loadDrafts(contentDir);
  const draft = draftsData.drafts.find(d => d.id === draftId && d.status === 'pending');
  if (!draft) return false;
  draft.content = newContent;
  draft.editedAt = new Date().toISOString();
  saveDrafts(contentDir, draftsData);
  return true;
}

/**
 * Dismiss a draft (skip it).
 */
function dismissDraft(draftId, productDir) {
  const contentDir = path.join(productDir, 'content');
  const draftsData = loadDrafts(contentDir);
  const draft = draftsData.drafts.find(d => d.id === draftId && d.status === 'pending');
  if (!draft) return false;
  draft.status = 'dismissed';
  draft.dismissedAt = new Date().toISOString();
  saveDrafts(contentDir, draftsData);
  return true;
}

async function publishGrowthDraftSet({ slug, productName, landingUrl, draftSet, sectionId }) {
  loadSocialConfig();
  if (!socialConfig) {
    return { published: false, reason: 'missing_social_config', posts: [] };
  }
  if (!isSocialPostingEnabled()) {
    return { published: false, reason: 'social_posting_disabled', posts: [] };
  }
  if (!draftSet) {
    return { published: false, reason: 'missing_draft_set', posts: [] };
  }

  const posts = [];
  const section = sectionId || `growth-${Date.now()}`;
  const chosenPlatform = String(draftSet.preferredPlatform || 'twitter').toLowerCase();

  if (chosenPlatform === 'twitter' && socialConfig.twitter && socialConfig.twitter.api_key) {
    const threadSource = injectUtmLinks(draftSet.twitter || '', landingUrl, 'twitter', 'thread', slug, section);
    const tweets = threadSource
      .split(/\n+(?=\d+[.)]\s)/)
      .map((t) => t.replace(/^\d+[.)]\s*/, '').trim())
      .filter((t) => t.length > 10)
      .slice(0, 5);
    const results = await postToTwitter(tweets.length ? tweets : [threadSource.substring(0, 280)]);
    posts.push({
      platform: 'twitter',
      urls: results.filter((r) => r.url).map((r) => r.url),
      errors: results.filter((r) => r.error).map((r) => r.error)
    });
  } else if (chosenPlatform === 'reddit' && socialConfig.reddit && socialConfig.reddit.client_id) {
    const redditContent = injectUtmLinks(draftSet.reddit || '', landingUrl, 'reddit', 'post', slug, section);
    const lines = redditContent.split('\n').filter(Boolean);
    const titleLine = lines.find((line) => /^Title:/i.test(line)) || '';
    const title = titleLine.replace(/^Title:\s*/i, '').trim() || `${productName || slug}: growth test`;
    const body = lines.filter((line) => line !== titleLine).join('\n').trim();
    const subreddit = (socialConfig.reddit && socialConfig.reddit.default_subreddit) || 'entrepreneur';
    const result = await postToReddit(subreddit, title, body);
    posts.push({
      platform: 'reddit',
      urls: result.url ? [result.url] : [],
      errors: result.error ? [result.error] : []
    });
  } else if (chosenPlatform === 'linkedin' && socialConfig.linkedin && socialConfig.linkedin.access_token) {
    const linkedInText = injectUtmLinks(draftSet.linkedin || '', landingUrl, 'linkedin', 'post', slug, section);
    const articleUrl = landingUrl ? buildUtmUrl(landingUrl, 'linkedin', 'post', slug, section) : null;
    const result = await postToLinkedIn(linkedInText, articleUrl);
    posts.push({
      platform: 'linkedin',
      urls: result.url ? [result.url] : [],
      errors: result.error ? [result.error] : []
    });
  } else {
    return { published: false, reason: 'preferred_platform_unavailable', posts: [] };
  }

  const successCount = posts.reduce((sum, post) => sum + ((post.urls && post.urls.length) || 0), 0);
  return {
    published: successCount > 0,
    reason: successCount > 0 ? null : 'publish_failed',
    posts
  };
}

module.exports = {
  loadSocialConfig,
  postToTwitter,
  parseTwitterThreads,
  parseContentSchedule,
  getPostContent,
  checkAndPostSocial,
  publishGrowthDraftSet,
  buildUtmUrl,
  injectUtmLinks,
  canDirectPostToTwitter,
  buildDraftRecord,
  getAllPendingDrafts,
  postApprovedDraft,
  editDraft,
  dismissDraft,
  loadDrafts
};
