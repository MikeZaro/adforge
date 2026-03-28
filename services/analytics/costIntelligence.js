const fs = require('fs');
const path = require('path');

const { BASE_DIR } = require('../../shared/config');
const { getMonthlyFactoryCostSnapshot } = require('./factoryCostTelemetry');

const PROXY_DB_PATH = path.join(BASE_DIR, 'services', 'proxy', 'data', 'proxy.db');

const COST_DEFAULTS = {
  renderStarterMonthly: 7,
  renderControlPlaneCount: 2,
  stripePercent: 0.029,
  stripeFixedPerSubscription: 0.30,
  braveSearchMonthlyEstimate: 5
};

function roundMoney(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

async function loadProxyUsageCostsByProduct() {
  if (!fs.existsSync(PROXY_DB_PATH)) {
    return { total: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 }, byProduct: {} };
  }

  let SQL;
  try {
    SQL = require('sql.js');
  } catch (e) {
    return { total: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 }, byProduct: {} };
  }

  try {
    const SQLLib = await SQL();
    const db = new SQLLib.Database(fs.readFileSync(PROXY_DB_PATH));
    const result = db.exec(`
      SELECT
        COALESCE(product, 'unknown') as product,
        COUNT(*) as calls,
        COALESCE(SUM(input_tokens), 0) as input_tokens,
        COALESCE(SUM(output_tokens), 0) as output_tokens,
        COALESCE(SUM(cost_usd), 0) as cost_usd
      FROM usage
      WHERE created_at > datetime('now', '-30 days')
      GROUP BY product
    `);

    const byProduct = {};
    let totals = { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };

    if (!result.length || !Array.isArray(result[0].values)) {
      return { total: totals, byProduct };
    }

    result[0].values.forEach(([product, calls, inputTokens, outputTokens, costUsd]) => {
      const row = {
        calls: Number(calls || 0),
        inputTokens: Number(inputTokens || 0),
        outputTokens: Number(outputTokens || 0),
        costUsd: roundMoney(costUsd || 0)
      };
      byProduct[product] = row;
      totals.calls += row.calls;
      totals.inputTokens += row.inputTokens;
      totals.outputTokens += row.outputTokens;
      totals.costUsd += row.costUsd;
    });

    totals.costUsd = roundMoney(totals.costUsd);
    return { total: totals, byProduct };
  } catch (e) {
    return { total: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 }, byProduct: {} };
  }
}

function buildAiAutomationEstimate(products, totals, queueState = {}) {
  const productCount = Number(totals.products || products.length || 0);
  const deployedCount = Number(totals.deployed || 0);
  const validatingCount = Number(totals.validating || 0);
  const buildingCount = Number(totals.building || 0);
  const growthCount = Number((queueState.growthQueue || []).length || 0);
  const customerOpsCount = Number((queueState.customerOpsQueue || []).length || 0);
  const pricingCount = Number((queueState.pricingIntelligence || []).length || 0);

  const low = 25 + (productCount * 4) + (deployedCount * 8);
  const mid = 60 + (productCount * 10) + (deployedCount * 20) + (validatingCount * 10) + (buildingCount * 15) + (growthCount * 2) + (customerOpsCount * 1.5) + (pricingCount * 1);
  const high = 150 + (productCount * 20) + (deployedCount * 50) + (validatingCount * 25) + (buildingCount * 35) + (growthCount * 5) + (customerOpsCount * 3) + (pricingCount * 2);

  return {
    low: roundMoney(low),
    mid: roundMoney(mid),
    high: roundMoney(high)
  };
}

