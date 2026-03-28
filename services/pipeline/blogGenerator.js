/**
 * Blog Generator — Creates SEO-optimized long-form blog posts per product.
 * Ranks on Google for "[pain point] solution" keywords.
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { spawnAgent } = require('../agents/agentService');

/**
 * Generate a blog post for a product.
 */
async function generateBlogPost(slug, date) {
  const productDir = path.join(BASE_DIR, 'products', `${date}-${slug}`);
  const blogDir = path.join(productDir, 'blog');
  const blogFile = path.join(blogDir, 'post.md');

  // Skip if blog already exists
  if (fs.existsSync(blogFile)) return null;

  // Read context
  const marketingPlan = path.join(productDir, 'MARKETING-PLAN.md');
  const researchFile = path.join(BASE_DIR, 'research', `${date}-pain-points.md`);
  const briefFile = path.join(productDir, 'PRODUCT-BRIEF.md');

  if (!fs.existsSync(marketingPlan) && !fs.existsSync(researchFile)) return null;

  if (!fs.existsSync(blogDir)) fs.mkdirSync(blogDir, { recursive: true });

  const task = `You are an SEO content writer. Write a long-form blog post that will rank on Google for keywords related to this product's problem space.

Read these files:
${fs.existsSync(marketingPlan) ? `1. ${marketingPlan.replace(/\\/g, '/')} — Marketing strategy and messaging` : ''}
${fs.existsSync(researchFile) ? `2. ${researchFile.replace(/\\/g, '/')} — Pain point research and evidence` : ''}
${fs.existsSync(briefFile) ? `3. ${briefFile.replace(/\\/g, '/')} — Product brief with market data` : ''}

## YOUR MISSION:
Write a blog post to: ${blogDir.replace(/\\/g, '/')}/post.md

## BLOG POST REQUIREMENTS:
- **Length:** 1500-2000 words
- **Target keyword:** "[pain point] solution" or "[problem] software" (determine from research)
- **Structure:** H1 title, H2 sections, H3 subsections
- **Tone:** Authoritative but accessible, data-driven
- **Include:**
  - Opening hook with a relatable scenario
  - Problem section with stats from research
  - "Why existing solutions fall short" section
  - Solution approach section (introduce the product naturally, not salesy)
  - Feature highlights with benefits
  - FAQ section (3-4 common questions)
  - CTA: waitlist signup with link to landing page
- **SEO elements in frontmatter:**
  - title (60 chars max)
  - description (155 chars max)
  - keywords (comma-separated)
  - slug

## FORMAT:
\`\`\`markdown
---
title: "SEO Title Here"
description: "Meta description for search results"
keywords: "keyword1, keyword2, keyword3"
slug: "${slug}"
date: "${date}"
---

# Blog Post Title

[content]
\`\`\`

## RULES:
1. Write for search intent — someone Googling this problem should find this useful
2. Use the product name naturally 2-3 times, not in every paragraph
3. Include real stats from the research (not made up numbers)
4. Link to the landing page in the CTA section
5. NO web search — use only provided files

Go.`;

  const runId = await spawnAgent(
    `blog-${date}-${slug}`,
    'claude-haiku-4-5',
    600,
    task,
    'content',
    'low'
  );

  if (runId) {
    console.log(`[blog] Blog post generation spawned for ${slug}`);
  }

  return runId;
}

/**
 * Serve a blog post as HTML.
 */
function serveBlogPost(slug) {
  const { loadPipelineState } = require('./pipelineState');
  const state = loadPipelineState();

  // Find the product date
  let date = null;
  let productName = slug;
  let landingUrl = '';
  for (const [d, ds] of Object.entries(state)) {
    if (ds && ds.slug === slug) {
      date = d;
      productName = ds.topProduct || slug;
      landingUrl = ds.landingPage && ds.landingPage.liveUrl || '';
      break;
    }
  }

  if (!date) return null;

  const blogFile = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'blog', 'post.md');
  if (!fs.existsSync(blogFile)) return null;

  const content = fs.readFileSync(blogFile, 'utf8');

  // Parse frontmatter
  const fmMatch = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  let title = productName;
  let description = '';
  let keywords = '';
  let body = content;

  if (fmMatch) {
    const fm = fmMatch[1];
    const titleMatch = fm.match(/title:\s*"?([^"\n]+)"?/);
    const descMatch = fm.match(/description:\s*"?([^"\n]+)"?/);
    const kwMatch = fm.match(/keywords:\s*"?([^"\n]+)"?/);
    if (titleMatch) title = titleMatch[1].trim();
    if (descMatch) description = descMatch[1].trim();
    if (kwMatch) keywords = kwMatch[1].trim();
    body = fmMatch[2];
  }

  // Convert markdown to basic HTML
  let html = body
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^# (.+)$/gm, '<h1>$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/^- (.+)$/gm, '<li>$1</li>')
    .replace(/(<li>[\s\S]*?<\/li>)/g, '<ul>$1</ul>')
    .replace(/\n\n/g, '</p><p>')
    .replace(/^(?!<[hup])/gm, '<p>')
    .replace(/<p><(h[123]|ul|li)/g, '<$1')
    .replace(/<\/(h[123]|ul|li)><\/p>/g, '</$1>');

  // Wrap in full HTML page with SEO tags
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <meta name="keywords" content="${keywords}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:type" content="article">
  <link rel="canonical" href="/blog/${slug}">
  <style>
    body { margin:0; padding:0; background:#0f0f23; color:#e0e0e0; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif; }
    article { max-width:720px; margin:0 auto; padding:40px 20px; line-height:1.8; }
    h1 { font-size:36px; margin-bottom:16px; }
    h2 { font-size:24px; margin-top:32px; color:#6366f1; }
    h3 { font-size:20px; margin-top:24px; }
    p { color:#bbb; font-size:17px; }
    ul { padding-left:20px; }
    li { color:#bbb; margin:8px 0; }
    strong { color:#e0e0e0; }
    a { color:#6366f1; }
    .cta { text-align:center; margin:40px 0; padding:32px; background:#1a1a2e; border-radius:12px; }
    .cta a { display:inline-block; background:#6366f1; color:#fff; padding:14px 28px; border-radius:8px; text-decoration:none; font-weight:600; font-size:18px; }
    .meta { color:#666; font-size:14px; margin-bottom:32px; }
  </style>
</head>
<body>
  <article>
    <div class="meta">By ${productName} Team &middot; ${date}</div>
    ${html}
    <div class="cta">
      <p style="color:#e0e0e0;font-size:20px;margin-bottom:16px;">Ready to solve this?</p>
      <a href="${landingUrl || '/products/' + date + '-' + slug + '/landing/index.html'}">Join the ${productName} Waitlist</a>
    </div>
  </article>
</body>
</html>`;
}

module.exports = { generateBlogPost, serveBlogPost };
