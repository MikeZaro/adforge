/**
 * Pain Point Store — CRUD with deduplication.
 */

const fs = require('fs');
const path = require('path');
const { validate } = require('./schemaValidator');
const { getNicheDir, slugify } = require('./nicheStore');

function savePainPoint(nicheSlug, painPoint) {
  if (!painPoint.slug) painPoint.slug = slugify(painPoint.title);
  if (!painPoint.id) painPoint.id = `pp-${painPoint.slug}`;
  if (!painPoint.niche_id) painPoint.niche_id = `niche-${nicheSlug}`;
  if (!painPoint.created_at) painPoint.created_at = new Date().toISOString();
  painPoint.updated_at = new Date().toISOString();

  const { valid, errors } = validate('pain-point', painPoint);
  if (!valid) {
    console.error('[knowledge] Invalid pain point:', errors);
    return null;
  }

  const dir = path.join(getNicheDir(nicheSlug), 'pain-points');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${painPoint.slug}.json`), JSON.stringify(painPoint, null, 2), 'utf8');
  return painPoint;
}

function loadPainPoint(nicheSlug, ppSlug) {
  const file = path.join(getNicheDir(nicheSlug), 'pain-points', `${ppSlug}.json`);
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
}

function listPainPoints(nicheSlug) {
  const dir = path.join(getNicheDir(nicheSlug), 'pain-points');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .map(f => {
      try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { return null; }
    })
    .filter(Boolean);
}

function updatePainPointStatus(nicheSlug, ppSlug, newStatus) {
  const pp = loadPainPoint(nicheSlug, ppSlug);
  if (!pp) return null;
  pp.status = newStatus;
  pp.updated_at = new Date().toISOString();
  return savePainPoint(nicheSlug, pp);
}

/**
 * Jaccard similarity on tokenized titles for dedup.
 */
function tokenize(text) {
  return new Set((text || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(w => w.length > 2));
}

function jaccardSimilarity(set1, set2) {
  const intersection = [...set1].filter(w => set2.has(w)).length;
  const union = new Set([...set1, ...set2]).size;
  return union === 0 ? 0 : intersection / union;
}

function findDuplicatePainPoint(nicheSlug, title) {
  const titleTokens = tokenize(title);
  const existing = listPainPoints(nicheSlug);

  for (const pp of existing) {
    const sim = jaccardSimilarity(titleTokens, tokenize(pp.title));
    if (sim >= 0.6) return pp;
  }
  return null;
}

module.exports = { savePainPoint, loadPainPoint, listPainPoints, updatePainPointStatus, findDuplicatePainPoint };
