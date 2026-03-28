/**
 * Intelligence Brief Builder — Aggregates all data sources into a single
 * markdown document for the iteration review agent.
 *
 * No API calls — reads files already populated by scheduled tasks.
 * Capped at ~3000 tokens (5-8 items per section).
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');

let sanitizeForPrompt;
try { sanitizeForPrompt = require('../selfmod/contentSanitizer').sanitizeForPrompt; }
catch (e) { sanitizeForPrompt = (text) => ({ text, filtered: 0 }); }

const KNOWLEDGE_DIR = path.join(BASE_DIR, 'knowledge');
const SUPPORT_DIR = path.join(BASE_DIR, 'dashboard', 'support');

function safeReadJson(filePath) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) { /* ignore */ }
  return null;
}

function safeReadText(filePath) {
  try {
    if (fs.existsSync(filePath)) return fs.readFileSync(filePath, 'utf8');
  } catch (e) { /* ignore */ }
  return null;
}

function loadCommunityEntries(slug, date) {
  try {
    const contentDir = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content');
    const file = path.join(contentDir, 'COMMUNITY.json');
    if (!fs.existsSync(file)) return [];
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch (e) {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Section builders (each returns markdown string or '')
// ---------------------------------------------------------------------------

function buildEngagementSection(slug, date) {
  const engPath = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content', 'ENGAGEMENT.json');
  const engagement = safeReadJson(engPath);
  if (!engagement || engagement.length === 0) return '';

  const sorted = [...engagement]
    .filter(e => e.metrics)
    .map(e => {
      const m = e.metrics;
      const totalEng = (m.likes || 0) + (m.retweets || 0) + (m.replies || 0) + (m.quotes || 0);
      const impressions = m.impressions || 1;
      return { ...e, totalEng, engRate: totalEng / impressions };
    })
    .sort((a, b) => b.engRate - a.engRate);

  if (sorted.length === 0) return '';

  const top = sorted.slice(0, 3);
  const bottom = sorted.slice(-2).filter(e => e.engRate < 0.01);
  const avgEng = sorted.reduce((s, e) => s + e.engRate, 0) / sorted.length;

  let section = '## ENGAGEMENT INTELLIGENCE\n';
  section += `Average engagement rate: ${(avgEng * 100).toFixed(1)}% across ${sorted.length} posts\n\n`;
  section += 'Top performers:\n';
  for (const p of top) {
    section += `- ${p.platform} "${p.section || p.postId}": ${(p.engRate * 100).toFixed(1)}% eng, ${p.conversions || 0} conversions\n`;
  }
  if (bottom.length > 0) {
    section += '\nUnderperformers:\n';
    for (const p of bottom) {
      section += `- ${p.platform} "${p.section || p.postId}": ${(p.engRate * 100).toFixed(1)}% eng\n`;
    }
  }
  return section + '\n';
}

function buildLandingAnalyticsSection(slug, date) {
  try {
    const { aggregateLandingAnalytics } = require('../analytics/landingAnalytics');
    const analytics = aggregateLandingAnalytics(slug, date);
    if (!analytics || analytics.totalPageviews < 2) return '';

    let section = '## LANDING PAGE ANALYTICS\n';
    section += `- Pageviews: ${analytics.totalPageviews} (${analytics.uniqueVisitors} unique)\n`;
    section += `- Conversion rate: ${analytics.conversionRate}%\n`;
    section += `- Bounce rate: ${analytics.bounceRate}%\n`;
    section += `- Avg scroll depth: ${analytics.avgScrollDepth}%\n`;
    section += `- Avg session: ${analytics.avgDuration}s\n`;
    if (analytics.topDropOffSection) {
      section += `- Top drop-off: "${analytics.topDropOffSection}" section (${analytics.topDropOffRate}% exit)\n`;
    }
    if (analytics.formFunnel) {
      const f = analytics.formFunnel;
      section += `- Form funnel: ${f.viewedForm} viewed → ${f.focusedInput} focused → ${f.submitted} submitted\n`;
    }
    return section + '\n';
  } catch (e) { return ''; }
}

function buildSupportSection(slug) {
  if (!fs.existsSync(SUPPORT_DIR)) return '';

  try {
    const tickets = fs.readdirSync(SUPPORT_DIR)
      .filter(f => f.endsWith('.json'))
      .map(f => { try { return JSON.parse(fs.readFileSync(path.join(SUPPORT_DIR, f), 'utf8')); } catch (e) { return null; } })
      .filter(t => t && t.slug === slug);

    if (tickets.length === 0) return '';

    const unanswered = tickets.filter(t => t.status !== 'answered');
    const themes = {};
    for (const t of tickets) {
      const question = (t.question || t.message || '').toLowerCase();
      // Simple theme extraction: first 5 significant words
      const words = question.split(/\s+/).filter(w => w.length > 4).slice(0, 3).join(' ');
      if (words) themes[words] = (themes[words] || 0) + 1;
    }

    let section = '## SUPPORT TICKET ANALYSIS\n';
    section += `- Total tickets: ${tickets.length} (${unanswered.length} unanswered)\n`;
    const topThemes = Object.entries(themes).sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (topThemes.length > 0) {
      section += '- Common themes:\n';
      for (const [theme, count] of topThemes) {
        section += `  - "${theme}" (${count}x)\n`;
      }
    }
    // Show latest unanswered questions (sanitized — support tickets are user input)
    if (unanswered.length > 0) {
      section += '- Latest unanswered:\n';
      for (const t of unanswered.slice(-3)) {
        const raw = (t.question || t.message || '').substring(0, 100);
        const safe = sanitizeForPrompt(raw, 'support-ticket').text;
        section += `  - "${safe}"\n`;
      }
    }
    return section + '\n';
  } catch (e) { return ''; }
}

function buildTrendSection(slug, date) {
  const trendPath = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content', 'TREND-BRIEF.md');
  const content = safeReadText(trendPath);
  if (!content || content.length < 50) return '';

  // Extract just the key points (first 15 lines of actual content)
  const lines = content.split('\n')
    .filter(l => l.startsWith('- ') || l.startsWith('### '))
    .slice(0, 8);

  if (lines.length === 0) return '';

  let section = '## NICHE TRENDS\n';
  section += lines.join('\n') + '\n';
  return section + '\n';
}

function buildCompetitorSection(slug, date) {
  const briefPath = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'COMPETITOR-BRIEF.md');
  const content = safeReadText(briefPath);
  if (!content || content.length < 50) return '';

  const lines = content.split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('## ') || line.startsWith('- '))
    .slice(0, 12);

  if (lines.length === 0) return '';

  let section = '## COMPETITOR INTELLIGENCE\n';
  section += lines.join('\n') + '\n';
  return section + '\n';
}

function buildCommunitySection(slug, date) {
  const entries = loadCommunityEntries(slug, date);
  if (!entries.length) return '';

  const replies = entries.flatMap((entry) => Array.isArray(entry.replies) ? entry.replies : []);
  const flagged = replies.filter((reply) => Array.isArray(reply.flags) && reply.flags.length > 0);
  if (!flagged.length) return '';

  const byFlag = {};
  for (const reply of flagged) {
    for (const flag of reply.flags) {
      byFlag[flag] = (byFlag[flag] || 0) + 1;
    }
  }

  let section = '## COMMUNITY INTELLIGENCE\n';
  section += `- ${flagged.length} flagged community replies from ${replies.length} total replies\n`;
  const topFlags = Object.entries(byFlag).sort((a, b) => b[1] - a[1]).slice(0, 4);
  if (topFlags.length > 0) {
    section += '- Main community signals:\n';
    for (const [flag, count] of topFlags) {
      section += `  - ${flag.replace(/_/g, ' ')} (${count})\n`;
    }
  }
  section += '- Recent flagged replies:\n';
  for (const reply of flagged.slice(-5)) {
    const raw = String(reply.text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    const safe = sanitizeForPrompt(raw, 'community-reply').text;
    section += `  - [${reply.platform}] ${reply.flags.join(', ')}: "${safe}"\n`;
  }
  return section + '\n';
}

function buildWinningMessagesSection() {
  const bank = safeReadJson(path.join(KNOWLEDGE_DIR, 'winning-messages.json'));
  if (!bank || !bank.hooks || bank.hooks.length === 0) return '';

  let section = '## WINNING MESSAGES\n';
  section += 'Top hooks:\n';
  for (const h of bank.hooks.slice(0, 5)) {
    section += `- "${h.text}" (${h.platform}, ${h.engagement} eng, ${h.conversions || 0} conv)\n`;
  }
  if (bank.angles && bank.angles.length > 0) {
    section += 'Best angles:\n';
    for (const a of bank.angles.slice(0, 3)) {
      section += `- ${a.type}: avg ${a.avgEngagement} engagement (${a.postCount} posts)\n`;
    }
  }
  return section + '\n';
}

function buildABTestSection(slug) {
  const tests = safeReadJson(path.join(KNOWLEDGE_DIR, 'ab-tests.json'));
  if (!tests || !Array.isArray(tests)) return '';

  const relevant = tests.filter(t => t.slug === slug);
  if (relevant.length === 0) return '';

  let section = '## A/B TEST RESULTS\n';
  for (const test of relevant.slice(0, 3)) {
    if (test.status === 'completed' && test.winner) {
      section += `- ${test.variable}: winner is "${test.winner}"`;
      if (test.results) {
        const winStats = test.results.find(r => r.name === test.winner);
        if (winStats) section += ` (${(winStats.avgEngRate * 100).toFixed(1)}% eng)`;
      }
      section += '\n';
    } else if (test.status === 'active') {
      const leader = test.variants.reduce((best, v) => {
        const avg = v.results.length > 0 ? v.results.reduce((s, r) => s + r.engagementRate, 0) / v.results.length : 0;
        return avg > (best.avg || 0) ? { name: v.name, avg, count: v.results.length } : best;
      }, {});
      section += `- ${test.variable}: testing — leader is "${leader.name || '?'}" (${leader.count || 0} data points)\n`;
    }
  }
  return section + '\n';
}

function buildCrossProductSection(slug) {
  const patterns = safeReadJson(path.join(KNOWLEDGE_DIR, 'iteration-patterns.json'));
  if (!patterns || !patterns.patterns || patterns.patterns.length === 0) return '';

  // Find patterns not yet applied to this product with positive impact
  const applicable = patterns.patterns
    .filter(p => !p.appliedTo.includes(slug))
    .filter(p => p.metricsImpact && (p.metricsImpact.supportTicketsDelta < 0 || p.metricsImpact.conversionDelta > 0))
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 5);

  if (applicable.length === 0) return '';

  let section = '## CROSS-PRODUCT LEARNINGS\n';
  section += 'Improvements that worked on other products:\n';
  for (const p of applicable) {
    section += `- [${p.type}] "${p.summary}" (from ${p.sourceProduct}, confidence ${(p.confidence * 100).toFixed(0)}%)\n`;
  }
  return section + '\n';
}

function buildErrorSection(slug) {
  const errorData = safeReadJson(path.join(KNOWLEDGE_DIR, 'error-rate.json'));
  if (!errorData) return '';

  // Extract recent errors mentioning this slug
  const errors = (errorData.errors || errorData)
  const relevant = (Array.isArray(errors) ? errors : [])
    .filter(e => {
      const msg = typeof e === 'string' ? e : (e.message || e.error || JSON.stringify(e));
      return msg.toLowerCase().includes(slug.toLowerCase());
    })
    .slice(-5);

  if (relevant.length === 0) return '';

  let section = '## ERROR PATTERNS\n';
  for (const e of relevant) {
    const msg = typeof e === 'string' ? e : (e.message || e.error || '');
    section += `- ${msg.substring(0, 120)}\n`;
  }
  return section + '\n';
}

// ---------------------------------------------------------------------------
// Main builder
// ---------------------------------------------------------------------------

/**
 * Build intelligence brief aggregating all data sources.
 * Returns markdown string capped at ~3000 tokens.
 */
function buildIntelligenceBrief(slug, date, dayState) {
  if (!slug || !date) return '';

  const sections = [
    buildEngagementSection(slug, date),
    buildLandingAnalyticsSection(slug, date),
    buildSupportSection(slug),
    buildTrendSection(slug, date),
    buildCompetitorSection(slug, date),
    buildCommunitySection(slug, date),
    buildWinningMessagesSection(),
    buildABTestSection(slug),
    buildCrossProductSection(slug),
    buildErrorSection(slug)
  ].filter(Boolean);

  if (sections.length === 0) return '';

  return sections.join('');
}

module.exports = { buildIntelligenceBrief };
