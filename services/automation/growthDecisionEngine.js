const { loadChannelScores } = require('../pipeline/channelScoring');
const { loadMessageBank } = require('../pipeline/messageBank');

function round(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

function topHooksForPlatform(bank, platform, limit = 2) {
  return (bank.hooks || [])
    .filter((hook) => !platform || hook.platform === platform)
    .slice(0, limit)
    .map((hook) => hook.text);
}

function topAngles(bank, limit = 2) {
  return (bank.angles || []).slice(0, limit).map((angle) => angle.type);
}

function buildGrowthAction(product, channelScores, messageBank) {
  const relatedChannels = (channelScores.channels || [])
    .filter((channel) => Array.isArray(channel.products) && channel.products.includes(product.slug))
    .sort((a, b) => (b.score || 0) - (a.score || 0));

  const topChannel = relatedChannels[0] || null;
  const bestScore = topChannel ? Number(topChannel.score || 0) : 0;
  const conversionRate = Number(product.usage && product.usage.paidRate || 0);
  const activationRate = Number(product.usage && product.usage.activationRate || 0);
  const repeatRate = Number(product.usage && product.usage.repeatRate || 0);
  const qualifiedLeads = Number(product.qualifiedLeads || 0);
  const signups = Number(product.signups || 0);
  const uniqueViews = Number(product.monitor && product.monitor.uniquePageViews || 0);
  const visitToSignup = uniqueViews > 0 ? round((signups / uniqueViews) * 100) : 0;

  let action = 'test';
  let recommendation = 'Run a fresh channel and message test to learn what moves qualified demand.';
  let reasons = [];
  let priority = 40;

  if (!product.slug || signups === 0) {
    action = 'seed';
    recommendation = 'Seed initial distribution on one or two channels before making scaling decisions.';
    reasons = ['no meaningful signup volume yet'];
    priority = 35;
  } else if (bestScore >= 18 && activationRate >= 35) {
    action = 'scale';
    recommendation = `Double down on ${topChannel.platform} ${topChannel.contentType} content and reuse the best-performing message pattern.`;
    reasons = [`${topChannel.platform} is the strongest current channel`, `activation is holding at ${activationRate}%`];
    priority = 80 + Math.min(bestScore, 20);
  } else if (bestScore >= 12 && activationRate < 35) {
    action = 'fix_funnel_first';
    recommendation = `Pause aggressive distribution scaling and improve activation before pushing more ${topChannel.platform} traffic.`;
    reasons = [`${topChannel.platform} can bring traffic`, `activation is only ${activationRate}%`];
    priority = 78;
  } else if (bestScore < 8 && qualifiedLeads >= 5) {
    action = 'test';
    recommendation = 'Keep demand alive, but test new hooks and angles because channel traction is still weak.';
    reasons = ['qualified demand exists', 'channel performance is still weak'];
    priority = 68;
  } else if (visitToSignup < 8 && signups > 0) {
    action = 'fix_funnel_first';
    recommendation = 'Improve the landing-to-signup path before putting more effort into distribution.';
    reasons = [`visitor-to-signup conversion is ${visitToSignup}%`, 'funnel friction is limiting growth'];
    priority = 72;
  } else {
    action = 'test';
    recommendation = 'Run structured message and channel tests to find a stronger acquisition path.';
    reasons = ['no clear scale winner yet'];
    priority = 55;
  }

  if (repeatRate < 25 && action === 'scale') {
    action = 'fix_funnel_first';
    recommendation = `Hold off on scaling ${topChannel.platform} until repeat usage improves.`;
    reasons.push(`repeat usage is only ${repeatRate}%`);
    priority = Math.max(priority, 82);
  }

  if (conversionRate >= 10 && action === 'test') {
    action = 'scale';
    recommendation = topChannel
      ? `Paid conversion is healthy. Scale ${topChannel.platform} and keep the strongest offer visible.`
      : 'Paid conversion is healthy. Scale acquisition on the best-available channels.';
    reasons.push(`paid conversion is ${conversionRate}%`);
    priority = Math.max(priority, 84);
  }

  const recommendedHooks = topHooksForPlatform(messageBank, topChannel && topChannel.platform, 2);
  const suggestedAngles = topAngles(messageBank, 2);

  return {
    slug: product.slug,
    date: product.date,
    productName: product.name,
    action,
    priority,
    recommendation,
    reasons,
    topChannel: topChannel ? {
      platform: topChannel.platform,
      contentType: topChannel.contentType,
      score: topChannel.score,
      conversionRate: topChannel.conversionRate,
      engagementRate: topChannel.engagementRate
    } : null,
    suggestedHooks: recommendedHooks,
    suggestedAngles,
    metrics: {
      signups,
      qualifiedLeads,
      activationRate,
      repeatRate,
      paidRate: conversionRate,
      visitToSignup
    }
  };
}

function buildGrowthQueue(products = []) {
  const channelScores = loadChannelScores();
  const messageBank = loadMessageBank();

  return products
    .filter((product) => product && product.slug)
    .map((product) => buildGrowthAction(product, channelScores, messageBank))
    .sort((a, b) => (b.priority || 0) - (a.priority || 0));
}

module.exports = {
  buildGrowthAction,
  buildGrowthQueue
};
