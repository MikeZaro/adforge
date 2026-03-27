const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { getFeedbackEntries, markProcessed, listFeedbackSlugs, pruneOldTelemetry } = require('./feedbackStore');
const { deduplicateAndScore } = require('./feedbackScoring');

/**
 * Aggregate feedback for a specific product slug and write FEEDBACK.md.
 */
function aggregateFeedbackForSlug(slug, date) {
  const buildDir = findBuildDir(slug, date);
  if (!buildDir) return null;

  // Get unprocessed entries
  const entries = getFeedbackEntries(slug, { processed: false, limit: 10000 });
  if (entries.length === 0) return null;

  // Split by type
  const formEntries = entries.filter(e => e.type === 'form' || e.type === 'email_reply' || e.type === 'bug_report');
  const telemetryEntries = entries.filter(e => e.type === 'telemetry');

  // Score and deduplicate form-based feedback
  const scored = deduplicateAndScore(formEntries);

  // Analyze telemetry
  const telemetryAnalysis = analyzeTelemetry(telemetryEntries);

  // Group scored items by category
  const bugs = scored.filter(s => s.entry.category === 'bug' || s.entry.category === 'error');
  const features = scored.filter(s => s.entry.category === 'feature_request');
  const uxIssues = scored.filter(s => s.entry.category === 'ux_issue');
  const general = scored.filter(s => !['bug', 'error', 'feature_request', 'ux_issue'].includes(s.entry.category));

  // Build FEEDBACK.md
  const lines = [];
  const productName = slug.split('-').filter((_, i) => i > 0).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  lines.push(`# User Feedback: ${productName}`);
  lines.push(`Last updated: ${new Date().toISOString()}`);
  lines.push(`Total entries: ${entries.length} (${formEntries.length} reports, ${telemetryEntries.length} telemetry events)`);
  lines.push('');

  // Critical Bugs
  if (bugs.length > 0 || telemetryAnalysis.topErrors.length > 0) {
    lines.push('## Critical Bugs');
    for (const b of bugs) {
      const msg = b.entry.content.message || b.entry.content.error || 'No description';
      const count = b.count > 1 ? ` \u2014 reported ${b.count} times` : '';
      lines.push(`- [BUG] ${msg}${count}`);
    }
    for (const err of telemetryAnalysis.topErrors.slice(0, 5)) {
      lines.push(`- [TELEMETRY] "${err.message}" \u2014 seen ${err.count} times`);
    }
    lines.push('');
  }

  // Feature Requests
  if (features.length > 0) {
    lines.push('## Feature Requests');
    for (const f of features) {
      const msg = f.entry.content.message || 'No description';
      const count = f.count > 1 ? ` \u2014 ${f.count} requests` : '';
      const email = f.entry.source.email ? ` (from: ${f.entry.source.email})` : '';
      lines.push(`- [FEATURE] ${msg}${count}${email}`);
    }
    lines.push('');
  }

  // UX Issues
  if (uxIssues.length > 0) {
    lines.push('## UX Issues');
    for (const u of uxIssues) {
      const msg = u.entry.content.message || 'No description';
      lines.push(`- [UX] ${msg}`);
    }
    lines.push('');
  }

  // Usage Insights from telemetry
  if (telemetryAnalysis.totalSessions > 0) {
    lines.push('## Usage Insights');
    if (telemetryAnalysis.topFeatures.length > 0) {
      lines.push('Most used features:');
      for (const f of telemetryAnalysis.topFeatures.slice(0, 5)) {
        lines.push(`- ${f.name}: ${f.count} uses`);
      }
    }
    if (telemetryAnalysis.topPages.length > 0) {
      lines.push('Most visited pages:');
      for (const p of telemetryAnalysis.topPages.slice(0, 5)) {
        lines.push(`- ${p.page}: ${p.count} views`);
      }
    }
    lines.push(`Sessions: ${telemetryAnalysis.totalSessions}`);
    if (telemetryAnalysis.avgSessionDuration > 0) {
      lines.push(`Average session: ${Math.round(telemetryAnalysis.avgSessionDuration / 1000)}s`);
    }
    lines.push(`Error rate: ${telemetryAnalysis.errorRate.toFixed(1)} errors per 100 sessions`);
    lines.push('');
  }

  // Raw feedback (non-bug, non-feature, non-ux)
  if (general.length > 0) {
    lines.push('## Other Feedback');
    for (const g of general.slice(0, 10)) {
      const msg = g.entry.content.message || '';
      const type = g.entry.type === 'email_reply' ? 'email reply' : g.entry.type;
      const date = g.entry.metadata.receivedAt ? g.entry.metadata.receivedAt.split('T')[0] : '';
      if (msg) lines.push(`- "${msg}" \u2014 ${type}, ${date}`);
    }
    lines.push('');
  }

  // Write FEEDBACK.md
  const feedbackPath = path.join(buildDir, 'FEEDBACK.md');
  fs.writeFileSync(feedbackPath, lines.join('\n'), 'utf8');

  // Mark all as processed
  const allIds = entries.map(e => e.id);
  markProcessed(slug, allIds);

  console.log(`[feedback] Aggregated ${entries.length} entries for ${slug} -> FEEDBACK.md`);
  return { slug, entriesProcessed: entries.length, feedbackPath };
}

