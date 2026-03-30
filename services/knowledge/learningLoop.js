/**
 * Learning Loop — Records pipeline outcomes and updates niche knowledge.
 * Closes the feedback loop: outcomes → pain point status → evidence credibility → pattern confidence.
 */

const fs = require('fs');
const path = require('path');
const { listNiches, getNicheDir, slugify } = require('./nicheStore');
const { listPainPoints, updatePainPointStatus } = require('./painPointStore');
const { listEvidence, updateCredibilityScore } = require('./evidenceStore');
const { updatePatternConfidence, listProductPatterns } = require('./productPatternStore');
const { validate } = require('./schemaValidator');
const { computePatternConfidence } = require('./scoring');
const { getOutcomesForNiche } = require('./retrieval');

/**
 * Record an outcome from the pipeline and update all linked knowledge.
 */
function recordOutcome(pipelineDate, dayState) {
  if (!dayState || !dayState.slug) return null;

  // Find the niche this product belongs to
  const nicheSlug = findNicheForSlug(dayState.slug);
  if (!nicheSlug) return null;

  const outcomes = dayState.outcomes || {};
  const monitor = dayState.monitor || {};

  const outcome = {
    id: `out-${pipelineDate}-${slugify(dayState.slug)}`,
    product_pattern_id: null,
    pain_point_id: null,
    niche_id: `niche-${nicheSlug}`,
    built_product_slug: dayState.slug,
    pipeline_date: pipelineDate,
    deployed: !!outcomes.deployed,
    signups: monitor.signups || outcomes.signupCount || 0,
    qualified_leads: monitor.qualifiedLeads || 0,
    conversion_rate: monitor.pageViews > 0 ? (monitor.signups || 0) / monitor.pageViews : 0,
    retention_signal: null,
    support_burden: 0,
    demand_score: monitor.demandScore || 0,
    funnel_stage_reached: dayState.funnelStage || 'research',
    cull_reason: dayState.cullReason || null,
    lessons: generateLessons(dayState),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  // Link to pain point
  const painPoints = listPainPoints(nicheSlug);
  const matchingPP = painPoints.find(pp =>
    pp.slug === slugify(dayState.slug) ||
    pp.title && dayState.topProduct && pp.title.toLowerCase().includes(dayState.topProduct.toLowerCase().split('—')[0].trim().toLowerCase())
  );

  if (matchingPP) {
    outcome.pain_point_id = matchingPP.id;

    // Update pain point status based on outcome
    let newStatus = matchingPP.status;
    if (dayState.funnelStage === 'graveyard') {
      newStatus = 'invalidated';
    } else if (outcomes.deployed) {
      newStatus = 'shipped';
    } else if (outcomes.buildSucceeded) {
      newStatus = 'built';
    } else if (monitor.demandScore >= 40) {
      newStatus = 'validated';
    }

    if (newStatus !== matchingPP.status) {
      updatePainPointStatus(nicheSlug, matchingPP.slug, newStatus);
      console.log(`[knowledge] Pain point "${matchingPP.title}" status: ${matchingPP.status} → ${newStatus}`);
    }

    // Update evidence credibility
    const allEvidence = listEvidence(nicheSlug);
    const linkedEvidence = allEvidence.filter(ev =>
      ev.linked_pain_point_ids && ev.linked_pain_point_ids.includes(matchingPP.id)
    );

    for (const ev of linkedEvidence) {
      if (outcomes.deployed && monitor.signups > 10) {
        updateCredibilityScore(nicheSlug, ev.id, 0.15);
      } else if (dayState.funnelStage === 'graveyard') {
        updateCredibilityScore(nicheSlug, ev.id, -0.1);
      }
    }
  }

  // Link to product pattern and update confidence
  const patterns = listProductPatterns(nicheSlug);
  const matchingPattern = patterns.find(p =>
    p.slug === slugify(dayState.slug) ||
    p.name && dayState.topProduct && p.name.toLowerCase().includes(dayState.topProduct.toLowerCase().split('—')[0].trim().toLowerCase())
  );

  if (matchingPattern) {
    outcome.product_pattern_id = matchingPattern.id;
    const allOutcomes = getOutcomesForNiche(nicheSlug);
    const patternOutcomes = allOutcomes.filter(o => o.product_pattern_id === matchingPattern.id);
    patternOutcomes.push(outcome);
    const newConfidence = computePatternConfidence(patternOutcomes);
    const delta = newConfidence - (matchingPattern.confidence || 0.5);
    if (Math.abs(delta) > 0.01) {
      updatePatternConfidence(nicheSlug, matchingPattern.slug, delta);
      console.log(`[knowledge] Pattern "${matchingPattern.name}" confidence: ${(matchingPattern.confidence || 0.5).toFixed(2)} → ${newConfidence.toFixed(2)}`);
    }
  }

  // Save outcome
  const { valid, errors } = validate('outcome', outcome);
  if (valid) {
    const outDir = path.join(getNicheDir(nicheSlug), 'outcomes');
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, `${outcome.id}.json`), JSON.stringify(outcome, null, 2), 'utf8');
    console.log(`[knowledge] Outcome recorded: ${outcome.built_product_slug} → ${outcome.funnel_stage_reached}`);
  } else {
    console.warn('[knowledge] Invalid outcome:', errors);
  }

  return outcome;
}

