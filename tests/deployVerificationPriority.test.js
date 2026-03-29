const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { BASE_DIR } = require('../shared/config');
const { computePostLaunchPriority } = require('../services/pipeline/pipelineService');

function runDeployVerificationPriorityTest() {
  const date = '2099-01-06';
  const slug = 'deploy-verification-priority-test';
  const buildDir = path.join(BASE_DIR, 'builds', `${date}-${slug}`);
  const resultPath = path.join(buildDir, 'DEPLOY-VERIFY-RESULT.json');
  const runPath = path.join(buildDir, 'DEPLOY-VERIFY-RUN.json');

  try {
    fs.mkdirSync(buildDir, { recursive: true });
    fs.writeFileSync(resultPath, JSON.stringify({
      status: 'failed',
      completedAt: new Date().toISOString(),
      checks: ['core workflow', 'auth', 'billing'],
      notes: 'Live deploy verification failed after launch.'
    }, null, 2));
    fs.writeFileSync(runPath, JSON.stringify({
      ranAt: new Date().toISOString(),
      checks: ['live URL reachability', 'html response', 'auth/billing route reachability'],
      evidence: [
        'live probe status: 200',
        'live probe content-type: text/html; charset=utf-8',
        'route probe /billing/checkout failed: network error'
      ],
      summary: 'Live deploy verification found weak product behavior.'
    }, null, 2));

    const priority = computePostLaunchPriority({
      topProduct: 'Deploy Verification Priority Test',
      slug,
      deploy: {
        status: 'complete',
        liveUrl: 'https://example.test',
        verificationResultFile: `builds/${date}-${slug}/DEPLOY-VERIFY-RESULT.json`,
        verificationRunFile: `builds/${date}-${slug}/DEPLOY-VERIFY-RUN.json`
      },
      debug: {
        status: 'complete',
        factoryCompliance: { passed: true, critical: 0 }
      },
      build: { status: 'complete' },
      iterate: {},
      monitor: { qualifiedLeads: 3, pilotInterests: 1 },
      billing: { activeSubscriptions: 0, activeMrr: 0, paymentFailures: 0 }
    }, date, { channels: [] }, {}, {}, { actions: {} }, {});

    assert.equal(priority.actionClass, 'bug_fixing');
    assert.match(priority.recommendation || '', /deploy verification failed/i);
    assert.match((priority.reasons || []).join(' | '), /live deploy verification failed/i);
    assert.ok(priority.breakdown.deployVerification > 0);
  } finally {
    if (fs.existsSync(buildDir)) fs.rmSync(buildDir, { recursive: true, force: true });
  }
}

module.exports = {
  runDeployVerificationPriorityTest
};
