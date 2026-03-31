const assert = require('assert');

const { buildContractDriftSummary } = require('../dashboard/routes/company.js').__test;

function runBuildContractDriftSummaryTest() {
  const summary = buildContractDriftSummary({
    debug: {
      factoryCompliance: {
        findings: [
          { area: 'contract', message: 'Build contract route not implemented: POST /api/intake' },
          { area: 'contract', message: 'Build contract UI state missing: loading' },
          { area: 'contract', message: 'Build contract entity not clearly represented in schema: workflow_item' },
          { area: 'contract', message: 'Build contract UI element missing for /: main-form' },
          { area: 'spec', message: 'Spec endpoint not implemented in source: GET /api/review' }
        ]
      }
    }
  }, {
    requiredRoutes: ['POST /api/intake', 'GET /api/items/:id'],
    requiredEntities: ['workflow_item'],
    requiredUiStates: ['loading', 'success_result'],
    requiredModules: ['auth', 'analytics']
  });

  assert.equal(summary.passed, false);
  assert.equal(summary.totalIssues, 4);
  assert.ok(summary.missingRoutes.includes('POST /api/intake'));
  assert.ok(summary.missingUiStates.includes('loading'));
  assert.ok(summary.missingEntities.includes('workflow_item'));
  assert.ok(summary.missingUiElements.includes('main-form'));
  assert.deepEqual(summary.required.modules, ['auth', 'analytics']);
}

module.exports = {
  runBuildContractDriftSummaryTest
};