/**
 * Aggregate feedback for all products that have feedback data.
 */
function aggregateAllFeedback() {
  const slugs = listFeedbackSlugs();
  const results = [];

  for (const slug of slugs) {
    // Find the most recent date for this slug's build
    const date = findBuildDate(slug);
    if (!date) continue;

    const result = aggregateFeedbackForSlug(slug, date);
    if (result) results.push(result);

    // Prune old telemetry while we're here
    pruneOldTelemetry(slug, 30);
  }

  if (results.length > 0) {
    console.log(`[feedback] Aggregation complete: ${results.length} products updated`);
  }
  return results;
}

/**
 * Find the build directory for a slug+date combo.
 */
function findBuildDir(slug, date) {
  const buildsDir = path.join(BASE_DIR, 'builds');
  if (!fs.existsSync(buildsDir)) return null;

  // Try exact match first
  if (date) {
    const exact = path.join(buildsDir, `${date}-${slug}`);
    if (fs.existsSync(exact)) return exact;
  }

  // Search for any build matching the slug
  try {
    const dirs = fs.readdirSync(buildsDir, { withFileTypes: true })
      .filter(d => d.isDirectory() && d.name.includes(slug))
      .sort((a, b) => b.name.localeCompare(a.name)); // newest first
    if (dirs.length > 0) return path.join(buildsDir, dirs[0].name);
  } catch (e) {}
  return null;
}

/**
 * Find the build date from the builds directory for a slug.
 */
function findBuildDate(slug) {
  const buildsDir = path.join(BASE_DIR, 'builds');
  if (!fs.existsSync(buildsDir)) return null;

  try {
    const dirs = fs.readdirSync(buildsDir, { withFileTypes: true })
      .filter(d => d.isDirectory() && d.name.includes(slug))
      .sort((a, b) => b.name.localeCompare(a.name));
    if (dirs.length > 0) {
      const match = dirs[0].name.match(/^(\d{4}-\d{2}-\d{2})/);
      return match ? match[1] : null;
    }
  } catch (e) {}
  return null;
}

/**
 * Analyze telemetry events for usage insights.
 */
function analyzeTelemetry(entries) {
  const pages = {};
  const features = {};
  const errors = {};
  const sessions = new Set();
  const sessionDurations = [];

  for (const e of entries) {
    const content = e.content || {};
    const source = e.source || {};

    if (source.sessionId) sessions.add(source.sessionId);

    switch (content.event) {
      case 'pageview':
        if (content.page) pages[content.page] = (pages[content.page] || 0) + 1;
        break;
      case 'feature_use':
        if (content.details) features[content.details] = (features[content.details] || 0) + 1;
        break;
      case 'error':
        if (content.details) {
          const key = content.details.slice(0, 100);
          errors[key] = (errors[key] || 0) + 1;
        }
        break;
      case 'session_end':
        if (content.duration) sessionDurations.push(content.duration);
        break;
    }
  }

  const totalSessions = sessions.size || (sessionDurations.length > 0 ? sessionDurations.length : 0);
  const errorCount = Object.values(errors).reduce((a, b) => a + b, 0);

  return {
    totalSessions,
    avgSessionDuration: sessionDurations.length > 0
      ? sessionDurations.reduce((a, b) => a + b, 0) / sessionDurations.length
      : 0,
    errorRate: totalSessions > 0 ? (errorCount / totalSessions) * 100 : 0,
    topPages: Object.entries(pages)
      .map(([page, count]) => ({ page, count }))
      .sort((a, b) => b.count - a.count),
    topFeatures: Object.entries(features)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count),
    topErrors: Object.entries(errors)
      .map(([message, count]) => ({ message, count }))
      .sort((a, b) => b.count - a.count)
  };
}

module.exports = { aggregateFeedbackForSlug, aggregateAllFeedback };
