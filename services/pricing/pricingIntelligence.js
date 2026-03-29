const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');

function readFileSafe(filePath) {
  try {
    return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
  } catch (_) {
    return '';
  }
}

function parsePriceRange(text) {
  const match = String(text || '').match(/\$?(\d+)(?:\s*[-–]\s*\$?(\d+))?/);
  if (!match) return null;
  const low = Number(match[1] || 0);
  const high = Number(match[2] || match[1] || 0);
  if (!Number.isFinite(low) || low <= 0) return null;
  return { low, high: Number.isFinite(high) && high >= low ? high : low };
}

function loadProductBriefPricing(date, slug) {
  if (!date || !slug) return null;
  const briefPath = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'PRODUCT-BRIEF.md');
  const content = readFileSafe(briefPath);
  if (!content) return null;

  const priceLine = content.match(/\*\*Price Range:\*\*\s*(.+)/i);
  const oneLiner = content.match(/\*\*One-Liner:\*\*\s*(.+)/i);
  const parsed = parsePriceRange(priceLine && priceLine[1]);
  if (!parsed) return null;

  return {
    source: 'product_brief',
    range: parsed,
    raw: priceLine[1].trim(),
    oneLiner: oneLiner ? oneLiner[1].trim() : ''
  };
}

function buildPricingStrategyNote(recommendation, context = {}) {
  const briefPricing = context.briefPricing || null;
  const currentPrice = Number(context.currentPrice || 0);
  const targetPrice = Number((recommendation && recommendation.targetPrice) || 0);
  const qualifiedLeads = Number(context.qualifiedLeads || 0);
  const activeCustomers = Number(context.activeCustomers || 0);
  const activationRate = Number(context.activationRate || 0);
  const paidRate = Number(context.paidRate || 0);
  const rangeText = briefPricing && briefPricing.raw ? briefPricing.raw : 'the researched range';

  switch (recommendation.band) {
    case 'set_initial':
      return `Set an initial internal test price around $${targetPrice}/mo because the product still has no live billing price and the brief points to ${rangeText}.`;
    case 'raise':
      return `Current pricing is below the researched floor, so the next move is a controlled raise toward $${targetPrice}/mo while protecting existing conversion.`;
    case 'review_down':
      if (currentPrice > 0 && briefPricing && briefPricing.range && currentPrice > briefPricing.range.high) {
        return `The current price looks above likely market fit, so review a lower offer closer to $${targetPrice}/mo before pushing harder on acquisition.`;
      }
      return `Demand is showing up (${qualifiedLeads} qualified leads) but payment conversion is lagging, so review the offer before scaling traffic.`;
    case 'test_raise':
      return `The product has paying traction (${activeCustomers} active customers, ${paidRate}% paid rate), so run a contained price-rise test instead of holding flat.`;
    default:
      if (currentPrice > 0) {
        return `Hold pricing for now at $${currentPrice}/mo while improving activation (${activationRate}%) and gathering clearer monetization evidence.`;
      }
      return 'Hold off on pricing changes until the product has a clearer live monetization path.';
  }
}

