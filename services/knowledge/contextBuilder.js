/**
 * Context Builder — Assembles generation-ready briefs from structured knowledge.
 */

const { loadNiche } = require('./nicheStore');
const { loadPainPoint, listPainPoints } = require('./painPointStore');
const { getEvidenceForPainPoint } = require('./evidenceStore');
const { listWorkflows } = require('./workflowStore');
const { listProductPatterns } = require('./productPatternStore');
const { getOutcomesForNiche } = require('./retrieval');

/**
 * Build a compact structured brief for the product generation pipeline.
 * This supplements (not replaces) the existing markdown injection.
 */
function buildGenerationContext(nicheSlug, painPointId) {
  if (!nicheSlug) return null;

  const niche = loadNiche(nicheSlug);
  if (!niche) return null;

  const context = {
    niche: {
      name: niche.name,
      target_users: (niche.target_users || []).slice(0, 5),
      compliance_flags: niche.compliance_flags || [],
      common_tools: (niche.common_tools || []).slice(0, 5)
    }
  };

  // Pain point
  if (painPointId) {
    const ppSlug = painPointId.replace(/^pp-/, '');
    const pp = loadPainPoint(nicheSlug, ppSlug);
    if (pp) {
      const evidence = getEvidenceForPainPoint(nicheSlug, pp.id);
      context.painPoint = {
        title: pp.title,
        severity: pp.severity,
        frequency: pp.frequency,
        automation_fit: pp.automation_fit,
        willingness_to_pay: pp.willingness_to_pay || '',
        evidence_summary: evidence.slice(0, 3).map(ev =>
          `[${ev.source_type}] ${(ev.quote_or_summary || '').substring(0, 100)}`
        ).join('\n'),
        evidence_count: evidence.length,
        avg_credibility: evidence.length > 0
          ? (evidence.reduce((s, e) => s + (e.credibility_score || 0.5), 0) / evidence.length).toFixed(2)
          : '0.50'
      };
    }
  }

  // Best matching workflow
  const workflows = listWorkflows(nicheSlug);
  if (workflows.length > 0) {
    const wf = workflows[0]; // most relevant (could do better matching by pain point)
    context.workflow = {
      name: wf.name,
      steps: (wf.steps || []).slice(0, 8),
      systems_involved: wf.systems_involved || [],
      automation_candidates: (wf.automation_candidates || []).slice(0, 5)
    };
  }

  // Best matching product pattern
  const patterns = listProductPatterns(nicheSlug)
    .sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
  if (patterns.length > 0) {
    const pat = patterns[0];
    context.productPattern = {
      name: pat.name,
      required_features: (pat.required_features || []).slice(0, 8),
      likely_integrations: (pat.likely_integrations || []).slice(0, 5),
      billing_model: pat.billing_model,
      auth_needs: pat.auth_needs,
      confidence: pat.confidence,
      acceptance_checks: (pat.acceptance_checks || []).slice(0, 5)
    };
  }

  // Past outcomes (lessons learned)
  const outcomes = getOutcomesForNiche(nicheSlug);
  context.pastFailures = outcomes
    .filter(o => o.funnel_stage_reached === 'graveyard' || (o.deployed && o.signups < 5))
    .slice(0, 3)
    .map(o => `${o.built_product_slug}: ${o.cull_reason || 'low traction'} (${o.signups || 0} signups)`);

  context.knownEdgeCases = outcomes
    .flatMap(o => o.lessons || [])
    .slice(0, 5);

  return context;
}

/**
 * Build research context — known pain points + constraints for the research agent.
 */
function buildResearchContext(nicheSlug) {
  if (!nicheSlug) return { knownPainPoints: [], nicheConstraints: null, pastOutcomes: [] };

  const painPoints = listPainPoints(nicheSlug);
  const niche = loadNiche(nicheSlug);
  const outcomes = getOutcomesForNiche(nicheSlug);

  return {
    knownPainPoints: painPoints.map(pp => ({
      title: pp.title,
      status: pp.status,
      score: pp.scores && pp.scores.composite ? pp.scores.composite : 0
    })),
    nicheConstraints: niche ? {
      compliance_flags: niche.compliance_flags || [],
      common_tools: niche.common_tools || []
    } : null,
    pastOutcomes: outcomes.slice(0, 5).map(o => ({
      product: o.built_product_slug,
      deployed: o.deployed,
      signups: o.signups,
      lessons: (o.lessons || []).slice(0, 2)
    }))
  };
}

module.exports = { buildGenerationContext, buildResearchContext };
