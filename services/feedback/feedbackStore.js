const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');

const FEEDBACK_DIR = path.join(BASE_DIR, 'products', 'feedback');

function getFeedbackDir(slug) {
  const dir = path.join(FEEDBACK_DIR, slug);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getRawPath(slug) {
  return path.join(getFeedbackDir(slug), 'raw.json');
}

function generateId() {
  const ts = Date.now();
  const rand = Math.random().toString(36).slice(2, 8);
  return `fb_${ts}_${rand}`;
}

/**
 * Append a feedback entry to products/feedback/{slug}/raw.json
 */
function appendFeedback(slug, entry) {
  const filePath = getRawPath(slug);
  let entries = [];
  if (fs.existsSync(filePath)) {
    try { entries = JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch (e) { entries = []; }
  }

  const full = {
    id: generateId(),
    slug,
    type: entry.type || 'form',
    category: entry.category || 'general',
    content: entry.content || {},
    source: entry.source || {},
    metadata: {
      receivedAt: new Date().toISOString(),
      processed: false,
      priority: null,
      ...(entry.metadata || {})
    }
  };

  entries.push(full);
  fs.writeFileSync(filePath, JSON.stringify(entries, null, 2), 'utf8');
  return full;
}

/**
 * Get feedback entries with optional filters
 */
function getFeedbackEntries(slug, filters = {}) {
  const filePath = getRawPath(slug);
  if (!fs.existsSync(filePath)) return [];

  let entries;
  try { entries = JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch (e) { return []; }

  if (filters.type) entries = entries.filter(e => e.type === filters.type);
  if (filters.category) entries = entries.filter(e => e.category === filters.category);
  if (filters.processed !== undefined) entries = entries.filter(e => e.metadata.processed === filters.processed);

  const offset = filters.offset || 0;
  const limit = filters.limit || 100;
  return entries.slice(offset, offset + limit);
}

/**
 * Get a summary of feedback for a slug
 */
function getFeedbackSummary(slug) {
  const filePath = getRawPath(slug);
  if (!fs.existsSync(filePath)) return { slug, total: 0, byType: {}, byCategory: {}, recent: [], topIssues: [] };

  let entries;
  try { entries = JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch (e) {
    return { slug, total: 0, byType: {}, byCategory: {}, recent: [], topIssues: [] };
  }

  const byType = {};
  const byCategory = {};
  for (const e of entries) {
    byType[e.type] = (byType[e.type] || 0) + 1;
    byCategory[e.category] = (byCategory[e.category] || 0) + 1;
  }

  // Recent non-telemetry entries
  const recent = entries
    .filter(e => e.type !== 'telemetry')
    .sort((a, b) => new Date(b.metadata.receivedAt) - new Date(a.metadata.receivedAt))
    .slice(0, 20);

  return { slug, total: entries.length, byType, byCategory, recent };
}

/**
 * Mark entries as processed
 */
function markProcessed(slug, ids) {
  const filePath = getRawPath(slug);
  if (!fs.existsSync(filePath)) return;

  let entries;
  try { entries = JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch (e) { return; }

  const idSet = new Set(ids);
  for (const e of entries) {
    if (idSet.has(e.id)) e.metadata.processed = true;
  }
  fs.writeFileSync(filePath, JSON.stringify(entries, null, 2), 'utf8');
}

/**
 * Remove telemetry entries older than `days`
 */
function pruneOldTelemetry(slug, days = 30) {
  const filePath = getRawPath(slug);
  if (!fs.existsSync(filePath)) return 0;

  let entries;
  try { entries = JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch (e) { return 0; }

  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const before = entries.length;
  entries = entries.filter(e => {
    if (e.type !== 'telemetry') return true;
    return new Date(e.metadata.receivedAt).getTime() > cutoff;
  });

  fs.writeFileSync(filePath, JSON.stringify(entries, null, 2), 'utf8');
  return before - entries.length;
}

/**
 * List all slugs that have feedback
 */
function listFeedbackSlugs() {
  if (!fs.existsSync(FEEDBACK_DIR)) return [];
  return fs.readdirSync(FEEDBACK_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name)
    .filter(name => fs.existsSync(path.join(FEEDBACK_DIR, name, 'raw.json')));
}

module.exports = {
  FEEDBACK_DIR,
  appendFeedback,
  getFeedbackEntries,
  getFeedbackSummary,
  markProcessed,
  pruneOldTelemetry,
  listFeedbackSlugs
};
