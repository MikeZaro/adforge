/**
 * Product Pattern Store — CRUD with confidence tracking.
 */

const fs = require('fs');
const path = require('path');
const { validate } = require('./schemaValidator');
const { getNicheDir, slugify } = require('./nicheStore');

function saveProductPattern(nicheSlug, pattern) {
  if (!pattern.slug) pattern.slug = slugify(pattern.name);
  if (!pattern.id) pattern.id = `prd-${pattern.slug}`;
  if (!pattern.niche_id) pattern.niche_id = `niche-${nicheSlug}`;
  if (pattern.confidence === undefined) pattern.confidence = 0.5;
  if (!pattern.created_at) pattern.created_at = new Date().toISOString();
  pattern.updated_at = new Date().toISOString();

  const { valid, errors } = validate('product-pattern', pattern);
  if (!valid) {
    console.error('[knowledge] Invalid product pattern:', errors);
    return null;
  }

  const dir = path.join(getNicheDir(nicheSlug), 'product-patterns');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${pattern.slug}.json`), JSON.stringify(pattern, null, 2), 'utf8');
  return pattern;
}

function loadProductPattern(nicheSlug, patternSlug) {
  const file = path.join(getNicheDir(nicheSlug), 'product-patterns', `${patternSlug}.json`);
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
}

function listProductPatterns(nicheSlug) {
  const dir = path.join(getNicheDir(nicheSlug), 'product-patterns');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .map(f => {
      try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { return null; }
    })
    .filter(Boolean);
}

function updatePatternConfidence(nicheSlug, patternSlug, delta) {
  const pattern = loadProductPattern(nicheSlug, patternSlug);
  if (!pattern) return null;
  pattern.confidence = Math.max(0, Math.min(1, (pattern.confidence || 0.5) + delta));
  pattern.updated_at = new Date().toISOString();
  return saveProductPattern(nicheSlug, pattern);
}

module.exports = { saveProductPattern, loadProductPattern, listProductPatterns, updatePatternConfidence };
