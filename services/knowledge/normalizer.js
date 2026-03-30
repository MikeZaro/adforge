/**
 * Normalizer — Converts raw research markdown into structured knowledge objects.
 * Bridges parseResearchBrief() output to the niche intelligence stores.
 */

const fs = require('fs');
const path = require('path');
const { parseResearchBrief } = require('../../shared/parseUtils');
const { saveNiche, findNicheByKeywords, slugify } = require('./nicheStore');
const { savePainPoint, findDuplicatePainPoint } = require('./painPointStore');
const { saveEvidence } = require('./evidenceStore');
const { saveWorkflow } = require('./workflowStore');
const { saveProductPattern } = require('./productPatternStore');
const { computeEvidenceCredibility } = require('./scoring');

const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'were', 'been', 'have', 'has', 'had', 'not', 'but', 'they', 'their', 'what', 'which', 'when', 'where', 'how', 'who', 'all', 'each', 'every', 'both', 'few', 'more', 'most', 'other', 'some', 'such', 'than', 'too', 'very', 'just', 'about', 'into', 'over', 'after']);

/**
 * Extract significant keywords from text for niche matching.
 */
function extractKeywords(text) {
  if (!text) return [];
  return text.toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 3 && !STOPWORDS.has(w));
}

/**
 * Classify source URL into a source_type enum.
 */
function classifySourceType(url) {
  if (!url) return 'unknown';
  const u = url.toLowerCase();
  if (u.includes('reddit.com')) return 'reddit';
  if (u.includes('twitter.com') || u.includes('x.com')) return 'twitter';
  if (u.includes('producthunt.com')) return 'producthunt';
  if (u.includes('indiehackers.com')) return 'indiehackers';
  if (u.includes('linkedin.com')) return 'linkedin';
  if (u.includes('news.ycombinator.com') || u.includes('hn.algolia')) return 'hackernews';
  return 'web';
}

/**
 * Infer a niche from research brief content.
 */
function inferNiche(brief) {
  // Collect keywords from executive summary + pain point names
  const allText = [
    brief.executiveSummary || '',
    ...(brief.painPoints || []).map(pp => pp.productName || ''),
    ...(brief.industryDiversity || []).map(d => `${d.industry || ''} ${d.persona || ''}`)
  ].join(' ');

  const keywords = extractKeywords(allText);

  // Try to match existing niche
  const existing = findNicheByKeywords(keywords);
  if (existing) return existing;

  // Create new niche from brief content
  const industries = (brief.industryDiversity || []).map(d => d.industry).filter(Boolean);
  const personas = (brief.industryDiversity || []).map(d => d.persona).filter(Boolean);
  const tools = [];

  for (const pp of (brief.painPoints || [])) {
    if (pp.market && pp.market.currentSolutions) {
      const solutions = pp.market.currentSolutions.split(/[,;]/).map(s => s.trim()).filter(Boolean);
      tools.push(...solutions);
    }
  }

  // Derive niche name from top pain point and industry
  const topPP = brief.painPoints && brief.painPoints[0];
  const topIndustry = industries[0] || '';
  let nicheName = topIndustry;
  if (topPP && topPP.productName) {
    // Extract the domain from the product name (e.g., "CRM Data Entry" → "CRM Automation")
    const nameWords = topPP.productName.split(/[\s—-]+/).filter(w => w.length > 2);
    const domainWords = nameWords.filter(w => !['AI', 'Powered', 'Automated', 'Smart', 'Auto'].includes(w)).slice(0, 3);
    nicheName = domainWords.join(' ') + (topIndustry ? ` (${topIndustry})` : '');
  }
  if (!nicheName) nicheName = 'General SaaS';

  const niche = saveNiche({
    name: nicheName,
    description: brief.executiveSummary ? brief.executiveSummary.substring(0, 300) : '',
    target_users: [...new Set(personas)].slice(0, 10),
    common_tools: [...new Set(tools)].slice(0, 10),
    compliance_flags: [],
    monetization_patterns: ['subscription']
  });

  return niche;
}

/**
 * Parse numbered steps from an "how it works" text block.
 */
function parseSteps(text) {
  if (!text) return [];
  const lines = text.split('\n');
  return lines
    .map(l => l.replace(/^\d+[.)]\s*/, '').trim())
    .filter(l => l.length > 10 && l.length < 200);
}

/**
 * Normalize a research file into structured knowledge objects.
 * @param {string} researchFilePath - Path to the research markdown file
 * @returns {{ nicheSlug, painPointCount, evidenceCount, workflowCount, patternCount }}
 */
