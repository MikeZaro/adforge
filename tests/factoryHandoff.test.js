const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  buildFactoryHandoff,
  factoryHandoffArtifactPath,
  writeFactoryHandoffArtifact
} = require('../shared/factoryHandoff');

function runFactoryHandoffArtifactTest() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adforge-factory-handoff-'));
  const productDir = path.join(tempDir, 'products', '2026-03-30-queuepilot');
  fs.mkdirSync(productDir, { recursive: true });

  const researchPath = path.join(tempDir, 'research', '2026-03-30-pain-points.md');
  const productBriefPath = path.join(productDir, 'PRODUCT-BRIEF.md');
  const specPath = path.join(tempDir, 'mvp', '2026-03-30-spec.md');
  const buildContractPath = path.join(tempDir, 'mvp', '2026-03-30-build-contract.json');

  fs.mkdirSync(path.dirname(researchPath), { recursive: true });
  fs.mkdirSync(path.dirname(specPath), { recursive: true });
  fs.writeFileSync(researchPath, '# Research', 'utf8');
  fs.writeFileSync(productBriefPath, '# Product Brief', 'utf8');
  fs.writeFileSync(specPath, '# Spec', 'utf8');
  fs.writeFileSync(buildContractPath, '{}', 'utf8');

  const researchBrief = {
    executiveSummary: 'QueuePilot helps ops teams process intake faster. It reduces manual triage time.',
    painPoints: [
      {
        productName: 'QueuePilot',
        slug: 'queuepilot',
        score: 8.4,
        problem: 'Teams manually triage incoming requests and lose time.',
        recommendedNextStep: 'Build a focused workflow app for pilot teams.',
        market: {
          sizeEstimate: '$50M-$100M niche',
          currentSolutions: 'Manual spreadsheets and enterprise helpdesk tools',
          priceRange: '$99-$299/mo'
        },
        scores: {
          pain: 9,
          market: 7,
          aiFit: 8,
          buildSpeed: 8,
          revenue: 8
        },
        evidence: [
          { source: 'Forum', url: 'https://example.com', quote: 'We spend hours triaging requests.' }
        ]
      }
    ],
    industryDiversity: [
      { painPoint: 'QueuePilot', industry: 'Operations', persona: 'Ops Manager' }
    ]
  };

  const packet = buildFactoryHandoff({
    date: '2026-03-30',
    slug: 'queuepilot',
    researchBrief,
    productBriefPath,
    specPath,
    buildContractPath,
    researchPath,
    approved: true,
    baseDir: tempDir
  });

  assert.strictEqual(packet.opportunity.slug, 'queuepilot');
  assert.strictEqual(packet.opportunity.archetype, 'internal_workflow_app');
  assert.strictEqual(packet.opportunity.stage, 'approved_for_execution');
  assert.strictEqual(packet.opportunity.targetPersona.label, 'Ops Manager (Operations)');
  assert.ok(Array.isArray(packet.evidence) && packet.evidence.length === 1);
  assert.strictEqual(packet.artifacts.productBrief.path, 'products/2026-03-30-queuepilot/PRODUCT-BRIEF.md');
  assert.strictEqual(packet.artifacts.buildContract.path, 'mvp/2026-03-30-build-contract.json');

  const written = writeFactoryHandoffArtifact(productDir, {
    date: '2026-03-30',
    slug: 'queuepilot',
    researchBrief,
    productBriefPath,
    specPath,
    buildContractPath,
    researchPath,
    approved: true,
    baseDir: tempDir
  });

  const artifactPath = factoryHandoffArtifactPath(productDir);
  assert.strictEqual(written.outputPath, artifactPath);
  assert.ok(fs.existsSync(artifactPath));

  const artifact = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
  assert.strictEqual(artifact.packetType, 'execution_factory_handoff');
  assert.strictEqual(artifact.artifacts.research.path, 'research/2026-03-30-pain-points.md');

  fs.rmSync(tempDir, { recursive: true, force: true });
}

module.exports = {
  runFactoryHandoffArtifactTest
};
