const express = require('express');
const fs = require('fs');
const path = require('path');
const { requireDashboardAdmin } = require('../middleware/adminAuth');

const BASE_DIR = path.join(__dirname, '..', '..');
const TASKS_DIR = path.join(__dirname, '..', 'tasks');

const router = express.Router();

// These will be injected via the services object
let activeAgents = null;
let executeOpenClaw = null;
let updateAgentStatus = null;

function init(services) {
  activeAgents = services.activeAgents;
  executeOpenClaw = services.executeOpenClaw;
  updateAgentStatus = services.updateAgentStatus;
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

// GET /api/agents
router.get('/api/agents', (req, res) => {
  try {
    res.json({
      agents: activeAgents,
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

  // Check if agent already running
  if (activeAgents[type] && activeAgents[type].status === 'running') {
    return res.status(409).json({
      error: `${type} agent already running`,
      agent: activeAgents[type]
    });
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
  const agent = activeAgents[type];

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
  const agent = activeAgents[type];

  if (!agent || !agent.runId) {
    return res.status(404).json({ error: `${type} agent not found` });
  }

  try {
    const runId = assertSafeIdentifier(agent.runId, 'runId');
    const result = await executeOpenClaw(['sessions_stop', runId]);

    if (!result.success) {
      throw new Error(result.error);
    }

    agent.status = 'stopped';
    agent.endTime = new Date().toISOString();
    updateAgentStatus(type, agent);

    res.json({
      success: true,
      agent,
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
