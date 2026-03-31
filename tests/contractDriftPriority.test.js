const assert = require('node:assert/strict');

const { computePostLaunchPriority } = require('../services/pipeline/pipelineService');

function runContractDriftPriorityTest() {
  const priority = computePostLaunchPriority({
    topProduct: 'Contract Drift Priority Test',
    slug: 'contract-drift-priority-test',
    deploy: { status: 'complete' },
    debug: {
      status: 'complete',
      factoryCompliance: { passed: false, critical: 2 },
      contractDriftSummary: {
        missingRoutes: ['POST /api/intake'],
        missingEntities: ['workflow_item'],
        missingUiStates: ['loading'],
        missingUiElements: [],
        otherIssues: []
      }
    },
    build: { status: 'complete' },
    iterate: {},
    monitor: { qualifiedLeads: 1, pilotInterests: 0 },
    billing: { activeSubscriptions: 0, activeMrr: 0, paymentFailures: 0 }
  }, '2099-01-11', { channels: [] }, {}, {}, { actions: {} }, {});

  assert.equal(priority.actionClass, 'contract_repair');
  assert.match(priority.recommendation || '', /restore missing routes, entities, ui states/i);
  assert.match((priority.reasons || []).join(' | '), /contract drift issue/i);
  assert.ok(priority.breakdown.contractDrift > 0);
}

module.exports = {
  runContractDriftPriorityTest
};