function buildCostIntelligence(products, totals, options = {}) {
  const usageCosts = options.usageCosts || { total: { costUsd: 0 }, byProduct: {} };
  const factoryTelemetry = options.factoryTelemetry || getMonthlyFactoryCostSnapshot();
  const maxRenderDeploys = Number(options.maxRenderDeploys || 5);
  const config = { ...COST_DEFAULTS, ...(options.costDefaults || {}) };
  const deployedProducts = products.filter((product) => product.deployStatus === 'deployed');
  const aiEstimate = buildAiAutomationEstimate(products, totals, options.queueState || {});
  const controlPlaneMonthly = config.renderStarterMonthly * config.renderControlPlaneCount;
  const deployedHostingMonthly = deployedProducts.length * config.renderStarterMonthly;
  const maxDeploymentHostingMonthly = maxRenderDeploys * config.renderStarterMonthly;
  const infraMonthly = controlPlaneMonthly + deployedHostingMonthly;
  const externalRequestCount = Number(factoryTelemetry.externalRequests && factoryTelemetry.externalRequests.total || 0);
  const searchMonthlyEstimate = externalRequestCount > 0
    ? roundMoney(Math.max(config.braveSearchMonthlyEstimate, (externalRequestCount / 1000) * 5))
    : config.braveSearchMonthlyEstimate;
  const stripeFeeMonthlyEstimate = roundMoney(
    (Number(totals.revenue && totals.revenue.mrr || 0) * config.stripePercent)
    + (Number(totals.revenue && totals.revenue.count || 0) * config.stripeFixedPerSubscription)
  );
  const stripeFeeActualLatest = roundMoney(totals.latestStripeFees || 0);
  const stripeGrossActualLatest = roundMoney(totals.latestGrossRevenue || 0);
  const stripeNetActualLatest = roundMoney(totals.latestNetRevenue || 0);
  const aiActualMonthly = roundMoney(usageCosts.total && usageCosts.total.costUsd || 0);
  const factoryAgentEstimatedMonthly = roundMoney(factoryTelemetry.agentRuns && factoryTelemetry.agentRuns.totalCostUsd || 0);

  const byProduct = products.map((product) => {
    const usage = usageCosts.byProduct[product.slug] || usageCosts.byProduct[product.slug || ''] || usageCosts.byProduct.unknown || null;
    const hostingMonthly = product.deployStatus === 'deployed' ? config.renderStarterMonthly : 0;
    const stripeFees = roundMoney(
      Number(product.revenueSignal && product.revenueSignal.latestFees || 0)
      || (
        (Number(product.revenueSignal && product.revenueSignal.mrr || 0) * config.stripePercent)
        + (Number(product.revenueSignal && product.revenueSignal.count || 0) * config.stripeFixedPerSubscription)
      )
    );
    const aiKnown = roundMoney(usage && usage.costUsd || 0);
    const grossRevenue = roundMoney(
      Number(product.revenueSignal && (
        product.revenueSignal.latestGross
        || product.revenueSignal.mrr
      ) || 0)
    );
    const netRevenue = roundMoney(
      Number(product.revenueSignal && (
        product.revenueSignal.latestNet
        || (grossRevenue - stripeFees)
      ) || 0)
    );
    const netAfterKnownCosts = roundMoney(
      netRevenue
      - hostingMonthly
      - aiKnown
    );
    const contributionMargin = grossRevenue > 0
      ? roundMoney((netAfterKnownCosts / grossRevenue) * 100)
      : 0;
    const profitabilityStatus =
      grossRevenue <= 0 ? 'pre_revenue'
      : netAfterKnownCosts > 0 ? 'contributing'
      : netAfterKnownCosts === 0 ? 'break_even'
      : 'subsidized';

    return {
      date: product.date,
      slug: product.slug,
      name: product.name,
      deployStatus: product.deployStatus,
      subscriptions: Number(product.revenueSignal && product.revenueSignal.count || 0),
      mrr: roundMoney(product.revenueSignal && product.revenueSignal.mrr || 0),
      grossRevenue,
      netRevenue,
      hostingMonthly,
      aiActualMonthly: aiKnown,
      aiCalls30d: usage ? Number(usage.calls || 0) : 0,
      stripeFeeMonthlyEstimate: stripeFees,
      netAfterKnownCosts,
      contributionMargin,
      profitabilityStatus
    };
  });

  return {
    assumptions: {
      renderStarterMonthly: config.renderStarterMonthly,
      controlPlaneServices: config.renderControlPlaneCount,
      maxRenderDeploys,
      stripePercent: config.stripePercent,
      stripeFixedPerSubscription: config.stripeFixedPerSubscription,
      braveSearchMonthlyEstimate: config.braveSearchMonthlyEstimate
    },
    totals: {
      infraMonthly: roundMoney(infraMonthly),
      controlPlaneMonthly: roundMoney(controlPlaneMonthly),
      deployedHostingMonthly: roundMoney(deployedHostingMonthly),
      maxDeploymentHostingMonthly: roundMoney(maxDeploymentHostingMonthly),
      aiActualMonthly,
      factoryAgentEstimatedMonthly,
      aiEstimatedLow: aiEstimate.low,
      aiEstimatedMid: aiEstimate.mid,
      aiEstimatedHigh: aiEstimate.high,
      externalRequestCount,
      searchMonthlyEstimate: roundMoney(searchMonthlyEstimate),
      stripeGrossActualLatest,
      stripeFeeActualLatest,
      stripeNetActualLatest,
      stripeFeeMonthlyEstimate,
      netContributionMonthly: roundMoney(byProduct.reduce((sum, item) => sum + Number(item.netAfterKnownCosts || 0), 0)),
      totalKnownMonthly: roundMoney(infraMonthly + aiActualMonthly + factoryAgentEstimatedMonthly + searchMonthlyEstimate + stripeFeeMonthlyEstimate),
      totalEstimatedLow: roundMoney(infraMonthly + Math.max(aiEstimate.low, factoryAgentEstimatedMonthly) + aiActualMonthly + searchMonthlyEstimate + stripeFeeMonthlyEstimate),
      totalEstimatedMid: roundMoney(infraMonthly + Math.max(aiEstimate.mid, factoryAgentEstimatedMonthly) + aiActualMonthly + searchMonthlyEstimate + stripeFeeMonthlyEstimate),
      totalEstimatedHigh: roundMoney(infraMonthly + Math.max(aiEstimate.high, factoryAgentEstimatedMonthly) + aiActualMonthly + searchMonthlyEstimate + stripeFeeMonthlyEstimate)
    },
    telemetry: factoryTelemetry,
    byProduct,
    notes: [
      'Infra assumes Render Starter pricing for dashboard, worker, and each deployed product.',
      'AI actuals come from recorded proxy usage over the last 30 days; factory-agent automation is estimated from agent spawn telemetry and model-rate assumptions.',
      'External API/search cost uses recorded trend/API request counts where available and falls back to a small monthly estimate.',
      stripeFeeActualLatest > 0
        ? 'Stripe fee/net figures use the latest expanded invoice balance transaction where Stripe exposed it, with estimates filling remaining gaps.'
        : 'Stripe fees are estimated from current subscription count and MRR, not reconciled payout data.'
    ]
  };
}

module.exports = {
  loadProxyUsageCostsByProduct,
  buildCostIntelligence
};