function normalizeResearch(researchFilePath) {
  if (!fs.existsSync(researchFilePath)) {
    console.warn(`[knowledge] Research file not found: ${researchFilePath}`);
    return { nicheSlug: null, painPointCount: 0, evidenceCount: 0, workflowCount: 0, patternCount: 0 };
  }

  const brief = parseResearchBrief(researchFilePath);
  if (!brief || !brief.painPoints || brief.painPoints.length === 0) {
    console.warn('[knowledge] No pain points parsed from research');
    return { nicheSlug: null, painPointCount: 0, evidenceCount: 0, workflowCount: 0, patternCount: 0 };
  }

  // Detect or create niche
  const niche = inferNiche(brief);
  if (!niche) {
    console.error('[knowledge] Failed to create niche');
    return { nicheSlug: null, painPointCount: 0, evidenceCount: 0, workflowCount: 0, patternCount: 0 };
  }

  const nicheSlug = niche.slug;
  let painPointCount = 0, evidenceCount = 0, workflowCount = 0, patternCount = 0;

  for (const pp of brief.painPoints) {
    // Dedup check
    const duplicate = findDuplicatePainPoint(nicheSlug, pp.productName || pp.name || '');
    if (duplicate) {
      console.log(`[knowledge] Skipping duplicate pain point: "${pp.productName}" ≈ "${duplicate.title}"`);
      continue;
    }

    const ppSlug = slugify(pp.productName || pp.name || `pp-${Date.now()}`);

    // Infer frequency from problem description
    let frequency = 'weekly';
    const probText = (pp.problem || '').toLowerCase();
    if (probText.includes('every day') || probText.includes('daily')) frequency = 'daily';
    else if (probText.includes('monthly') || probText.includes('every month')) frequency = 'monthly';
    else if (probText.includes('quarterly')) frequency = 'quarterly';

    // Save pain point
    const painPoint = savePainPoint(nicheSlug, {
      title: pp.productName || pp.name || ppSlug,
      slug: ppSlug,
      summary: (pp.problem || '').substring(0, 500),
      triggering_event: '',
      current_workflow: (pp.problem || '').substring(0, 300),
      failure_points: [],
      severity: pp.scores && pp.scores.pain ? pp.scores.pain : 5,
      frequency,
      willingness_to_pay: pp.market && pp.market.priceRange ? pp.market.priceRange : '',
      automation_fit: pp.scores && pp.scores.aiFit ? pp.scores.aiFit : 5,
      evidence_refs: [],
      status: 'raw',
      source_research_file: researchFilePath,
      source_rank: pp.rank || 0,
      scores: pp.scores || {}
    });

    if (!painPoint) continue;
    painPointCount++;

    // Save evidence entries
    const evidenceIds = [];
    for (const ev of (pp.evidence || [])) {
      const evidence = saveEvidence(nicheSlug, {
        source_type: classifySourceType(ev.url),
        source_url: ev.url || '',
        source_name: ev.source || '',
        quote_or_summary: ev.quote || '',
        date_found: new Date().toISOString(),
        credibility_score: computeEvidenceCredibility({
          source_type: classifySourceType(ev.url),
          source_url: ev.url,
          quote_or_summary: ev.quote,
          date_found: new Date().toISOString()
        }),
        linked_pain_point_ids: [painPoint.id],
        outcome_validated: null
      });
      if (evidence) {
        evidenceIds.push(evidence.id);
        evidenceCount++;
      }
    }

    // Update pain point with evidence refs
    if (evidenceIds.length > 0) {
      painPoint.evidence_refs = evidenceIds;
      savePainPoint(nicheSlug, painPoint);
    }

    // Infer workflow pattern
    if (pp.aiSolution && pp.aiSolution.howItWorks) {
      const steps = parseSteps(pp.aiSolution.howItWorks);
      if (steps.length > 0) {
        const wf = saveWorkflow(nicheSlug, {
          name: `${pp.productName || ppSlug} Current Workflow`,
          steps,
          inputs: [],
          outputs: [],
          systems_involved: pp.aiSolution.techNeeded ? pp.aiSolution.techNeeded.split(/[,;]/).map(s => s.trim()).filter(Boolean) : [],
          human_decisions_required: [],
          automation_candidates: steps.slice(0, 3)
        });
        if (wf) workflowCount++;
      }
    }

    // Create product pattern stub
    const features = pp.aiSolution && pp.aiSolution.howItWorks ? parseSteps(pp.aiSolution.howItWorks).slice(0, 5) : [];
    const integrations = pp.aiSolution && pp.aiSolution.techNeeded ? pp.aiSolution.techNeeded.split(/[,;]/).map(s => s.trim()).filter(Boolean) : [];

    let billingModel = 'subscription';
    const priceText = (pp.market && pp.market.priceRange || '').toLowerCase();
    if (priceText.includes('free')) billingModel = 'freemium';
    if (priceText.includes('one-time') || priceText.includes('one time')) billingModel = 'one_time';
    if (priceText.includes('usage') || priceText.includes('per ')) billingModel = 'usage_based';

    const pattern = saveProductPattern(nicheSlug, {
      name: pp.productName || ppSlug,
      solves_pain_point_ids: [painPoint.id],
      required_features: features,
      likely_data_model: '',
      likely_integrations: integrations,
      auth_needs: 'email_only',
      billing_model: billingModel,
      risk_flags: [],
      acceptance_checks: [],
      confidence: 0.5
    });
    if (pattern) patternCount++;
  }

  console.log(`[knowledge] Normalized: niche="${nicheSlug}", ${painPointCount} pain points, ${evidenceCount} evidence, ${workflowCount} workflows, ${patternCount} patterns`);
  return { nicheSlug, painPointCount, evidenceCount, workflowCount, patternCount };
}

module.exports = { normalizeResearch, inferNiche, classifySourceType, extractKeywords };
