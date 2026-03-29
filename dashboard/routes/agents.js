const express = require('express');
const fs = require('fs');
const path = require('path');
const { requireDashboardAdmin } = require('../middleware/adminAuth');
const { loadPipelineState, savePipelineState, getPipelineDayState } = require('../../services/pipeline/pipelineState');
const { getRecentFactoryEvents, recordFactoryEvent } = require('../../services/observability/factoryEvents');

const BASE_DIR = path.join(__dirname, '..', '..');
const TASKS_DIR = path.join(__dirname, '..', 'tasks');

const router = express.Router();

// These will be injected via the services object
let activeAgents = null;
let executeOpenClaw = null;
let updateAgentStatus = null;
let getAllAgentRuns = null;

function init(services) {
  activeAgents = services.activeAgents;
  executeOpenClaw = services.executeOpenClaw;
  updateAgentStatus = services.updateAgentStatus;
  getAllAgentRuns = services.getAllAgentRuns;
}

function assertSafeSpawnInput(value, fieldName) {
  const normalized = String(value || '');
  if (!normalized.trim()) {
    throw new Error(`${fieldName} is required`);
  }
  if (normalized.length > 4000) {
    throw new Error(`${fieldName} is too long`);
  }
  if (/[\r\n`;$&|<>]/.test(normalized) || /\$\(/.test(normalized)) {
    throw new Error(`${fieldName} contains unsupported characters`);
  }
  return normalized;
}

function assertSafeIdentifier(value, fieldName) {
  const normalized = String(value || '').trim();
  if (!normalized) {
    throw new Error(`${fieldName} is required`);
  }
  if (!/^[a-zA-Z0-9._:-]+$/.test(normalized)) {
    throw new Error(`${fieldName} contains unsupported characters`);
  }
  return normalized;
}

function getPipelineDayForRun(run) {
  const date = run && run.date;
  if (!date) return null;
  const state = loadPipelineState();
  return state[date] || null;
}

function inferPipelineStepForRun(run) {
  const label = String((run && run.label) || '');
  if (!label) return null;
  if (/^market-research-/.test(label)) return 'research';
  if (/^marketing-plan-/.test(label)) return 'marketingPlan';
  if (/^landing-/.test(label)) return 'landingPage';
  if (/^content-/.test(label)) return 'content';
  if (/^writer-/.test(label)) return 'spec';
  if (/^coder-/.test(label)) return 'build';
  if (/^(fixer-|reviewer-|improver-|iterate-fix-)/.test(label)) return 'debug';
  return null;
}

function inferExpectedArtifact(type, run) {
  const label = String((run && run.label) || '');
  const date = run && run.date;
  if (!label || !date) return null;

  const day = getPipelineDayForRun(run);
  const slug = day && (day.slug || (day.spec && day.spec.slug));
  const buildDir = slug ? path.join(BASE_DIR, 'builds', `${date}-${slug}`) : null;
  const productDir = slug ? path.join(BASE_DIR, 'products', `${date}-${slug}`) : null;

  let relPath = null;

  if (/^writer-/.test(label)) relPath = path.join('mvp', `${date}-spec.md`);
  else if (/^tech-research-/.test(label)) relPath = path.join('mvp', `${date}-tech-research.md`);
  else if (/^coder-/.test(label) && buildDir) relPath = path.join('builds', `${date}-${slug}`, 'package.json');
  else if (/^fixer-/.test(label) && buildDir) relPath = path.join('builds', `${date}-${slug}`, 'DEBUG-REPORT.md');
  else if (/^reviewer-/.test(label) && buildDir) relPath = path.join('builds', `${date}-${slug}`, 'REVIEW-REPORT.md');
  else if (/^improver-/.test(label) && buildDir) relPath = path.join('builds', `${date}-${slug}`, 'TEST-RESULTS.json');
  else if (/^iterate-fix-/.test(label) && buildDir) relPath = path.join('builds', `${date}-${slug}`, 'TEST-RESULTS.json');
  else if (/^marketing-plan-/.test(label) && productDir) relPath = path.join('products', `${date}-${slug}`, 'MARKETING-PLAN.md');
  else if (/^landing-/.test(label) && productDir) relPath = path.join('products', `${date}-${slug}`, 'landing', 'index.html');
  else if (/^content-/.test(label) && productDir) relPath = path.join('products', `${date}-${slug}`, 'content', 'CONTENT-PLAN.md');
  else if (/^market-research-/.test(label)) relPath = path.join('research', `${date}-pain-points.md`);

  if (!relPath) return null;

  const fullPath = path.join(BASE_DIR, relPath);
  return {
    path: relPath.replace(/\\/g, '/'),
    exists: fs.existsSync(fullPath)
  };
}

function getRunLogStatus(run) {
  const label = run && run.label;
  if (!label) return { finished: false, exitCode: null };
  const logFile = path.join(TASKS_DIR, `${label}.log`);
  if (!fs.existsSync(logFile)) return { finished: false, exitCode: null };
  const content = fs.readFileSync(logFile, 'utf8');
  const match = content.match(/EXIT_CODE=(\d+)/);
  if (!match) return { finished: false, exitCode: null };
  return { finished: true, exitCode: Number(match[1]) };
}

function reconcileRunOutcome(type, run, artifact) {
  const logStatus = getRunLogStatus(run);
  if (!logStatus.finished) {
    return {
      state: run.status === 'running' ? 'running' : 'pending',
      detail: run.status === 'running' ? 'process still active' : 'waiting for process exit'
    };
  }

  if (logStatus.exitCode !== 0) {
    return {
      state: 'failed',
      detail: `process exited with code ${logStatus.exitCode}`
    };
  }

  if (artifact && artifact.exists) {
    return {
      state: 'completed',
      detail: 'expected artifact produced'
    };
  }

  if (artifact && !artifact.exists) {
    return {
      state: 'stalled',
      detail: 'process exited successfully but expected artifact is missing'
    };
  }

  return {
    state: 'completed',
    detail: 'process exited successfully'
  };
}

function enrichRuns(runsByType = {}) {
  const enriched = {};
  for (const [type, runs] of Object.entries(runsByType)) {
    enriched[type] = (runs || []).map(run => {
      const expectedArtifact = inferExpectedArtifact(type, run);
      return {
        ...run,
        expectedArtifact,
        reconciliation: reconcileRunOutcome(type, run, expectedArtifact)
      };
    });
  }
  return enriched;
}

function emitRunReconciliationEvents(enrichedRuns) {
  const recentEvents = getRecentFactoryEvents(200);
  const now = Date.now();
  const issueLookbackMs = 30 * 60 * 1000;
  const resolvedLookbackMs = 30 * 60 * 1000;

  Object.entries(enrichedRuns || {}).forEach(([type, runs]) => {
    (runs || []).forEach((run) => {
      if (!run || !run.runId || !run.reconciliation) return;

      const issueType = `ops.agent_run_issue.${run.reconciliation.state}`;
      const resolvedType = 'ops.agent_run_issue_resolved';
      const matchingIssues = recentEvents.filter((event) =>
        event.type === issueType &&
        event.payload &&
        event.payload.runId === run.runId
      );
      const latestIssueAt = matchingIssues.length
        ? Math.max(...matchingIssues.map((event) => new Date(event.at || 0).getTime()).filter(Boolean))
        : 0;

      if (['failed', 'stalled'].includes(run.reconciliation.state)) {
        const step = inferPipelineStepForRun(run);
        if (!latestIssueAt || (now - latestIssueAt) > issueLookbackMs) {
          recordFactoryEvent(issueType, {
            runId: run.runId,
            type,
            label: run.label || '',
            date: run.date || null,
            step,
            detail: run.reconciliation.detail || '',
            artifactPath: run.expectedArtifact && run.expectedArtifact.path ? run.expectedArtifact.path : null
          }, run.reconciliation.state === 'failed' ? 'error' : 'warning');
        }
        return;
      }

      if (latestIssueAt > 0) {
        const latestResolvedAt = recentEvents
          .filter((event) => event.type === resolvedType && event.payload && event.payload.runId === run.runId)
          .map((event) => new Date(event.at || 0).getTime())
          .filter(Boolean)
          .sort((a, b) => b - a)[0] || 0;

        if (latestResolvedAt < latestIssueAt && (now - latestIssueAt) <= (24 * 60 * 60 * 1000) && ((now - latestResolvedAt) > resolvedLookbackMs)) {
          const step = inferPipelineStepForRun(run);
          recordFactoryEvent(resolvedType, {
            runId: run.runId,
            type,
            label: run.label || '',
            date: run.date || null,
            step,
            resolution: run.reconciliation.state
          }, 'info');
        }
      }
    });
  });
}

function syncRunIssuesToPipelineState(enrichedRuns) {
  const state = loadPipelineState();
  let changed = false;

  Object.entries(enrichedRuns || {}).forEach(([type, runs]) => {
    (runs || []).forEach((run) => {
      const date = run && run.date;
      const step = inferPipelineStepForRun(run);
      if (!date || !step) return;

      const dayState = getPipelineDayState(state, date);
      if (!dayState[step]) return;
      const stepState = dayState[step];
      const issueState = run.reconciliation && ['failed', 'stalled'].includes(run.reconciliation.state)
        ? {
            runId: run.runId,
            type: run.reconciliation.state,
            agentType: type,
            label: run.label || '',
            detail: run.reconciliation.detail || '',
            artifactPath: run.expectedArtifact && run.expectedArtifact.path ? run.expectedArtifact.path : null,
            updatedAt: new Date().toISOString()
          }
        : null;

      if (issueState) {
        const existing = stepState.runIssue || null;
        const sameIssue = existing
          && existing.runId === issueState.runId
          && existing.type === issueState.type
          && existing.detail === issueState.detail
          && existing.artifactPath === issueState.artifactPath;
        if (!sameIssue) {
          stepState.runIssue = issueState;
          changed = true;
        }
        return;
      }

      if (stepState.runIssue) {
        const sameRun = stepState.runIssue.runId && run.runId && stepState.runIssue.runId === run.runId;
        const sameStepHealthy = ['running', 'pending', 'completed'].includes(run.reconciliation && run.reconciliation.state);
        if (sameRun || sameStepHealthy) {
          delete stepState.runIssue;
          changed = true;
        }
      }
    });
  });

  if (changed) {
    savePipelineState(state);
  }
}

// GET /api/agents
router.get('/api/agents', (req, res) => {
  try {
    const runsByType = getAllAgentRuns ? getAllAgentRuns({ includeFinished: true }) : {};
    const enriched = enrichRuns(runsByType);
    emitRunReconciliationEvents(enriched);
    syncRunIssuesToPipelineState(enriched);
    res.json({
      agents: activeAgents,
      runsByType: enriched,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/spawn/:type
router.post('/api/spawn/:type', requireDashboardAdmin, express.json(), async (req, res) => {
  const { type } = req.params;
  const { task, context } = req.body;

  // Validate agent type
  if (!['debugger', 'coder', 'researcher', 'writer', 'marketing', 'content'].includes(type)) {
    return res.status(400).json({ error: 'Invalid agent type' });
  }

  // Validate task description
  try {
    const safeTask = assertSafeSpawnInput(task, 'Task description');
    const safeContext = context && context.trim().length > 0
      ? assertSafeSpawnInput(context, 'Context')
      : '';

    const spawnArgs = ['sessions_spawn', '--task', safeTask, '--type', type];
    if (safeContext) {
      spawnArgs.push('--context', safeContext);
    }

    console.log(`Spawning ${type} agent with args:`, spawnArgs);

    const result = await executeOpenClaw(spawnArgs);

    if (!result.success) {
      console.warn(`sessions_spawn failed, trying alternative spawn method`);
      const altArgs = ['spawn_task', '--type', type, '--description', safeTask];
      const altResult = await executeOpenClaw(altArgs);

      if (!altResult.success) {
        throw new Error(`Failed to spawn agent: ${result.error || altResult.error}`);
      }
    }

    const output = result.output || '';
    console.log(`Spawn output:`, output);

    let runId = `${type}-${Date.now()}`;
    const idMatch = output.match(/([a-f0-9-]{36}|run-\d+|session-\d+)/i);
    if (idMatch) {
      runId = idMatch[1];
    }

    const agentData = {
      runId,
      status: 'running',
      startTime: new Date().toISOString(),
      label: type,
      task: safeTask.substring(0, 100),
      context: safeContext ? safeContext.substring(0, 50) : null
    };

    updateAgentStatus(type, agentData);

    res.json({
      success: true,
      agent: agentData,
      message: `${type} agent spawned successfully`
    });

  } catch (error) {
    console.error(`Error spawning ${type}:`, error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// GET /api/agents/:type/transcript
router.get('/api/agents/:type/transcript', async (req, res) => {
  const { type } = req.params;
  const requestedRunId = req.query.runId ? assertSafeIdentifier(req.query.runId, 'runId') : null;
  const runs = getAllAgentRuns ? (getAllAgentRuns({ includeFinished: true })[type] || []) : [];
  const agent = requestedRunId
    ? runs.find(run => run.runId === requestedRunId)
    : activeAgents[type];

  if (!agent || !agent.runId) {
    return res.status(404).json({ error: `${type} agent not found or never spawned` });
  }

  try {
    const runId = assertSafeIdentifier(agent.runId, 'runId');
    const result = await executeOpenClaw(['sessions_history', runId]);

    if (!result.success) {
      throw new Error(result.error);
    }

    res.json({
      type,
      runId: agent.runId,
      transcript: result.output
    });

  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/agents/:type/stop
router.post('/api/agents/:type/stop', requireDashboardAdmin, express.json(), async (req, res) => {
  const { type } = req.params;
  const requestedRunId = req.body && req.body.runId ? assertSafeIdentifier(req.body.runId, 'runId') : null;
  const runs = getAllAgentRuns ? (getAllAgentRuns({ includeFinished: true })[type] || []) : [];
  const agent = requestedRunId
    ? runs.find(run => run.runId === requestedRunId)
    : activeAgents[type];

  if (!agent || !agent.runId) {
    return res.status(404).json({ error: `${type} agent not found` });
  }

  try {
    const runId = assertSafeIdentifier(agent.runId, 'runId');
    const result = await executeOpenClaw(['sessions_stop', runId]);

    if (!result.success) {
      throw new Error(result.error);
    }

    const updated = {
      ...agent,
      status: 'stopped',
      endTime: new Date().toISOString()
    };
    updateAgentStatus(type, updated);

    res.json({
      success: true,
      agent: updated,
      message: `${type} agent stopped`
    });

  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/agents/:label/activity
router.get('/api/agents/:label/activity', (req, res) => {
  try {
    const logFile = path.join(TASKS_DIR, `${req.params.label}.log`);
    if (!fs.existsSync(logFile)) {
      return res.json({ activities: [], done: false });
    }

    const content = fs.readFileSync(logFile, 'utf8');
    const lines = content.split('\n').filter(l => l.trim());
    const activities = [];

    for (const line of lines) {
      const l = line.trim();
      if (!l) continue;

      if (l.includes('[tools] web_search')) {
        activities.push({ type: 'search', text: 'Searching the web...' });
      } else if (l.includes('[tools] web_fetch')) {
        activities.push({ type: 'fetch', text: 'Reading a webpage...' });
      } else if (l.match(/Reading\s+(file|`)/i) || l.match(/read.*\.(md|js|json|ts|txt)/i)) {
        const fm = l.match(/[`"]?([^\s`"]+\.\w{1,5})[`"]?/);
        activities.push({ type: 'read', text: `Reading ${fm ? fm[1].split('/').pop() : 'file'}...` });
      } else if (l.match(/Writ(ing|e|ten)\s/i) || l.match(/Creat(ing|ed)\s.*\.\w/i)) {
        const fm = l.match(/[`"]?([^\s`"]+\.\w{1,5})[`"]?/);
        activities.push({ type: 'write', text: `Writing ${fm ? fm[1].split('/').pop() : 'file'}...` });
      } else if (l.match(/^#{1,3}\s+/) && !l.startsWith('###')) {
        const heading = l.replace(/^#+\s*/, '').replace(/\*\*/g, '');
        if (heading.length > 5 && heading.length < 80) {
          activities.push({ type: 'section', text: heading });
        }
      } else if (l.includes('EXIT_CODE=0')) {
        activities.push({ type: 'done', text: 'Finished successfully.' });
      } else if (l.includes('EXIT_CODE=')) {
        activities.push({ type: 'error', text: 'Agent exited with errors.' });
      } else if (l.includes('npm install') || l.includes('npm start')) {
        activities.push({ type: 'command', text: `Running ${l.substring(0, 50)}...` });
      } else if (l.match(/^(Bug|Fix|Error|Issue)/i)) {
        activities.push({ type: 'debug', text: l.substring(0, 80) });
      } else if (l.length > 15 && l.length < 120 && !l.startsWith('[') && !l.startsWith('{') && !l.startsWith('|')) {
        activities.push({ type: 'status', text: l.substring(0, 100) });
      }
    }

    // Deduplicate consecutive identical
    const deduped = [];
    for (const a of activities) {
      if (deduped.length === 0 || deduped[deduped.length - 1].text !== a.text) {
        deduped.push(a);
      }
    }

    const done = content.includes('EXIT_CODE=');
    res.json({ activities: deduped.slice(-10), done, total: deduped.length });
  } catch (error) {
    res.json({ activities: [], done: false, error: error.message });
  }
});

// GET /api/logs/:label
router.get('/api/logs/:label', (req, res) => {
  try {
    const logFile = path.join(TASKS_DIR, `${req.params.label}.log`);
    if (!fs.existsSync(logFile)) {
      return res.json({ log: '', exists: false });
    }
    const content = fs.readFileSync(logFile, 'utf8');
    res.json({ log: content, exists: true, size: content.length });
  } catch (error) {
    res.json({ error: error.message });
  }
});

module.exports = router;
module.exports.init = init;
