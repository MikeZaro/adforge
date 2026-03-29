function round(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

function buildPortfolioDecision(product = {}) {
  const profitability = product.profitability || {};
  const usage = product.usage || {};
  const automationHealth = product.automationHealth || {};
  const growth = product.growth || {};
  const deployVerification = product.deployVerification || null;
  const deployVerificationResult = product.deployVerificationResult || null;
  const deployVerificationRun = product.deployVerificationRun || null;

  const activePaid = Number(product.revenueSignal && product.revenueSignal.count || 0);
  const mrr = Number(product.revenueSignal && product.revenueSignal.mrr || 0);
  const qualifiedLeads = Number(product.qualifiedLeads || 0);
  const activationRate = Number(usage.activationRate || 0);
  const repeatRate = Number(usage.repeatRate || 0);
  const paidRate = Number(usage.paidRate || 0);
  const contribution = Number(profitability.contribution || 0);
  const margin = Number(profitability.margin || 0);
  const profitabilityStatus = profitability.status || 'pre_revenue';
  const failedAutomation = Number(automationHealth.failed || 0);
  const deadLetterAutomation = Number(automationHealth.deadLetter || 0);
  const opsBurden = failedAutomation + (deadLetterAutomation * 2);
  const topChannelScore = Number(growth.topChannelScore || 0);
  const deployVerificationFailed = !!(deployVerificationResult && deployVerificationResult.status === 'failed');
  const deployVerificationWeak = !deployVerificationFailed && !!(
    deployVerificationRun &&
    Array.isArray(deployVerificationRun.evidence) &&
    deployVerificationRun.evidence.some((item) =>
      /failed:|html evidence was weak|spec keyword hits:\s*0\/|spec keyword hits:\s*1\//i.test(String(item || ''))
    )
  );

  let action = 'maintain';
  let priority = 50;
  let strategyNote = 'Keep this asset stable while gathering more signal.';
  const reasons = [];

  if (deployVerificationFailed && activePaid > 0) {
    action = 'rescue';
    priority = 94;
    strategyNote = 'Live deploy verification failed on a revenue-bearing asset. Rescue shipped product quality before scaling or monetization changes.';
    reasons.push('failed live deploy verification');
    reasons.push(`${activePaid} active paid users`);
  } else if (deployVerificationFailed) {
    action = 'pause';
    priority = 86;
    strategyNote = 'Live deploy verification failed. Pause scaling and repair the shipped product before spending more attention on growth.';
    reasons.push('failed live deploy verification');
  } else if (deployVerificationWeak && profitabilityStatus === 'contributing') {
    action = 'maintain';
    priority = 72;
    strategyNote = 'Revenue exists, but live verification still looks weak. Hold scaling until the shipped experience is more trustworthy.';
    reasons.push('weak live deploy verification');
  } else if (deployVerificationWeak) {
    action = 'rescue';
    priority = 76;
    strategyNote = 'Live verification found weak shipped behavior. Rescue product quality before treating this as a clean maintain/scale asset.';
    reasons.push('weak live deploy verification');
  } else if (profitabilityStatus === 'contributing' && margin >= 20 && repeatRate >= 30 && activationRate >= 30) {
    action = 'scale';
    priority = 92;
    strategyNote = 'This asset is contributing with healthy retention and can absorb more growth safely.';
    reasons.push(`positive contribution margin (${round(margin)}%)`);
    reasons.push(`repeat usage ${round(repeatRate)}%`);
  } else if (profitabilityStatus === 'subsidized' && activePaid > 0) {
    action = 'rescue';
    priority = 88;
    strategyNote = 'This asset has customers but is losing money after known costs, so it needs rescue work before more scaling.';
    reasons.push(`negative contribution (${round(contribution)})`);
    reasons.push(`${activePaid} active paid users`);
  } else if (profitabilityStatus === 'subsidized' && qualifiedLeads < 5 && activePaid === 0) {
    action = 'kill';
    priority = 82;
    strategyNote = 'This asset has weak demand and no real monetization signal, so it should stop consuming attention.';
    reasons.push('low demand');
    reasons.push('no active paid users');
  } else if (opsBurden >= 3) {
    action = 'pause';
    priority = 78;
    strategyNote = 'Operational instability is too high right now. Stabilize the asset before putting more traffic or iteration into it.';
    reasons.push(`${deadLetterAutomation} dead-letter automation item(s)`);
  } else if (profitabilityStatus === 'break_even' || (activationRate < 25 && qualifiedLeads >= 5) || (repeatRate < 20 && activePaid > 0)) {
    action = 'rescue';
    priority = 74;
    strategyNote = 'This asset has enough signal to matter, but monetization or retention still needs focused rescue work.';
    if (profitabilityStatus === 'break_even') reasons.push('near break-even');
    if (activationRate < 25 && qualifiedLeads >= 5) reasons.push(`activation only ${round(activationRate)}%`);
    if (repeatRate < 20 && activePaid > 0) reasons.push(`repeat only ${round(repeatRate)}%`);
  } else if (qualifiedLeads >= 5 || topChannelScore >= 10 || paidRate >= 5) {
    action = 'maintain';
    priority = 62;
    strategyNote = 'There is enough signal here to keep operating, but not enough proof yet to scale aggressively.';
    if (qualifiedLeads >= 5) reasons.push(`${qualifiedLeads} qualified leads`);
    if (topChannelScore >= 10) reasons.push(`channel score ${round(topChannelScore)}`);
    if (paidRate >= 5) reasons.push(`paid rate ${round(paidRate)}%`);
  } else {
    action = 'pause';
    priority = 56;
    strategyNote = 'Signal is still weak. Hold this asset in observation mode until demand or usage improves.';
    reasons.push('weak operating signal');
  }

  return {
    slug: product.slug || null,
    date: product.date || null,
    name: product.name || null,
    action,
    priority,
    strategyNote,
    reasons,
    metrics: {
      profitabilityStatus,
      contribution: round(contribution),
      margin: round(margin),
      activePaid,
      mrr: round(mrr),
      qualifiedLeads,
      activationRate: round(activationRate),
      repeatRate: round(repeatRate),
      paidRate: round(paidRate),
      opsBurden,
      topChannelScore: round(topChannelScore),
      deployVerificationFailed,
      deployVerificationWeak
    }
  };
}

function buildPortfolioAllocations(products = []) {
  return products
    .map((product) => buildPortfolioDecision(product))
    .sort((a, b) => Number(b.priority || 0) - Number(a.priority || 0));
}

module.exports = {
  buildPortfolioDecision,
  buildPortfolioAllocations
};
