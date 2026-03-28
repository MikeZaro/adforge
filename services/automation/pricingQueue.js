const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { ensureDir, readJsonSafe, writeJson } = require('../../shared/fsUtils');
const { buildRetryAfter } = require('./retryBackoff');

const AUTOMATION_DIR = path.join(BASE_DIR, 'automation');
const QUEUE_FILE = process.env.MAMBA_PRICING_QUEUE_FILE || path.join(AUTOMATION_DIR, 'pricing-queue.json');
const MAX_RETRIES = Number(process.env.MAMBA_PRICING_MAX_RETRIES || 2);

function buildPricingDraft(action = {}) {
  const band = String(action.band || 'hold');
  const product = action.productName || action.slug || 'This product';
  const targetPrice = action.targetPrice ? `$${action.targetPrice}/mo` : 'the target offer';
  const currentPrice = action.currentPrice ? `$${action.currentPrice}/mo` : 'the current offer';
  const reasons = Array.isArray(action.reasons) ? action.reasons : [];
  const reasonLine = reasons.length ? reasons.join(' ') : 'No extra pricing rationale was provided.';

  const map = {
    pricing_optimization: {
      title: `Pricing optimization brief for ${product}`,
      summary: `Test a stronger offer around ${targetPrice} while protecting conversion and paid retention.`,
      body: [
        `${product} is in pricing optimization mode.`,
        `Current price: ${currentPrice}.`,
        `Target price: ${targetPrice}.`,
        '',
        'Implementation focus:',
        '- tighten packaging and value framing',
        '- clarify plan differences and premium outcomes',
        '- reduce ambiguity in checkout and upgrade messaging',
        '- watch paid rate, MRR, and payment failures after the change',
        '',
        `Context: ${reasonLine}`
      ].join('\n')
    },
    pricing_recovery: {
      title: `Pricing recovery brief for ${product}`,
      summary: `Reduce pricing friction and repair conversion before attempting another aggressive price move.`,
      body: [
        `${product} is in pricing recovery mode.`,
        `Current price: ${currentPrice}.`,
        `Recovery target: ${targetPrice}.`,
        '',
        'Implementation focus:',
        '- simplify pricing and packaging',
        '- reduce sticker shock in the first-run and upgrade flow',
        '- improve offer clarity before pushing more traffic',
        '- monitor conversion rate, paid rate, and payment failures after adjustments',
        '',
        `Context: ${reasonLine}`
      ].join('\n')
    },
    default: {
      title: `Pricing brief for ${product}`,
      summary: `Review the offer, packaging, and checkout path before making the next pricing move.`,
      body: [
        `${product} has an active pricing recommendation.`,
        `Current price: ${currentPrice}.`,
        `Target price: ${targetPrice}.`,
        '',
        'Implementation focus:',
        '- confirm the offer and value framing',
        '- make checkout intent clear',
        '- measure the effect on paid conversion and MRR',
        '',
        `Context: ${reasonLine}`
      ].join('\n')
    }
  };

  return map[band] || map.default;
}

function hasNegativePricingImpact(impact) {
  if (!impact || !impact.deltas) return false;
  const deltas = impact.deltas;
  return Number(deltas.activeCustomers || 0) < 0
    || Number(deltas.activeMrr || 0) < 0
    || Number(deltas.paymentFailures || 0) > 0;
}

function hasFlatPricingImpact(impact) {
  if (!impact || !impact.deltas) return false;
  const deltas = impact.deltas;
  return Number(deltas.activeCustomers || 0) === 0
    && Number(deltas.activeMrr || 0) === 0
    && Number(deltas.paymentFailures || 0) === 0;
}

function getPricingFallbackBand(band) {
  const fallbackMap = {
    raise: 'test_raise',
    test_raise: 'hold',
    review_down: 'hold',
    set_initial: 'hold'
  };
  return fallbackMap[band] || null;
}

function adaptPricingRecommendation(item, history = []) {
  const recommendation = { ...(item.recommendation || {}) };
  const lastEntry = Array.isArray(history) && history.length ? history[history.length - 1] : null;
  if (!lastEntry || !recommendation.band || lastEntry.band !== recommendation.band) {
    return recommendation;
  }

  const impact = item.impact || null;
  const negative = hasNegativePricingImpact(impact);
  const flat = hasFlatPricingImpact(impact);
  if (!negative && !flat) {
    return recommendation;
  }

  const fallbackBand = getPricingFallbackBand(recommendation.band);
  if (!fallbackBand || fallbackBand === recommendation.band) {
    return recommendation;
  }

  const fromLabel = String(recommendation.band).replace(/_/g, ' ');
  const toLabel = String(fallbackBand).replace(/_/g, ' ');
  recommendation.switchedFrom = recommendation.band;
  recommendation.band = fallbackBand;
  if (fallbackBand === 'hold') {
    recommendation.mode = 'metadata_only';
    recommendation.targetPrice = recommendation.currentPrice || recommendation.targetPrice || null;
  } else if (fallbackBand === 'test_raise') {
    recommendation.mode = recommendation.mode === 'live_price_change_requires_approval'
      ? 'internal_test'
      : (recommendation.mode || 'internal_test');
  }
  recommendation.reasons = [
    `Last pricing playbook (${fromLabel}) ${negative ? 'hurt monetization' : 'did not move monetization'}, so switch to ${toLabel}.`,
    ...(recommendation.reasons || [])
  ].slice(0, 4);
  recommendation.strategyNote = negative
    ? `The last ${fromLabel} move hurt conversion or payment health, so switch to ${toLabel} before making another aggressive pricing change.`
    : `The last ${fromLabel} move did not create measurable revenue movement, so switch to ${toLabel} and gather clearer evidence first.`;
  return recommendation;
}

