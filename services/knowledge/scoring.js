/**
 * Scoring — Evidence credibility, pain point ranking, pattern confidence.
 */

const SOURCE_WEIGHTS = {
  reddit: 0.6,
  twitter: 0.4,
  producthunt: 0.7,
  indiehackers: 0.7,
  linkedin: 0.5,
  hackernews: 0.6,
  web: 0.5,
  unknown: 0.3
};

/**
 * Compute credibility score for an evidence object (0-1).
 */
function computeEvidenceCredibility(evidence) {
  let score = SOURCE_WEIGHTS[evidence.source_type] || 0.3;

  // Has URL = more verifiable
  if (evidence.source_url && evidence.source_url.startsWith('http')) score += 0.15;

  // Direct quote vs summary
  if (evidence.quote_or_summary && evidence.quote_or_summary.includes('"')) score += 0.1;

  // Recency (< 6 months old gets a boost)
  if (evidence.date_found) {
    const monthsOld = (Date.now() - new Date(evidence.date_found).getTime()) / (1000 * 60 * 60 * 24 * 30);
    if (monthsOld < 6) score += 0.1;
  }

  return Math.min(1, Math.max(0, score));
}

/**
 * Rank pain points by composite quality score.
 * Factors: research score × evidence quality × status weight.
 */
function rankPainPoints(painPoints, evidenceByPP) {
  const STATUS_WEIGHT = { validated: 1.5, shipped: 1.4, built: 1.2, raw: 1.0, invalidated: 0.1, abandoned: 0.05 };

  return painPoints
    .map(pp => {
      const composite = pp.scores && pp.scores.composite ? pp.scores.composite : 5;

      // Average evidence credibility
      const evidence = evidenceByPP && evidenceByPP[pp.id] ? evidenceByPP[pp.id] : [];
      const avgCredibility = evidence.length > 0
        ? evidence.reduce((sum, ev) => sum + (ev.credibility_score || 0.5), 0) / evidence.length
        : 0.5;

      const statusWeight = STATUS_WEIGHT[pp.status] || 1.0;
      const rankScore = composite * avgCredibility * statusWeight;

      return { ...pp, _rankScore: rankScore, _avgCredibility: avgCredibility, _evidenceCount: evidence.length };
    })
    .sort((a, b) => b._rankScore - a._rankScore);
}

/**
 * Compute product pattern confidence from outcome data.
 */
function computePatternConfidence(outcomes) {
  if (!outcomes || outcomes.length === 0) return 0.5;

  const deployed = outcomes.filter(o => o.deployed);
  if (deployed.length === 0) return 0.4;

  const successful = deployed.filter(o => o.signups > 10 && o.conversion_rate > 0.05);
  if (successful.length > 0) return Math.min(0.95, 0.6 + (successful.length * 0.15));

  const hasSignups = deployed.filter(o => o.signups > 0);
  if (hasSignups.length > 0) return 0.6;

  return 0.3; // deployed but no traction
}

module.exports = { computeEvidenceCredibility, rankPainPoints, computePatternConfidence, SOURCE_WEIGHTS };