function buildPricingRecommendation(product) {
  const billing = product.billing || {};
  const usage = product.usage || {};
  const lifecycle = product.lifecycle || {};
  const portfolio = product.portfolio || null;
  const briefPricing = product.briefPricing || null;
  const currentPrice = Number(billing.monthlyPrice || 0);
  const qualifiedLeads = Number(product.qualifiedLeads || 0);
  const paidUsers = Number(usage.paidUsers || 0);
  const activeCustomers = Number((lifecycle && lifecycle.active) || (product.revenueSignal && product.revenueSignal.count) || 0);
  const activationRate = Number(usage.activationRate || 0);
  const paidRate = Number(usage.paidRate || 0);
  const mrr = Number((product.revenueSignal && product.revenueSignal.mrr) || 0);

  const recommendation = {
    currentPrice,
    targetPrice: currentPrice || null,
    band: 'hold',
    mode: 'metadata_only',
    confidence: 'low',
    reasons: [],
    sourceRange: briefPricing ? briefPricing.range : null,
    strategyNote: ''
  };

  if (briefPricing && !currentPrice) {
    recommendation.targetPrice = briefPricing.range.low;
    recommendation.band = 'set_initial';
    recommendation.mode = 'internal_test';
    recommendation.confidence = 'medium';
    recommendation.reasons.push(`No live billing price yet; brief suggests ${briefPricing.raw}.`);
  }

  if (briefPricing && currentPrice) {
    if (currentPrice < briefPricing.range.low) {
      recommendation.targetPrice = briefPricing.range.low;
      recommendation.band = 'raise';
      recommendation.mode = 'live_price_change_requires_approval';
      recommendation.confidence = 'medium';
      recommendation.reasons.push(`Current price is below the researched floor (${briefPricing.raw}).`);
    } else if (currentPrice > briefPricing.range.high) {
      recommendation.targetPrice = briefPricing.range.high;
      recommendation.band = 'review_down';
      recommendation.mode = 'live_price_change_requires_approval';
      recommendation.confidence = 'medium';
      recommendation.reasons.push(`Current price is above the researched range (${briefPricing.raw}).`);
    }
  }

  if (currentPrice && qualifiedLeads >= 5 && activationRate >= 45 && activeCustomers === 0) {
    recommendation.band = recommendation.band === 'hold' ? 'review_down' : recommendation.band;
    if (recommendation.mode === 'metadata_only') recommendation.mode = 'internal_test';
    recommendation.reasons.push('Demand exists but paid conversion is still absent.');
  }

  if (currentPrice && activeCustomers >= 3 && paidRate >= 15 && mrr >= currentPrice * 2) {
    recommendation.band = recommendation.band === 'hold' ? 'test_raise' : recommendation.band;
    if (recommendation.mode === 'metadata_only') recommendation.mode = 'internal_test';
    recommendation.targetPrice = recommendation.targetPrice || currentPrice;
    recommendation.reasons.push('This product has real paid traction and may support a higher price test.');
    recommendation.confidence = recommendation.confidence === 'low' ? 'medium' : recommendation.confidence;
  }

  if (currentPrice && paidUsers > 0 && activationRate < 25) {
    recommendation.reasons.push('Activation is still weak, so pricing changes should wait until onboarding improves.');
  }

  if (portfolio && portfolio.action === 'kill') {
    recommendation.band = 'hold';
    recommendation.mode = 'metadata_only';
    recommendation.targetPrice = currentPrice || recommendation.targetPrice || null;
    recommendation.reasons.push('Portfolio allocation says kill, so no further pricing effort should be invested here.');
  } else if (portfolio && portfolio.action === 'pause') {
    recommendation.band = 'hold';
    recommendation.mode = 'metadata_only';
    recommendation.targetPrice = currentPrice || recommendation.targetPrice || null;
    recommendation.reasons.push('Portfolio allocation says pause, so pricing stays stable until the asset is reactivated.');
  } else if (portfolio && portfolio.action === 'rescue' && currentPrice > 0 && recommendation.band === 'hold') {
    recommendation.band = 'review_down';
    recommendation.mode = 'internal_test';
    recommendation.targetPrice = currentPrice;
    recommendation.reasons.push('Portfolio allocation says rescue, so pricing should be reviewed for conversion or packaging friction.');
    recommendation.confidence = recommendation.confidence === 'low' ? 'medium' : recommendation.confidence;
  } else if (portfolio && portfolio.action === 'scale' && recommendation.band === 'hold' && activeCustomers >= 3 && paidRate >= 10) {
    recommendation.band = 'test_raise';
    recommendation.mode = 'internal_test';
    recommendation.targetPrice = recommendation.targetPrice || currentPrice || null;
    recommendation.reasons.push('Portfolio allocation says scale, so a contained pricing upside test is reasonable if conversion stays healthy.');
    recommendation.confidence = recommendation.confidence === 'low' ? 'medium' : recommendation.confidence;
  }

  if (!recommendation.reasons.length) {
    recommendation.reasons.push('Current pricing looks directionally reasonable relative to today’s demand and revenue signal.');
  }

  recommendation.strategyNote = buildPricingStrategyNote(recommendation, {
    briefPricing,
    currentPrice,
    qualifiedLeads,
    activeCustomers,
    activationRate,
    paidRate
  });

  return recommendation;
}

function appendPricingHistory(existingBilling = {}, patch = {}) {
  const currentPrice = Number(existingBilling.monthlyPrice || 0);
  const nextPrice = Number(patch.monthlyPrice || 0);
  const history = Array.isArray(existingBilling.pricingHistory) ? existingBilling.pricingHistory.slice(-9) : [];

  if (!nextPrice || currentPrice === nextPrice) {
    return history;
  }

  history.push({
    at: new Date().toISOString(),
    fromPrice: currentPrice || null,
    toPrice: nextPrice,
    activeCustomersBefore: Number(existingBilling.activeSubscriptions || 0),
    activeMrrBefore: Number(existingBilling.activeMrr || 0),
    paymentFailuresBefore: Number(existingBilling.paymentFailures || 0),
    source: patch.source || existingBilling.source || 'unknown'
  });
  return history;
}

