/**
 * Evidence Store — CRUD for evidence objects with credibility tracking.
 */

const fs = require('fs');
const path = require('path');
const { validate } = require('./schemaValidator');
const { getNicheDir } = require('./nicheStore');

function saveEvidence(nicheSlug, evidence) {
  if (!evidence.id) evidence.id = `ev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  if (!evidence.created_at) evidence.created_at = new Date().toISOString();

  const { valid, errors } = validate('evidence', evidence);
  if (!valid) {
    console.error('[knowledge] Invalid evidence:', errors);
    return null;
  }

  const dir = path.join(getNicheDir(nicheSlug), 'evidence');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${evidence.id}.json`), JSON.stringify(evidence, null, 2), 'utf8');
  return evidence;
}

function loadEvidence(nicheSlug, evId) {
  const file = path.join(getNicheDir(nicheSlug), 'evidence', `${evId}.json`);
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
}

function listEvidence(nicheSlug) {
  const dir = path.join(getNicheDir(nicheSlug), 'evidence');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .map(f => {
      try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { return null; }
    })
    .filter(Boolean);
}

function getEvidenceForPainPoint(nicheSlug, painPointId) {
  return listEvidence(nicheSlug).filter(ev =>
    ev.linked_pain_point_ids && ev.linked_pain_point_ids.includes(painPointId)
  );
}

function updateCredibilityScore(nicheSlug, evId, delta) {
  const ev = loadEvidence(nicheSlug, evId);
  if (!ev) return null;
  ev.credibility_score = Math.max(0, Math.min(1, (ev.credibility_score || 0.5) + delta));
  const dir = path.join(getNicheDir(nicheSlug), 'evidence');
  fs.writeFileSync(path.join(dir, `${ev.id}.json`), JSON.stringify(ev, null, 2), 'utf8');
  return ev;
}

module.exports = { saveEvidence, loadEvidence, listEvidence, getEvidenceForPainPoint, updateCredibilityScore };
