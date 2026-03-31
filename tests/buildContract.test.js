const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  buildContractArtifactPathForSpec,
  inferArchetypeFromSpecContent,
  parseBuildContract,
  validateBuildContract,
  writeBuildContractArtifact
} = require('../shared/buildContract');

function runBuildContractTest() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adforge-build-contract-'));
  const specPath = path.join(tempDir, '2026-03-30-spec.md');
  fs.writeFileSync(specPath, `# MVP Spec: QueuePilot

## Problem
Teams need intake, triage, queue management, and review workflows.

## Core Features (MVP)

### Feature 1: Intake
- Users submit new workflow items

### Feature 2: Review Queue
- Operators review and route queued work

## API Design

### \`POST /api/intake\`
- **Purpose:** Intake a new workflow item
- **Request body:**
\`\`\`json
{
  "title": "Broken onboarding flow",
  "description": "Customer cannot complete setup",
  "priority": "high"
}
\`\`\`

### \`GET /api/items/:id\`
- **Purpose:** Fetch a workflow item

## Data Model

### Entity: Workflow Item
- id
- title
- description
- priority
- status

### Entity: Review Decision
- id
- workflow_item_id
- action
- notes

## UX States
- loading state appears while the queue item is being created
- success/result state shows the queued item

## Auth & Billing Expectations
- protected actions trigger auth prompt when unauthenticated
- payment limit shows upgrade message instead of raw error
`);

  assert.strictEqual(inferArchetypeFromSpecContent(fs.readFileSync(specPath, 'utf8')), 'internal_workflow_app');

  const contract = parseBuildContract(specPath);
  assert.strictEqual(contract.archetype, 'internal_workflow_app');
  assert.strictEqual(contract.productName, 'QueuePilot');
  assert.ok(contract.requiredPages.find((page) => page.path === '/'));
  assert.ok(contract.requiredApiRoutes.find((route) => route.path === '/api/intake'));
  assert.ok(contract.requiredApiRoutes.find((route) => route.path === '/api/items/:id'));
  assert.ok(contract.requiredEntities.find((entity) => entity.name === 'workflow_item'));
  assert.ok(contract.requiredEntities.find((entity) => entity.name === 'review_decision'));
  assert.ok(contract.requiredModules.includes('review_queue'));
  assert.ok(contract.requiredAuthBehavior.find((item) => /auth prompt/i.test(item)));
  assert.ok(contract.requiredBillingBehavior.find((item) => /upgrade/i.test(item)));

  const validation = validateBuildContract(contract);
  assert.ok(validation.valid, `Expected valid build contract: ${validation.issues.join(', ')}`);

  const artifactPath = buildContractArtifactPathForSpec(specPath);
  const written = writeBuildContractArtifact(specPath);
  assert.strictEqual(written.outputPath, artifactPath);
  assert.ok(fs.existsSync(artifactPath));

  const artifact = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
  assert.strictEqual(artifact.archetype, 'internal_workflow_app');
  assert.strictEqual(artifact.productName, 'QueuePilot');
  assert.ok(Array.isArray(artifact.requiredModules) && artifact.requiredModules.includes('analytics'));
  assert.ok(Array.isArray(artifact.sourceFeatures) && artifact.sourceFeatures.length >= 2);
  assert.ok(Array.isArray(artifact.sourceUiControls));

  fs.rmSync(tempDir, { recursive: true, force: true });
}

module.exports = {
  runBuildContractTest
};
