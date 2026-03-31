const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { BASE_DIR } = require('../shared/config');
const { loadBuildContractSummary } = require('../dashboard/routes/company.js').__test;

function runBuildContractSummaryLoaderTest() {
  const date = '2099-01-10';
  const slug = 'build-contract-summary-test';
  const mvpDir = path.join(BASE_DIR, 'mvp');
  const file = path.join(mvpDir, `${date}-build-contract.json`);

  try {
    fs.mkdirSync(mvpDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      archetype: 'internal_workflow_app',
      productName: 'QueuePilot',
      requiredPages: [
        { path: '/' },
        { path: '/admin' }
      ],
      requiredApiRoutes: [
        { method: 'POST', path: '/api/intake' },
        { method: 'GET', path: '/api/items/:id' }
      ],
      requiredEntities: [
        { name: 'workflow_item' },
        { name: 'review_decision' }
      ],
      requiredModules: ['auth', 'analytics', 'review_queue'],
      requiredUiStates: ['default_ready', 'loading', 'success_result'],
      requiredWorkflowChecks: ['user_can_submit_input'],
      sourceFeatures: [
        { name: 'Intake Queue' },
        { name: 'Review Summary' }
      ]
    }, null, 2), 'utf8');

    const summary = loadBuildContractSummary(date, slug, {
      spec: {
        buildContractFile: `mvp/${date}-build-contract.json`
      }
    });

    assert.ok(summary);
    assert.equal(summary.archetype, 'internal_workflow_app');
    assert.equal(summary.productName, 'QueuePilot');
    assert.deepEqual(summary.requiredPages, ['/', '/admin']);
    assert.ok(summary.requiredRoutes.includes('POST /api/intake'));
    assert.ok(summary.requiredEntities.includes('workflow_item'));
    assert.ok(summary.requiredModules.includes('review_queue'));
    assert.ok(summary.sourceFeatures.includes('Intake Queue'));
  } finally {
    if (fs.existsSync(file)) fs.rmSync(file, { force: true });
  }
}

module.exports = {
  runBuildContractSummaryLoaderTest
};
