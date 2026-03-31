const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { ensureDir, writeJson } = require('../../shared/fsUtils');
const { loadCustomerOpsState, saveCustomerOpsState, getCustomerOpsReliabilityConfig } = require('./customerOpsQueue');
const { deliverCustomerOpsTask } = require('./customerOpsDelivery');
const { applyCustomerOpsExecutionFeedback } = require('./executionFeedback');
const { recordFactoryEvent } = require('../observability/factoryEvents');
const { isRetryEligible, buildRetryAfter } = require('./retryBackoff');

const RUNS_DIR = process.env.MAMBA_CUSTOMER_OPS_RUNS_DIR || path.join(BASE_DIR, 'automation', 'customer-ops-runs');
const PROCESSABLE_STATUSES = new Set(['queued']);

function sanitizeName(value) {
  return String(value || 'task')
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}

function buildChecklist(type) {
  const shared = [
    'Confirm the target audience list is still current.',
    'Review the draft for product-specific accuracy.',
    'Choose the outbound channel when messaging is enabled.'
  ];

  const perType = {
    signup_nudge: [
      'Reduce signup friction in the message.',
      'Lead with fast time-to-value.'
    ],
    activation_nudge: [
      'Point to one concrete first-use workflow.',
      'Keep the ask limited to a single successful action.'
    ],
    repeat_use_nudge: [
      'Show the next best use case after first success.',
      'Reinforce habit and repeat workflow value.'
    ],
    dormant_reengagement: [
      'Lead with a fresh reason to come back now.',
      'Avoid generic win-back language.'
    ],
    churn_rescue: [
      'Acknowledge billing or inactivity friction clearly.',
      'Offer a fast path to help or recovery.'
    ],
    pilot_followup: [
      'Restate the pilot outcome clearly.',
      'Make the reply path simple and binary.'
    ],
    support_followup: [
      'Answer the core question directly.',
      'Turn repeated confusion into onboarding improvements.'
    ],
    community_question_followup: [
      'Post the clarification in the original or closest matching public thread.',
      'Answer the repeated question first, then point to the fastest first-use path.',
      'Feed repeated confusion back into onboarding/help copy.'
    ],
    community_complaint_response: [
      'Acknowledge the complaint directly before explaining anything else.',
      'State the current fix, workaround, or next step honestly.',
      'Feed the complaint pattern back into product/help backlog.'
    ]
  };

  return shared.concat(perType[type] || []);
}

function buildSummary(action) {
  const product = action.productName || 'the product';
  const type = String(action.type || 'customer_ops').replace(/_/g, ' ');
  if (action.draft && action.draft.channel === 'public_thread') {
    return `Prepared a ${type} public reply pack for ${product} with suggested thread copy and response guidance.`;
  }
  return `Prepared a ${type} execution package for ${product} with draft copy, rationale, and operator checklist.`;
}

function buildNextStep(action) {
  const product = action.productName || 'the product';
  const audience = String(action.audience || 'target users').replace(/_/g, ' ');
  if (action.draft && action.draft.channel === 'public_thread') {
    return `Post or adapt the public reply pack for ${product} in the relevant community thread, then watch whether question or complaint pressure drops.`;
  }
  return `Review and send or schedule this ${product} follow-up for ${audience} when outbound messaging is enabled.`;
}

function buildRunArtifact(task, delivery) {
  const action = task.action || {};
  return {
    id: task.id,
    processedAt: new Date().toISOString(),
    mode: 'internal-only',
    status: 'completed',
    product: {
      slug: action.slug || task.slug || null,
      name: action.productName || null,
      date: action.date || null
    },
    action: {
      type: action.type || task.type || null,
      title: action.title || task.title || null,
      audience: action.audience || null,
      priority: action.priority || null,
      count: action.count || 0,
      reason: action.reason || '',
      recommendation: action.recommendation || ''
    },
    draft: action.draft || null,
    delivery: delivery || null,
    publicReplyPack: action.draft && action.draft.channel === 'public_thread' ? {
      reply: action.draft.publicReply || '',
      operatorNotes: Array.isArray(action.draft.operatorNotes) ? action.draft.operatorNotes : [],
      outboxPath: delivery && delivery.outboxPath ? delivery.outboxPath : null
    } : null,
    execution: {
      summary: buildSummary(action),
      nextStep: buildNextStep(action),
      checklist: buildChecklist(action.type)
    }
  };
}

async function processQueuedCustomerOpsTasks(limit = 3) {
  const state = loadCustomerOpsState();
  ensureDir(RUNS_DIR);

  const queuedEntries = Object.entries(state.actions || {})
    .filter(([, task]) => task && PROCESSABLE_STATUSES.has(task.status) && isRetryEligible(task))
    .sort((a, b) => {
      const aTime = new Date((a[1] && a[1].queuedAt) || 0).getTime();
      const bTime = new Date((b[1] && b[1].queuedAt) || 0).getTime();
      return aTime - bTime;
    })
    .slice(0, limit);

  if (!queuedEntries.length) {
    return [];
  }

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
    recordFactoryEvent('customer_ops.processing_started', {
      id,
      slug: task.slug || (task.action && task.action.slug) || null,
      actionType: task.type || (task.action && task.action.type) || null
    });

    try {
      const delivery = await deliverCustomerOpsTask(state.actions[id]);
      const artifact = buildRunArtifact(state.actions[id], delivery);
      const outputPath = path.join(RUNS_DIR, `${sanitizeName(id)}.json`);
      writeJson(outputPath, artifact);
      applyCustomerOpsExecutionFeedback(state.actions[id], delivery, outputPath);

      state.actions[id] = {
        ...state.actions[id],
        status: 'completed',
        completedAt: new Date().toISOString(),
        outputPath,
        delivery,
        publicReplyPack: artifact.publicReplyPack || null,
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
      recordFactoryEvent('customer_ops.completed', {
        id,
        slug: state.actions[id].slug || (state.actions[id].action && state.actions[id].action.slug) || null,
        actionType: state.actions[id].type || (state.actions[id].action && state.actions[id].action.type) || null,
        deliveryMode: delivery && delivery.mode ? delivery.mode : null,
        outputPath
      });
    } catch (error) {
      state.actions[id] = {
        ...state.actions[id],
        status: ((state.actions[id].attempts || 0) >= getCustomerOpsReliabilityConfig().maxRetries) ? 'dead_letter' : 'failed',
        failedAt: new Date().toISOString(),
        retryAfter: ((state.actions[id].attempts || 0) >= getCustomerOpsReliabilityConfig().maxRetries) ? null : buildRetryAfter(state.actions[id].attempts || 1),
        error: error.message,
        updatedAt: new Date().toISOString()
      };

      processed.push({
        id,
        status: 'failed',
        error: error.message
      });
      recordFactoryEvent('customer_ops.failed', {
        id,
        slug: state.actions[id].slug || (state.actions[id].action && state.actions[id].action.slug) || null,
        actionType: state.actions[id].type || (state.actions[id].action && state.actions[id].action.type) || null,
        error: error.message
      }, 'error');
    }
  }

  saveCustomerOpsState(state);
  return processed;
}

module.exports = {
  processQueuedCustomerOpsTasks
};
