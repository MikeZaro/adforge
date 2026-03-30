/**
 * Retrieval — Query functions for the niche intelligence layer.
 */

const { loadNiche, listNiches, findNicheByKeywords } = require('./nicheStore');
const { listPainPoints } = require('./painPointStore');
const { listEvidence, getEvidenceForPainPoint } = require('./evidenceStore');
const { listWorkflows } = require('./workflowStore');
const { listProductPatterns } = require('./productPatternStore');
const { rankPainPoints } = require('./scoring');

/**
 * Get all pain points for a niche, sorted by composite score.
 */
function getPainPointsByNiche(nicheSlug) {
  const painPoints = listPainPoints(nicheSlug);
  return painPoints.sort((a, b) => ((b.scores && b.scores.composite) || 0) - ((a.scores && a.scores.composite) || 0));
}

/**
 * Get top pain points with filtering and evidence-weighted ranking.
 */
function getTopPainPoints(nicheSlug, filters = {}) {
  let painPoints = listPainPoints(nicheSlug);

  if (filters.minScore) {
    painPoints = painPoints.filter(pp => pp.scores && pp.scores.composite >= filters.minScore);
  }
  if (filters.status) {
    painPoints = painPoints.filter(pp => pp.status === filters.status);
  }
  if (filters.excludeSlugs && filters.excludeSlugs.length > 0) {
    const exclude = new Set(filters.excludeSlugs);
    painPoints = painPoints.filter(pp => !exclude.has(pp.slug));
  }

  // Build evidence map for ranking
  const allEvidence = listEvidence(nicheSlug);
  const evidenceByPP = {};
  for (const ev of allEvidence) {
    for (const ppId of (ev.linked_pain_point_ids || [])) {
      if (!evidenceByPP[ppId]) evidenceByPP[ppId] = [];
      evidenceByPP[ppId].push(ev);
    }
  }

  const ranked = rankPainPoints(painPoints, evidenceByPP);
  return ranked.slice(0, filters.maxResults || 20);
}

/**
 * Get reusable product patterns with confidence > threshold.
 */
function getReusableProductPatterns(nicheSlug, minConfidence = 0.5) {
  return listProductPatterns(nicheSlug)
    .filter(p => (p.confidence || 0) >= minConfidence)
    .sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
}

/**
 * Get niche constraints (compliance, tools, monetization).
 */
function getConstraintsForNiche(nicheSlug) {
  const niche = loadNiche(nicheSlug);
  if (!niche) return null;
  return {
    compliance_flags: niche.compliance_flags || [],
    common_tools: niche.common_tools || [],
    monetization_patterns: niche.monetization_patterns || [],
    target_users: niche.target_users || []
  };
}

/**
 * Auto-classify niche from research brief keywords.
 */
function getNicheFromResearch(researchBrief) {
  if (!researchBrief) return null;

  const keywords = [];
  if (researchBrief.executiveSummary) {
    keywords.push(...researchBrief.executiveSummary.toLowerCase().split(/\s+/).filter(w => w.length > 4));
  }
  for (const pp of (researchBrief.painPoints || [])) {
    if (pp.productName) keywords.push(...pp.productName.toLowerCase().split(/\s+/));
  }

  return findNicheByKeywords(keywords);
}

/**
 * Get all existing pain point slugs for dedup during research.
 */
function getExistingPainPointSlugs(nicheSlug) {
  return new Set(listPainPoints(nicheSlug).map(pp => pp.slug));
}

/**
 * List outcomes for a niche.
 */
function getOutcomesForNiche(nicheSlug) {
  const fs = require('fs');
  const path = require('path');
  const { getNicheDir } = require('./nicheStore');
  const dir = path.join(getNicheDir(nicheSlug), 'outcomes');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .map(f => {
      try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
}

module.exports = {
  getPainPointsByNiche,
  getTopPainPoints,
  getReusableProductPatterns,
  getConstraintsForNiche,
  getNicheFromResearch,
  getExistingPainPointSlugs,
  getOutcomesForNiche
};