/**
 * Find which niche a product slug belongs to.
 */
function findNicheForSlug(slug) {
  const niches = listNiches();
  const slugLower = slugify(slug);

  for (const { slug: nicheSlug } of niches) {
    const painPoints = listPainPoints(nicheSlug);
    for (const pp of painPoints) {
      if (pp.slug === slugLower || (pp.title && slugLower.includes(slugify(pp.title.split('—')[0].trim())))) {
        return nicheSlug;
      }
    }
  }
  return null;
}

/**
 * Generate structured lessons from pipeline outcome data.
 */
function generateLessons(dayState) {
  const lessons = [];
  const outcomes = dayState.outcomes || {};
  const monitor = dayState.monitor || {};

  if (outcomes.deployed && monitor.signups > 10) {
    lessons.push(`Score ${dayState.topScore}/10 correctly predicted demand (${monitor.signups} signups)`);
  } else if (outcomes.deployed && monitor.signups <= 5) {
    lessons.push(`Score ${dayState.topScore}/10 overestimated demand (only ${monitor.signups} signups)`);
  }

  if (dayState.funnelStage === 'graveyard') {
    lessons.push(`Product culled: ${dayState.cullReason || 'unknown reason'}`);
  }

  if (monitor.demandScore > 0) {
    lessons.push(`Demand score: ${monitor.demandScore}/100 (threshold: ${monitor.scoreThreshold || 60})`);
  }

  if (monitor.pageViews > 0 && monitor.signups > 0) {
    const rate = ((monitor.signups / monitor.pageViews) * 100).toFixed(1);
    lessons.push(`Conversion rate: ${rate}% (${monitor.signups}/${monitor.pageViews})`);
  }

  if (outcomes.failureReason) {
    lessons.push(`Failure: ${outcomes.failureReason}`);
  }

  return lessons;
}

/**
 * Get a learning summary for a niche (aggregated across all outcomes).
 */
function getLearningsSummary(nicheSlug) {
  const outcomes = getOutcomesForNiche(nicheSlug);
  if (outcomes.length === 0) return null;

  const deployed = outcomes.filter(o => o.deployed);
  const culled = outcomes.filter(o => o.funnel_stage_reached === 'graveyard');
  const avgConversion = deployed.length > 0
    ? deployed.reduce((s, o) => s + (o.conversion_rate || 0), 0) / deployed.length
    : 0;
  const avgSignups = deployed.length > 0
    ? deployed.reduce((s, o) => s + (o.signups || 0), 0) / deployed.length
    : 0;

  const allLessons = outcomes.flatMap(o => o.lessons || []);
  const commonFailures = culled.map(o => o.cull_reason).filter(Boolean);

  return {
    totalProducts: outcomes.length,
    deployed: deployed.length,
    culled: culled.length,
    avgConversionRate: avgConversion,
    avgSignups: Math.round(avgSignups),
    commonFailures: [...new Set(commonFailures)],
    topLessons: allLessons.slice(0, 10)
  };
}

module.exports = { recordOutcome, findNicheForSlug, generateLessons, getLearningsSummary };
