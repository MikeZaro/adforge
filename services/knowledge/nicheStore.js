/**
 * Niche Store — CRUD for niche objects.
 */

const fs = require('fs');
const path = require('path');
const { validate } = require('./schemaValidator');

const NICHES_DIR = path.join(__dirname, '..', '..', 'knowledge', 'niches');

function ensureDir(dir) { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); }

function slugify(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').substring(0, 50);
}

function saveNiche(niche) {
  if (!niche.slug) niche.slug = slugify(niche.name);
  if (!niche.id) niche.id = `niche-${niche.slug}`;
  if (!niche.created_at) niche.created_at = new Date().toISOString();
  niche.updated_at = new Date().toISOString();

  const { valid, errors } = validate('niche', niche);
  if (!valid) {
    console.error('[knowledge] Invalid niche:', errors);
    return null;
  }

  const nicheDir = path.join(NICHES_DIR, niche.slug);
  ensureDir(nicheDir);
  ensureDir(path.join(nicheDir, 'pain-points'));
  ensureDir(path.join(nicheDir, 'workflows'));
  ensureDir(path.join(nicheDir, 'product-patterns'));
  ensureDir(path.join(nicheDir, 'evidence'));
  ensureDir(path.join(nicheDir, 'outcomes'));

  fs.writeFileSync(path.join(nicheDir, 'niche.json'), JSON.stringify(niche, null, 2), 'utf8');
  return niche;
}

function loadNiche(nicheSlug) {
  const file = path.join(NICHES_DIR, nicheSlug, 'niche.json');
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
}

function listNiches() {
  ensureDir(NICHES_DIR);
  return fs.readdirSync(NICHES_DIR)
    .filter(d => fs.existsSync(path.join(NICHES_DIR, d, 'niche.json')))
    .map(slug => {
      const niche = loadNiche(slug);
      return niche ? { slug, name: niche.name, id: niche.id } : null;
    })
    .filter(Boolean);
}

function findNicheByKeywords(keywords) {
  if (!keywords || keywords.length === 0) return null;
  const keywordSet = new Set(keywords.map(k => k.toLowerCase()));
  const niches = listNiches();
  let bestMatch = null;
  let bestScore = 0;

  for (const { slug } of niches) {
    const niche = loadNiche(slug);
    if (!niche) continue;

    const nicheWords = new Set();
    (niche.name || '').toLowerCase().split(/\s+/).forEach(w => nicheWords.add(w));
    (niche.description || '').toLowerCase().split(/\s+/).forEach(w => nicheWords.add(w));
    (niche.target_users || []).forEach(u => u.toLowerCase().split(/\s+/).forEach(w => nicheWords.add(w)));

    const overlap = [...keywordSet].filter(w => nicheWords.has(w)).length;
    const score = overlap / Math.max(keywordSet.size, 1);

    if (score > bestScore && score >= 0.3) {
      bestScore = score;
      bestMatch = niche;
    }
  }

  return bestMatch;
}

function getNicheDir(nicheSlug) {
  return path.join(NICHES_DIR, nicheSlug);
}

module.exports = { saveNiche, loadNiche, listNiches, findNicheByKeywords, getNicheDir, slugify, NICHES_DIR };