function buildPricingImpact(product, recommendation = null) {
  const billing = product.billing || {};
  const history = Array.isArray(billing.pricingHistory) ? billing.pricingHistory : [];
  const latest = history[history.length - 1];
  if (!latest) return null;

  const usage = product.usage || {};
  const lifecycle = product.lifecycle || {};
  const revenue = product.revenueSignal || {};
  const activeCustomersAfter = Number((lifecycle && lifecycle.active) || revenue.count || 0);
  const activeMrrAfter = Number(revenue.mrr || 0);
  const paymentFailuresAfter = Number(billing.paymentFailures || 0);
  const paidRateAfter = Number(usage.paidRate || 0);

  const deltaCustomers = activeCustomersAfter - Number(latest.activeCustomersBefore || 0);
  const deltaMrr = activeMrrAfter - Number(latest.activeMrrBefore || 0);
  const deltaFailures = paymentFailuresAfter - Number(latest.paymentFailuresBefore || 0);

  const highlights = [];
  if (deltaCustomers !== 0) highlights.push(`paid customers ${deltaCustomers > 0 ? 'up' : 'down'} by ${Math.abs(deltaCustomers)}`);
  if (deltaMrr !== 0) highlights.push(`MRR ${deltaMrr > 0 ? 'up' : 'down'} by $${Math.abs(Math.round(deltaMrr))}`);
  if (deltaFailures !== 0) highlights.push(`payment failures ${deltaFailures > 0 ? 'up' : 'down'} by ${Math.abs(deltaFailures)}`);
  if (highlights.length === 0) highlights.push('No measurable pricing movement yet');

  return {
    latest,
    before: {
      activeCustomers: Number(latest.activeCustomersBefore || 0),
      activeMrr: Number(latest.activeMrrBefore || 0),
      paymentFailures: Number(latest.paymentFailuresBefore || 0)
    },
    after: {
      activeCustomers: activeCustomersAfter,
      activeMrr: activeMrrAfter,
      paymentFailures: paymentFailuresAfter,
      paidRate: paidRateAfter
    },
    deltas: {
      activeCustomers: deltaCustomers,
      activeMrr: Math.round(deltaMrr * 100) / 100,
      paymentFailures: deltaFailures
    },
    recommendationBand: recommendation && recommendation.band ? recommendation.band : 'hold',
    highlights
  };
}

function buildPricingKpis(product, recommendation = null, impact = null) {
  const usage = product.usage || {};
  const lifecycle = product.lifecycle || {};
  const revenue = product.revenueSignal || {};
  const billing = product.billing || {};
  const briefPricing = product.briefPricing || null;
  const currentPrice = Number((recommendation && recommendation.currentPrice) || billing.monthlyPrice || 0);
  const targetPrice = Number((recommendation && recommendation.targetPrice) || 0);

  const kpis = [
    { label: 'qualified leads', value: Number(product.qualifiedLeads || 0) },
    { label: 'paid rate', value: `${Number(usage.paidRate || 0)}%` },
    { label: 'active paid', value: Number((lifecycle && lifecycle.active) || revenue.count || 0) },
    { label: 'MRR', value: `$${Math.round(Number(revenue.mrr || 0))}` },
    { label: 'payment failures', value: Number(billing.paymentFailures || 0) }
  ];

  if (briefPricing && briefPricing.range) {
    kpis.push({ label: 'research range', value: `$${briefPricing.range.low}-${briefPricing.range.high}` });
  }
  if (currentPrice > 0) {
    kpis.push({ label: 'current price', value: `$${currentPrice}/mo` });
  }
  if (targetPrice > 0 && targetPrice !== currentPrice) {
    kpis.push({ label: 'target price', value: `$${targetPrice}/mo` });
  }
  if (impact && impact.deltas) {
    const deltaMrr = Number(impact.deltas.activeMrr || 0);
    if (deltaMrr !== 0) {
      kpis.push({ label: 'MRR delta', value: `${deltaMrr > 0 ? '+' : ''}$${Math.round(deltaMrr)}` });
    }
  }

  return kpis.slice(0, 6);
}

function buildPricingIntelligence(products = []) {
  return products.map((product) => {
    const briefPricing = loadProductBriefPricing(product.date, product.slug);
    const enriched = { ...product, briefPricing };
    const recommendation = buildPricingRecommendation(enriched);
    const impact = buildPricingImpact(enriched, recommendation);
    return {
      slug: product.slug,
      date: product.date,
      name: product.name,
      briefPricing,
      recommendation,
      impact,
      kpis: buildPricingKpis(enriched, recommendation, impact)
    };
  });
}

module.exports = {
  appendPricingHistory,
  buildPricingIntelligence,
  buildPricingImpact,
  buildPricingRecommendation,
  loadProductBriefPricing
};
