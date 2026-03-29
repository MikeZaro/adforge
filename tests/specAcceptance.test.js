const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  acceptanceArtifactPathForSpec,
  parseSpecContract,
  parseSpecScenarios,
  writeSpecAcceptanceArtifact
} = require('../shared/specAcceptance');

function runSpecAcceptanceTest() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adforge-spec-acceptance-'));
  const specPath = path.join(tempDir, '2026-03-28-spec.md');
  fs.writeFileSync(specPath, `# MVP Spec: SignalPilot

## Core Features (MVP)

### Feature 1: Upload Source
- **What:** User uploads source text
- **User flow:**
  1. Click "Upload Source"
  2. Fill form
  3. Click submit

### Feature 2: Review Summary
- **What:** System shows a review summary
- **User flow:**
  1. Visit /review
  2. Shows "Summary Ready"

## API Design

### \`POST /api/upload\`
- **Purpose:** Upload source text
- **Request body:**
\`\`\`json
{
  "text": "Quarterly update",
  "source": "memo"
}
\`\`\`

### \`GET /api/review\`
- **Purpose:** Fetch review

## Success Criteria
- GET / returns interactive HTML page with forms
- Response contains "summary"

## UX States
- default/ready state shows the upload form
- loading state appears while the summary is being generated
- empty state explains there are no saved reviews yet
- error state shows a retry message when upload fails
- success/result state shows the generated summary

## Auth & Billing Expectations
- guest experience allows browsing but protected review saving requires login
- signed-in experience shows saved reviews and usage status
- protected actions trigger auth prompt when unauthenticated
- payment limit shows upgrade message instead of raw error

## Test Scenarios

### Feature: upload creates review
- **Setup:** None
- **Action:** POST /api/upload with body {"text":"Quarterly update","source":"memo"}
- **Assert:** Response contains "summary" AND status 200
`);

  const contract = parseSpecContract(specPath);
  assert.strictEqual(contract.productName, 'SignalPilot');
  assert.ok(contract.endpoints.find(endpoint => endpoint.method === 'POST' && endpoint.route === '/api/upload'));
  assert.ok(contract.pages.includes('/'));
  assert.ok(contract.uiControls.includes('Upload Source'));
  assert.ok(contract.successCriteria.includes('GET / returns interactive HTML page with forms'));
  assert.ok(contract.uxStates.find(line => line.includes('loading state')));
  assert.ok(contract.authBillingExpectations.find(line => line.includes('protected actions trigger auth prompt')));
  assert.strictEqual(contract.scenarios.length, 1);
  assert.strictEqual(contract.scenarios[0].name, 'upload creates review');
  assert.deepStrictEqual(contract.requestBodies['POST /api/upload'], {
    text: 'Quarterly update',
    source: 'memo'
  });

  const scenarios = parseSpecScenarios(specPath);
  assert.strictEqual(scenarios.length, 1);
  assert.strictEqual(scenarios[0].steps[0].method, 'POST');

  const artifactPath = acceptanceArtifactPathForSpec(specPath);
  const written = writeSpecAcceptanceArtifact(specPath);
  assert.strictEqual(written.outputPath, artifactPath);
  assert.ok(fs.existsSync(artifactPath));

  const artifact = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
  assert.strictEqual(artifact.productName, 'SignalPilot');
  assert.strictEqual(artifact.scenarios.length, 1);
  assert.ok(Array.isArray(artifact.uxStates) && artifact.uxStates.length === 5);
  assert.ok(Array.isArray(artifact.authBillingExpectations) && artifact.authBillingExpectations.length === 4);

  fs.rmSync(tempDir, { recursive: true, force: true });
}

module.exports = {
  runSpecAcceptanceTest
};
