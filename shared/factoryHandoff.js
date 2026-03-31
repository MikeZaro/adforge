const fs = require('fs');
const path = require('path');
const { slugify } = require('./slug');

function factoryHandoffArtifactPath(productDir) {
  return path.join(productDir, 'FACTORY-HANDOFF.json');
}

function buildArtifactRef(filePath, baseDir) {
  if (!filePath) return null;
  const relative = baseDir ? path.relative(baseDir, filePath).replace(/\\/g, '/') : filePath;
  return {
    path: relative,
    exists: fs.existsSync(filePath)
  };
}

function resolvePersona(brief, rank) {
  const primary = brief && brief.painPoints && (brief.painPoints[rank] || brief.painPoints[0]);
  const productName = primary && primary.productName;
  const diversity = Array.isArray(brief && brief.industryDiversity) ? brief.industryDiversity : [];
  const match = diversity.find((entry) =>
    productName && entry && entry.painPoint && (productName.includes(entry.painPoint) || entry.painPoint.includes(productName))
  );
  return match
    ? {
        persona: match.persona || null,
        industry: match.industry || null,
        label: `${match.persona} (${match.industry})`
      }
    : {
        persona: null,
        industry: null,
        label: 'Target professional in this vertical'
      };
}

function normalizeEvidence(evidence = []) {
  return evidence.slice(0, 5).map((item) => ({
    source: item.source || null,
    url: item.url || null,
    quote: item.quote || null
  }));
}

function buildFactoryHandoff(options = {}) {
  const {
    date,
    slug,
    rank = 0,
    researchBrief,
    archetype = 'internal_workflow_app',
    productBriefPath,
    specPath,
    buildContractPath,
    approved = false,
    sourceFactory = 'adforge-discovery'
  } = options;

  if (!researchBrief || !Array.isArray(researchBrief.painPoints) || researchBrief.painPoints.length === 0) {
    throw new Error('researchBrief with at least one pain point is required');
  }

  const primary = researchBrief.painPoints[rank] || researchBrief.painPoints[0];
  const resolvedSlug = slug || primary.slug || slugify(primary.productName || 'opportunity');
  const persona = resolvePersona(researchBrief, rank);
  const artifactsBaseDir = options.baseDir || process.cwd();

  return {
    schemaVersion: 1,
    packetType: 'execution_factory_handoff',
    generatedAt: new Date().toISOString(),
    sourceFactory,
    opportunity: {
      date: date || null,
      slug: resolvedSlug,
      productName: primary.productName || null,
      archetype,
      stage: approved ? 'approved_for_execution' : 'discovery_validated',
      score: Number(primary.score || 0),
      targetPersona: persona,
      oneLiner: researchBrief.executiveSummary
        ? String(researchBrief.executiveSummary).split('.')[0].trim()
        : null,
      problem: primary.problem || null,
      recommendedNextStep: primary.recommendedNextStep || null,
      market: {
        sizeEstimate: primary.market && primary.market.sizeEstimate || null,
        currentSolutions: primary.market && primary.market.currentSolutions || null,
        priceRange: primary.market && primary.market.priceRange || null
      },
      pricingHypothesis: primary.market && primary.market.priceRange || null,
      scores: primary.scores || {}
    },
    evidence: normalizeEvidence(primary.evidence),
    executionFactoryInput: {
      primaryArchetype: archetype,
      buildNowRecommendation: Boolean(approved),
      constraints: [
        'Treat this as a single-product execution packet',
        'Preserve the archetype unless new evidence invalidates it',
        'Prefer dependable delivery over breadth'
      ],
      successDefinition: [
        'Ship a customer-usable product for the stated pain point',
        'Expose a clear pricing and onboarding path',
        'Verify the core workflow end to end before scale work'
      ]
    },
    artifacts: {
      research: buildArtifactRef(options.researchPath || null, artifactsBaseDir),
      productBrief: buildArtifactRef(productBriefPath || null, artifactsBaseDir),
      spec: buildArtifactRef(specPath || null, artifactsBaseDir),
      buildContract: buildArtifactRef(buildContractPath || null, artifactsBaseDir)
    }
  };
}

function writeFactoryHandoffArtifact(productDir, options = {}) {
  if (!productDir) throw new Error('productDir is required');
  fs.mkdirSync(productDir, { recursive: true });
  const outputPath = options.outputPath || factoryHandoffArtifactPath(productDir);
  const handoff = buildFactoryHandoff({
    ...options,
    baseDir: options.baseDir || path.resolve(productDir, '..', '..')
  });
  fs.writeFileSync(outputPath, JSON.stringify(handoff, null, 2));
  return { outputPath, handoff };
}

module.exports = {
  factoryHandoffArtifactPath,
  buildFactoryHandoff,
  writeFactoryHandoffArtifact
};
