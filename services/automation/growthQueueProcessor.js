const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { ensureDir, writeJson } = require('../../shared/fsUtils');
const { loadGrowthQueueState, saveGrowthQueueState, getGrowthReliabilityConfig } = require('./growthQueue');
const { executeGrowthTask } = require('./growthExecution');
const { applyGrowthExecutionFeedback } = require('./executionFeedback');
const { recordFactoryEvent } = require('../observability/factoryEvents');
const { isRetryEligible, buildRetryAfter } = require('./retryBackoff');

const RUNS_DIR = process.env.MAMBA_GROWTH_RUNS_DIR || path.join(BASE_DIR, 'automation', 'growth-runs');
const PROCESSABLE_STATUSES = new Set(['queued']);

function sanitizeName(value) {
  return String(value || 'task')
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}

function buildChecklist(action) {
  const shared = [
    'Confirm the product still matches the recommended growth action.',
    'Review the strongest current channel before scheduling work.',
    'Use the suggested hooks and angles as inputs, not rigid scripts.'
  ];

  const byAction = {
    scale: [
      'Reuse the strongest hook on the winning channel.',
      'Increase output only if activation and repeat usage remain healthy.'
    ],
    test: [
      'Run at least one new hook and one new angle.',
      'Compare results against the current best channel baseline.'
    ],
    fix_funnel_first: [
      'Do not add more top-of-funnel effort until conversion friction is reduced.',
      'Coordinate with landing or product funnel improvements first.'
    ],
    seed: [
      'Start with one or two channels only.',
      'Use simple message tests to establish an initial baseline.'
    ],
    pause: [
      'Hold new distribution work for this product.',
      'Revisit when conversion or activation improves.'
    ]
  };

  return shared.concat(byAction[action.action] || []);
}

function buildSummary(action) {
  const product = action.productName || 'the product';
  const growthAction = String(action.action || 'test').replace(/_/g, ' ');
  return `Prepared a ${growthAction} growth execution brief for ${product} with channel focus, reasons, and message suggestions.`;
}

function buildNextStep(action) {
  if (action.action === 'fix_funnel_first') {
    return 'Hand this off to landing/product optimization before scheduling more promotion.';
  }
  if (action.action === 'scale') {
    return 'Queue additional posts on the winning channel and keep the strongest hook visible.';
  }
  if (action.action === 'seed') {
    return 'Publish a first small batch on one or two channels to establish a baseline.';
  }
  return 'Review this growth brief and convert it into the next controlled posting or testing batch.';
}

function buildRunArtifact(task, executionResult) {
  const action = task.action || {};
  return {
    id: task.id,
    processedAt: new Date().toISOString(),
    status: 'completed',
    mode: 'internal-only',
    product: {
      slug: action.slug || task.slug || null,
      name: action.productName || null,
      date: action.date || null
    },
    growth: {
      action: action.action || task.actionType || null,
      priority: action.priority || 0,
      recommendation: action.recommendation || '',
      reasons: action.reasons || [],
      topChannel: action.topChannel || null,
      suggestedHooks: action.suggestedHooks || [],
      suggestedAngles: action.suggestedAngles || [],
      metrics: action.metrics || {}
    },
    executionMode: executionResult && executionResult.mode ? executionResult.mode : 'brief_only',
    execution: {
      summary: executionResult && executionResult.summary ? executionResult.summary : buildSummary(action),
      nextStep: executionResult && executionResult.nextStep ? executionResult.nextStep : buildNextStep(action),
      outputPath: executionResult && executionResult.outputPath ? executionResult.outputPath : null,
      publishResult: executionResult && executionResult.publishResult ? executionResult.publishResult : null,
      checklist: buildChecklist(action)
    }
  };
}

async function processQueuedGrowthTasks(limit = 3) {
  const state = loadGrowthQueueState();
  ensureDir(RUNS_DIR);

  const queuedEntries = Object.entries(state.actions || {})
    .filter(([, task]) => task && PROCESSABLE_STATUSES.has(task.status) && isRetryEligible(task))
    .sort((a, b) => {
      const aTime = new Date((a[1] && a[1].queuedAt) || 0).getTime();
      const bTime = new Date((b[1] && b[1].queuedAt) || 0).getTime();
      return aTime - bTime;
    })
    .slice(0, limit);

  if (!queuedEntries.length) return [];

  const processed = [];

  for (const [id, task] of queuedEntries) {
    const startedAt = new Date().toISOString();
    state.actions[id] = {
      ...task,
      status: 'processing',
      startedAt,
      attempts: (task.attempts || 0) + 1,
      updatedAt: startedAt
    };
    recordFactoryEvent('growth.processing_started', {
      id,
      slug: task.slug || (task.action && task.action.slug) || null,
      actionType: task.actionType || (task.action && task.action.action) || null
    });

    try {
      const executionResult = await executeGrowthTask(state.actions[id]);
      const artifact = buildRunArtifact(state.actions[id], executionResult);
      const outputPath = path.join(RUNS_DIR, `${sanitizeName(id)}.json`);
      writeJson(outputPath, artifact);
      applyGrowthExecutionFeedback(state.actions[id], executionResult, outputPath);

      state.actions[id] = {
        ...state.actions[id],
        status: 'completed',
        completedAt: new Date().toISOString(),
        outputPath,
        executionResult,
        resultSummary: artifact.execution.summary,
        nextStep: artifact.execution.nextStep,
        updatedAt: new Date().toISOString()
      };

      processed.push({
        id,
        status: 'completed',
        outputPath,
        summary: artifact.execution.summary
      });
      recordFactoryEvent('growth.completed', {
        id,
        slug: state.actions[id].slug || (state.actions[id].action && state.actions[id].action.slug) || null,
        actionType: state.actions[id].actionType || (state.actions[id].action && state.actions[id].action.action) || null,
        executionMode: executionResult && executionResult.mode ? executionResult.mode : null,
        outputPath
      });
    } catch (error) {
      state.actions[id] = {
        ...state.actions[id],
        status: ((state.actions[id].attempts || 0) >= getGrowthReliabilityConfig().maxRetries) ? 'dead_letter' : 'failed',
        failedAt: new Date().toISOString(),
        retryAfter: ((state.actions[id].attempts || 0) >= getGrowthReliabilityConfig().maxRetries) ? null : buildRetryAfter(state.actions[id].attempts || 1),
        error: error.message,
        updatedAt: new Date().toISOString()
      };
      processed.push({
        id,
        status: 'failed',
        error: error.message
      });
      recordFactoryEvent('growth.failed', {
        id,
        slug: state.actions[id].slug || (state.actions[id].action && state.actions[id].action.slug) || null,
        actionType: state.actions[id].actionType || (state.actions[id].action && state.actions[id].action.action) || null,
        error: error.message
      }, 'error');
    }
  }

  saveGrowthQueueState(state);
  return processed;
}

module.exports = {
  processQueuedGrowthTasks
};
