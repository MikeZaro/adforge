const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { BASE_DIR } = require('../shared/config');
const {
  buildDeployVerificationArtifact,
  buildDeployVerificationResultArtifact,
  buildDeployVerificationRunArtifact
} = require('../services/pipeline/stepHandlerUtils');
const {
  loadDeployVerification,
  loadDeployVerificationResult,
  loadDeployVerificationRun,
  loadDeployVerificationHistory,
  loadDeployDiagnostics,
  loadDeployAgentLogs,
  buildDeployRecoveryPlan,
  buildDeployVerificationStrategy,
  buildDeployVerificationSnapshot,
  buildDeployRecoveryOutcome,
  executeLiveVerificationProbe,
  discoverAuthBillingRoutesFromHtml
} = require('../dashboard/routes/company.js').__test;

function runDeployVerificationArtifactTest() {
  const date = '2099-01-02';
  const slug = 'deploy-verify-test';
  const specDir = path.join(BASE_DIR, 'mvp');
  const buildDir = path.join(BASE_DIR, 'builds', `${date}-${slug}`);
  const specPath = path.join(specDir, `${date}-spec.md`);

  try {
    fs.mkdirSync(specDir, { recursive: true });
    fs.mkdirSync(buildDir, { recursive: true });
    fs.writeFileSync(specPath, `# MVP Spec: Deploy Verify Test

## Core Features (MVP)
### Feature 1: Main Flow
- Purpose: complete the core workflow

## UX States
- loading state during async work
- error state when an API call fails
- success/result state after the core action completes

## Auth & Billing Expectations
- guest experience before signup/login
- what happens when a protected action requires auth
- what happens when the user hits a payment/plan limit

## Success Criteria
- GET / returns interactive HTML page with forms
- checkout/upgrade path is available when monetized

### \`POST /api/run\`
Request body:
\`\`\`json
{ "input": "demo" }
\`\`\`
`, 'utf8');

    const artifact = buildDeployVerificationArtifact({
      today: date,
      slug,
      productName: 'Deploy Verify Test',
      liveUrl: 'https://example.test',
      specPath
    });

    assert.equal(artifact.file, `builds/${date}-${slug}/DEPLOY-VERIFY.md`);
    const outputPath = path.join(buildDir, 'DEPLOY-VERIFY.md');
    assert.equal(fs.existsSync(outputPath), true);

    const content = fs.readFileSync(outputPath, 'utf8');
    assert.match(content, /## Auth Checks/);
    assert.match(content, /## Billing Checks/);
    assert.match(content, /## Analytics Checks/);
    assert.match(content, /POST \/api\/run/);
  } finally {
    if (fs.existsSync(specPath)) fs.rmSync(specPath, { force: true });
    if (fs.existsSync(buildDir)) fs.rmSync(buildDir, { recursive: true, force: true });
  }
}

function runDeployVerificationLoaderTest() {
  const date = '2099-01-03';
  const slug = 'deploy-verify-loader-test';
  const buildDir = path.join(BASE_DIR, 'builds', `${date}-${slug}`);
  const file = path.join(buildDir, 'DEPLOY-VERIFY.md');

  try {
    fs.mkdirSync(buildDir, { recursive: true });
    fs.writeFileSync(file, `# Deploy Verification: Loader Test

## Core Workflow Checks
- Visit https://example.test and confirm the expected UI renders without a blank/error state
- Verify POST /api/run behaves correctly in the deployed environment

## Analytics Checks
- Trigger a core action and confirm analytics events are emitted in the deployed product
`, 'utf8');

    const plan = loadDeployVerification(date, slug);
    assert.ok(plan);
    assert.equal(plan.file, `builds/${date}-${slug}/DEPLOY-VERIFY.md`);
    assert.match(plan.preview || '', /Visit https:\/\/example\.test/i);
    assert.match(plan.content || '', /Analytics Checks/);
  } finally {
    if (fs.existsSync(buildDir)) fs.rmSync(buildDir, { recursive: true, force: true });
  }
}

function runDeployVerificationResultFlowTest() {
  const date = '2099-01-04';
  const slug = 'deploy-verify-result-test';
  const buildDir = path.join(BASE_DIR, 'builds', `${date}-${slug}`);

  try {
    fs.mkdirSync(buildDir, { recursive: true });
    const result = buildDeployVerificationResultArtifact({
      today: date,
      slug,
      productName: 'Deploy Verify Result Test',
      status: 'passed',
      notes: 'Auth, billing, analytics, and the main workflow all passed live checks.',
      checks: ['core workflow', 'auth', 'billing', 'analytics'],
      liveUrl: 'https://example.test'
    });

    assert.equal(result.file, `builds/${date}-${slug}/DEPLOY-VERIFY-RESULT.json`);

    const loaded = loadDeployVerificationResult(date, slug);
    assert.ok(loaded);
    assert.equal(loaded.status, 'passed');
    assert.match(loaded.preview || '', /passed/i);
    assert.match(loaded.notes || '', /main workflow all passed/i);
    assert.deepEqual(loaded.checks || [], ['core workflow', 'auth', 'billing', 'analytics']);
  } finally {
    if (fs.existsSync(buildDir)) fs.rmSync(buildDir, { recursive: true, force: true });
  }
}

function runDeployVerificationRunFlowTest() {
  const date = '2099-01-05';
  const slug = 'deploy-verify-run-test';
  const buildDir = path.join(BASE_DIR, 'builds', `${date}-${slug}`);

  try {
    fs.mkdirSync(buildDir, { recursive: true });
    const run = buildDeployVerificationRunArtifact({
      today: date,
      slug,
      productName: 'Deploy Verify Run Test',
      liveUrl: 'https://example.test',
      checks: ['core workflow contract', 'auth readiness', 'billing readiness', 'analytics readiness'],
      evidence: ['live URL present: https://example.test', 'acceptance artifact present: mvp/2099-01-05-spec-acceptance.json'],
      summary: 'Automated deploy verification recorded 4 attempted checks using local deployment evidence.'
    });

    assert.equal(run.file, `builds/${date}-${slug}/DEPLOY-VERIFY-RUN.json`);

    const loaded = loadDeployVerificationRun(date, slug);
    assert.ok(loaded);
    assert.match(loaded.preview || '', /automated checks attempted/i);
    assert.match((loaded.evidence || []).join(' '), /live URL present/i);
    assert.equal((loaded.checks || []).length, 4);
  } finally {
    if (fs.existsSync(buildDir)) fs.rmSync(buildDir, { recursive: true, force: true });
  }
}

async function runDeployVerificationProbeTest() {
  const result = await executeLiveVerificationProbe('https://example.test', {
    expectedKeywords: ['Run Analysis', 'workflow', 'result'],
    expectedGetRoutes: ['/api/status'],
    fetchImpl: async (url) => {
      if (String(url).includes('/billing/config')) {
        return {
          status: 200,
          headers: { get() { return 'application/json'; } },
          async text() { return '{"billing":true}'; }
        };
      }
      if (String(url).includes('/billing/checkout')) {
        return {
          status: 302,
          headers: { get() { return 'text/html; charset=utf-8'; } },
          async text() { return ''; }
        };
      }
      if (String(url).includes('/api/status')) {
        return {
          status: 200,
          headers: { get() { return 'application/json'; } },
          async text() { return '{"ok":true}'; }
        };
      }
      return ({
      status: 200,
      headers: {
        get(name) {
          return String(name || '').toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null;
        }
      },
      async text() {
        return '<!doctype html><html><body><a href="/billing/checkout">Upgrade</a><button>Run Analysis</button><div>workflow result</div></body></html>';
      }
      });
    }
  });

  assert.equal(result.attempted, true);
  assert.match(result.summary || '', /matched 3 spec-derived UI keywords/i);
  assert.match((result.evidence || []).join(' '), /status: 200/i);
  assert.match((result.evidence || []).join(' '), /returned HTML/i);
  assert.match((result.evidence || []).join(' '), /spec keyword hits: 3\/3/i);
  assert.match((result.evidence || []).join(' '), /route probe \/billing\/checkout: 302/i);
  assert.match((result.evidence || []).join(' '), /spec GET probe \/api\/status: 200/i);
  assert.match(result.summary || '', /probed 1 spec GET routes/i);
}

function runAuthBillingRouteDiscoveryTest() {
  const routes = discoverAuthBillingRoutesFromHtml(`
    <html>
      <body>
        <a href="/billing/checkout">Upgrade</a>
        <script>
          fetch('/billing/config');
        </script>
      </body>
    </html>
  `, 'https://example.test', ['/auth/login']);

  assert.deepEqual(routes, [
    '/auth/login',
    '/billing/checkout',
    '/billing/config',
    '/api/waitlist/count'
  ]);
}

function runDeployVerificationHistoryTest() {
  const memory = loadDeployVerificationHistory({
    deploy: {
      verificationHistory: [
        { type: 'run', outcome: 'weak', notes: 'HTML evidence was weak.' },
        { type: 'result', outcome: 'failed', notes: 'Checkout route failed.' }
      ]
    }
  });

  assert.equal((memory.history || []).length, 2);
  assert.match(memory.strategyNote || '', /last deploy verification failed/i);
  assert.equal(memory.recommendedAction, 'inspect_product');
}

function runDeployVerificationSnapshotTest() {
  const snapshot = buildDeployVerificationSnapshot({}, {
    summary: 'Live deploy verification found weak product behavior.',
    checks: ['live URL reachability'],
    evidence: [
      'spec keyword hits: 1/3',
      'route probe /billing/checkout failed: network error'
    ]
  }, {
    status: 'failed',
    preview: 'failed • core workflow, auth'
  });

  assert.equal(snapshot.resultStatus, 'failed');
  assert.equal(snapshot.runOutcome, 'failed');
  assert.equal(snapshot.keywordMisses, 2);
  assert.equal(snapshot.routeFailures, 1);
  assert.ok(snapshot.score > 0);
}

function runDeployRecoveryOutcomeTest() {
  const outcome = buildDeployRecoveryOutcome({
    date: '2099-01-12',
    slug: 'deploy-recovery-outcome-test',
    deploy: {
      recoveryTracking: {
        queuedAt: '2099-01-12T10:00:00.000Z',
        baseline: {
          resultStatus: 'failed',
          runOutcome: 'failed',
          keywordMisses: 2,
          routeFailures: 1
        }
      }
    }
  });

  assert.equal(outcome.status, 'awaiting_verification');
  assert.match(outcome.summary || '', /no follow-up deploy verification/i);
}

function runDeployVerificationStrategyEscalationTest() {
  const note = buildDeployVerificationStrategy({
    deploy: {
      verificationHistory: [
        { type: 'run', outcome: 'weak' },
        { type: 'run', outcome: 'weak' }
      ]
    }
  });

  assert.match(note || '', /inspect deploy\/runtime\/auth wiring/i);
}

function runDeployDiagnosticsLoaderTest() {
  const date = '2099-01-07';
  const slug = 'deploy-diagnostics-test';
  const buildDir = path.join(BASE_DIR, 'builds', `${date}-${slug}`);
  try {
    fs.mkdirSync(buildDir, { recursive: true });
    fs.writeFileSync(path.join(buildDir, 'DEPLOY-REPORT.md'), `# Deploy Report: Diagnostics Test

## Status
Live and responding

## Notes
- Render service healthy
- Billing attached
`, 'utf8');
    fs.writeFileSync(path.join(buildDir, 'DEPLOY-META.json'), JSON.stringify({
      liveUrl: 'https://example.test',
      renderServiceId: 'srv-test',
      statusText: 'Live and responding',
      notes: ['Render service healthy', 'Billing attached']
    }, null, 2));
    fs.writeFileSync(path.join(buildDir, 'CONTRACT-STATUS.json'), JSON.stringify({
      passed: false,
      archetype: 'internal_workflow_app',
      productName: 'Diagnostics Test',
      requiredRoutes: ['POST /api/intake'],
      requiredEntities: ['workflow_item'],
      requiredUiStates: ['loading'],
      requiredModules: ['auth', 'analytics'],
      drift: {
        missingRoutes: ['POST /api/intake'],
        missingEntities: [],
        missingUiStates: ['loading'],
        missingUiElements: [],
        otherIssues: []
      }
    }, null, 2));
    fs.writeFileSync(path.join(buildDir, 'CONTRACT-STATUS.md'), `# Contract Status Report

## Verdict
FAIL

## Drift Summary
- Missing route: POST /api/intake
- Missing UI state: loading
`, 'utf8');

    const diagnostics = loadDeployDiagnostics(date, slug, {
      deploy: { liveUrl: 'https://example.test', renderServiceId: 'srv-test' },
      debug: { factoryCompliance: { findings: [{ message: 'Missing edge case coverage' }] } }
    });

    assert.ok(diagnostics);
    assert.match(diagnostics.reportPreview || '', /Live and responding/i);
    assert.equal(diagnostics.renderServiceId, 'srv-test');
    assert.match((diagnostics.complianceFindings || []).join(' '), /Missing edge case coverage/i);
    assert.equal(diagnostics.contractStatusFile, `builds/${date}-${slug}/CONTRACT-STATUS.md`);
    assert.equal(diagnostics.contractStatusJsonFile, `builds/${date}-${slug}/CONTRACT-STATUS.json`);
    assert.equal(diagnostics.contractStatus.archetype, 'internal_workflow_app');
    assert.match((diagnostics.contractStatus.requiredRoutes || []).join(' '), /POST \/api\/intake/);
  } finally {
    if (fs.existsSync(buildDir)) fs.rmSync(buildDir, { recursive: true, force: true });
  }
}

function runDeployAgentLogsLoaderTest() {
  const date = '2099-01-08';
  const slug = 'deploy-agent-logs-test';
  const tasksDir = path.join(BASE_DIR, 'dashboard', 'tasks');
  const logFile = path.join(tasksDir, `coder-${date}.log`);
  try {
    fs.mkdirSync(tasksDir, { recursive: true });
    fs.writeFileSync(logFile, [
      'starting coder',
      'writing app.js',
      'running tests',
      'EXIT_CODE=1'
    ].join('\n'), 'utf8');

    const logs = loadDeployAgentLogs(date, slug);
    assert.equal(logs.length >= 1, true);
    assert.match(logs[0].label || '', /coder-2099-01-08/);
    assert.match(logs[0].preview || '', /running tests/i);
  } finally {
    if (fs.existsSync(logFile)) fs.rmSync(logFile, { force: true });
  }
}

function runDeployRecoveryPlanTest() {
  const paid = buildDeployRecoveryPlan({
    billing: { activeSubscriptions: 2 }
  }, '2099-01-09', 'paid-recovery');
  const free = buildDeployRecoveryPlan({
    billing: { activeSubscriptions: 0 }
  }, '2099-01-09', 'free-recovery');

  assert.equal(paid.actionClass, 'revenue_protection');
  assert.match(paid.recommendation || '', /protect revenue/i);
  assert.equal(free.actionClass, 'bug_fixing');
  assert.match(free.strategyNote || '', /deploy diagnostics/i);
}

module.exports = {
  runDeployVerificationArtifactTest,
  runDeployVerificationLoaderTest,
  runDeployVerificationResultFlowTest,
  runDeployVerificationRunFlowTest,
  runDeployVerificationProbeTest,
  runAuthBillingRouteDiscoveryTest,
  runDeployVerificationHistoryTest,
  runDeployVerificationSnapshotTest,
  runDeployRecoveryOutcomeTest,
  runDeployVerificationStrategyEscalationTest,
  runDeployDiagnosticsLoaderTest,
  runDeployAgentLogsLoaderTest,
  runDeployRecoveryPlanTest
};
