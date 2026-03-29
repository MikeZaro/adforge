const assert = require('node:assert/strict');

function runAgentRunRecoveryRetryTest() {
  const { buildAgentRunIssueReview, buildRecoveryRecommendations } = require('../dashboard/routes/company.js').__test;

  const events = [
    {
      type: 'ops.agent_run_issue.failed',
      at: '2026-03-29T10:00:00.000Z',
      payload: {
        runId: 'build-run-1',
        type: 'coder',
        label: 'coder-2026-03-29',
        date: '2026-03-29',
        step: 'build',
        detail: 'process exited with code 1',
        artifactPath: 'builds/2026-03-29-demo/package.json'
      }
    },
    {
      type: 'ops.recovery_recommendation.agent_run',
      at: '2026-03-29T10:05:00.000Z',
      payload: {}
    }
  ];

  const issues = buildAgentRunIssueReview(events);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].recovery.retryCount, 0);

  const recommendations = buildRecoveryRecommendations(
    null,
    { runIssues: 1, deadLetter: 0, byLane: {}, queued: 0, processing: 0, failed: 0 },
    events,
    {},
    issues
  );

  const agentRunRecommendation = recommendations.find((item) => item.scope === 'agent_run');
  assert.ok(agentRunRecommendation);
  assert.equal(agentRunRecommendation.action.type, 'retry_pipeline_step');
  assert.equal(agentRunRecommendation.action.step, 'build');
}

function runAgentRunRecoveryInspectTest() {
  const { buildAgentRunIssueReview, buildRecoveryRecommendations } = require('../dashboard/routes/company.js').__test;

  const events = [
    {
      type: 'ops.agent_run_issue.failed',
      at: '2026-03-29T10:00:00.000Z',
      payload: {
        runId: 'debug-run-1',
        type: 'debugger',
        label: 'fixer-2026-03-29-1',
        date: '2026-03-29',
        step: 'debug',
        detail: 'process exited with code 1',
        artifactPath: 'builds/2026-03-29-demo/DEBUG-REPORT.md'
      }
    },
    {
      type: 'ops.recovery_action.pipeline_step_retry',
      at: '2026-03-29T10:10:00.000Z',
      payload: {
        date: '2026-03-29',
        step: 'debug'
      }
    },
    {
      type: 'ops.recovery_action.pipeline_step_retry',
      at: '2026-03-29T10:20:00.000Z',
      payload: {
        date: '2026-03-29',
        step: 'debug'
      }
    },
    {
      type: 'ops.recovery_recommendation.agent_run',
      at: '2026-03-29T10:25:00.000Z',
      payload: {}
    }
  ];

  const issues = buildAgentRunIssueReview(events);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].recovery.retryCount, 2);
  assert.equal(issues[0].recovery.resolvedAfterRetry, false);

  const recommendations = buildRecoveryRecommendations(
    null,
    { runIssues: 1, deadLetter: 0, byLane: {}, queued: 0, processing: 0, failed: 0 },
    events,
    {},
    issues
  );

  const agentRunRecommendation = recommendations.find((item) => item.scope === 'agent_run');
  assert.ok(agentRunRecommendation);
  assert.equal(agentRunRecommendation.action.type, 'open_product');
  assert.equal(agentRunRecommendation.action.date, '2026-03-29');
  assert.match(agentRunRecommendation.strategyNote || '', /already been retried 2 time/);
}

module.exports = {
  runAgentRunRecoveryRetryTest,
  runAgentRunRecoveryInspectTest
};
