const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { ensureDir, writeJson } = require('../../shared/fsUtils');
const { loadPricingQueueState, savePricingQueueState, getPricingReliabilityConfig } = require('./pricingQueue');
const { recordFactoryEvent } = require('../observability/factoryEvents');
const { loadPipelineState, savePipelineState } = require('../pipeline/pipelineState');
const { applyPricingExecutionFeedback } = require('./executionFeedback');
const { appendPricingHistory } = require('../pricing/pricingIntelligence');
const { isRetryEligible, buildRetryAfter } = require('./retryBackoff');

const RUNS_DIR = process.env.MAMBA_PRICING_RUNS_DIR || path.join(BASE_DIR, 'automation', 'pricing-runs');
const PROCESSABLE_STATUSES = new Set(['queued']);

function sanitizeName(value) {
  return String(value || 'task')
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}

function applyPricingChange(action) {
  const slug = action.slug;
  const mode = action.mode || 'metadata_only';
  if (!slug || !action.targetPrice) {
    return { applied: false, reason: 'missing_slug_or_target_price' };
  }

  if (mode === 'metadata_only') {
    return { applied: false, reason: 'metadata_only_mode' };
  }

  if (mode === 'live_price_change_requires_approval' && !action.approvedLiveChange) {
    return { applied: false, reason: 'approval_required_for_live_change' };
  }

  const state = loadPipelineState();
  const match = Object.entries(state)
    .filter(([, day]) => day && (day.slug === slug || (day.spec && day.spec.slug === slug)))
    .sort((a, b) => b[0].localeCompare(a[0]))[0];

  if (!match) {
    return { applied: false, reason: 'product_not_found' };
  }

  const [date, dayState] = match;
  const priorBilling = dayState.billing || {};
  const patch = {
    monthlyPrice: Number(action.targetPrice),
    pricingBand: action.band || 'hold',
    pricingUpdatedAt: new Date().toISOString(),
    pricingSource: 'pricing-queue',
    pricingMode: mode
  };

  dayState.billing = {
    ...priorBilling,
    ...patch,
    pricingHistory: appendPricingHistory(priorBilling, patch),
    updatedAt: new Date().toISOString()
  };
  savePipelineState(state);

  return {
    applied: true,
    date,
    slug,
    monthlyPrice: dayState.billing.monthlyPrice
  };
}

function buildRunArtifact(task, applyResult) {
  const action = task.action || {};
  const draft = action.draft || null;
  const checklist = [
    'Confirm the offer and target price match the intended pricing theme.',
    'Review checkout, upgrade copy, and plan framing for consistency.',
    'Watch paid rate, MRR, and payment failures after the change.',
    'Do not queue another aggressive pricing move until impact is visible.'
  ];
  return {
    id: task.id,
    processedAt: new Date().toISOString(),
    status: 'completed',
    product: {
      slug: action.slug || null,
      date: action.date || null
    },
    pricing: {
      band: action.band || null,
      targetPrice: action.targetPrice || null,
      confidence: action.confidence || null,
      mode: action.mode || 'metadata_only',
      reasons: action.reasons || []
    },
    implementation: {
      draft,
      checklist
    },
    execution: {
      summary: applyResult.applied
        ? `Applied ${action.mode || 'pricing'} update to ${action.slug} at $${action.targetPrice}/mo.`
        : `Prepared pricing implementation package for ${action.slug || 'product'} without applying a live change.`,
      nextStep: applyResult.applied
        ? 'Watch paid conversion, MRR, and payment failures before the next pricing move.'
        : `Review the pricing brief, confirm the implementation checklist, and resolve why the change was not applied (${applyResult.reason || 'unknown'}).`,
      applyResult
    }
  };
}

async function processQueuedPricingTasks(limit = 3) {
  const state = loadPricingQueueState();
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
    recordFactoryEvent('pricing.processing_started', {
      id,
      slug: task.slug || (task.action && task.action.slug) || null,
      band: task.band || (task.action && task.action.band) || null
    });

    try {
      const applyResult = applyPricingChange(state.actions[id].action || state.actions[id]);
      const artifact = buildRunArtifact(state.actions[id], applyResult);
      const outputPath = path.join(RUNS_DIR, `${sanitizeName(id)}.json`);
      writeJson(outputPath, artifact);
      applyPricingExecutionFeedback(state.actions[id], applyResult, outputPath);

      state.actions[id] = {
        ...state.actions[id],
        status: 'completed',
        completedAt: new Date().toISOString(),
        outputPath,
        implementation: artifact.implementation,
        executionResult: artifact.execution,
        resultSummary: artifact.execution.summary,
        nextStep: artifact.execution.nextStep,
        updatedAt: new Date().toISOString()
      };

      processed.push({ id, status: 'completed', outputPath, summary: artifact.execution.summary });
      recordFactoryEvent('pricing.completed', {
        id,
        slug: state.actions[id].slug || (state.actions[id].action && state.actions[id].action.slug) || null,
        band: state.actions[id].band || (state.actions[id].action && state.actions[id].action.band) || null,
        applied: applyResult.applied,
        outputPath
      });
    } catch (error) {
      state.actions[id] = {
        ...state.actions[id],
        status: ((state.actions[id].attempts || 0) >= getPricingReliabilityConfig().maxRetries) ? 'dead_letter' : 'failed',
        failedAt: new Date().toISOString(),
        retryAfter: ((state.actions[id].attempts || 0) >= getPricingReliabilityConfig().maxRetries) ? null : buildRetryAfter(state.actions[id].attempts || 1),
        error: error.message,
        updatedAt: new Date().toISOString()
      };
      processed.push({ id, status: 'failed', error: error.message });
      recordFactoryEvent('pricing.failed', {
        id,
        slug: state.actions[id].slug || (state.actions[id].action && state.actions[id].action.slug) || null,
        band: state.actions[id].band || (state.actions[id].action && state.actions[id].action.band) || null,
        error: error.message
      }, 'error');
    }
  }

  savePricingQueueState(state);
  return processed;
}

module.exports = {
  processQueuedPricingTasks
};