function buildPricingActionId(action) {
  return [action.date, action.slug, action.band, action.targetPrice].filter(Boolean).join(':');
}

function loadPricingQueueState() {
  ensureDir(AUTOMATION_DIR);
  return readJsonSafe(QUEUE_FILE, { actions: {}, history: {} });
}

function savePricingQueueState(state) {
  ensureDir(AUTOMATION_DIR);
  writeJson(QUEUE_FILE, state);
}

function setPricingActionStatus(action, patch) {
  const state = loadPricingQueueState();
  const id = buildPricingActionId(action);
  const slug = action && action.slug ? action.slug : null;
  state.actions[id] = {
    id,
    ...(state.actions[id] || {}),
    ...patch,
    updatedAt: new Date().toISOString()
  };

  if (slug && patch && patch.status === 'queued') {
    if (!state.history[slug]) state.history[slug] = [];
    const history = state.history[slug];
    const nextEntry = {
      at: new Date().toISOString(),
      band: action.band || 'hold',
      targetPrice: action.targetPrice || null,
      mode: action.mode || 'metadata_only',
      confidence: action.confidence || 'low',
      reasons: action.reasons || [],
      strategyNote: action.strategyNote || '',
      switchedFrom: action.switchedFrom || null,
      draft: action.draft || null
    };
    history.push(nextEntry);
    if (history.length > 10) state.history[slug] = history.slice(-10);
  }

  savePricingQueueState(state);
  return state.actions[id];
}

function enrichPricingActions(items = []) {
  const state = loadPricingQueueState();
  return items.map((item) => {
    const itemHistory = state.history && item.slug ? (state.history[item.slug] || []) : [];
    const recommendation = adaptPricingRecommendation(item, itemHistory);
    const action = {
      date: item.date,
      slug: item.slug,
      band: recommendation.band,
      targetPrice: recommendation.targetPrice,
      mode: recommendation.mode || 'metadata_only',
      confidence: recommendation.confidence,
      reasons: recommendation.reasons || [],
      strategyNote: recommendation.strategyNote || '',
      switchedFrom: recommendation.switchedFrom || null,
      currentPrice: recommendation.currentPrice || null,
      draft: buildPricingDraft({
        ...recommendation,
        slug: item.slug,
        productName: item.name,
        band: item.actionClass || recommendation.band
      })
    };
    return {
      ...item,
      recommendation,
      pricingDraft: action.draft,
      task: state.actions[buildPricingActionId(action)] || { id: buildPricingActionId(action), status: 'ready' },
      history: itemHistory.slice(-5)
    };
  });
}

function retryPricingAction(action) {
  const state = loadPricingQueueState();
  const id = buildPricingActionId(action);
  const existing = state.actions[id];
  if (!existing) {
    return null;
  }
  state.actions[id] = {
    ...existing,
    status: 'queued',
    queuedAt: new Date().toISOString(),
    retryCount: (existing.retryCount || 0) + 1,
    retryAfter: buildRetryAfter((existing.retryCount || 0) + 1),
    failedAt: null,
    startedAt: null,
    error: null,
    updatedAt: new Date().toISOString()
  };
  savePricingQueueState(state);
  return state.actions[id];
}

function retryPricingLane(statuses = ['failed', 'dead_letter']) {
  const state = loadPricingQueueState();
  const allowed = new Set(statuses);
  let retried = 0;
  Object.keys(state.actions || {}).forEach((id) => {
    const existing = state.actions[id];
    if (!existing || !allowed.has(existing.status)) return;
    state.actions[id] = {
      ...existing,
      status: 'queued',
      queuedAt: new Date().toISOString(),
      retryCount: (existing.retryCount || 0) + 1,
      retryAfter: buildRetryAfter((existing.retryCount || 0) + 1),
      failedAt: null,
      startedAt: null,
      error: null,
      updatedAt: new Date().toISOString()
    };
    retried += 1;
  });
  savePricingQueueState(state);
  return retried;
}

function getPricingReliabilityConfig() {
  return { maxRetries: MAX_RETRIES };
}

module.exports = {
  buildPricingActionId,
  enrichPricingActions,
  getPricingReliabilityConfig,
  loadPricingQueueState,
  retryPricingLane,
  retryPricingAction,
  savePricingQueueState,
  setPricingActionStatus
};
