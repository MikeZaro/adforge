const { loadChannelScores } = require('../pipeline/channelScoring');
const { loadMessageBank } = require('../pipeline/messageBank');
const { loadGrowthQueueState, } = require('./growthQueue');
const { loadCustomerOpsState } = require('./customerOpsQueue');
const { buildPortfolioDecision } = require('./portfolioAllocation');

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

function getLatestGrowthOutcome(growthState, slug) {
  return Object.values((growthState && growthState.actions) || {})
    .filter((task) => task && task.slug === slug && task.status === 'completed')
    .sort((a, b) => new Date(b.completedAt || b.updatedAt || 0).getTime() - new Date(a.completedAt || a.updatedAt || 0).getTime())[0] || null;
}

function buildGrowthKpis(action, topChannel, metrics) {
  const channelScore = topChannel ? Number(topChannel.score || 0) : 0;
  const conversion = topChannel ? Number(topChannel.conversionRate || 0) : 0;
  const engagement = topChannel ? Number(topChannel.engagementRate || 0) : 0;
  const activationRate = Number(metrics.activationRate || 0);
  const repeatRate = Number(metrics.repeatRate || 0);
  const paidRate = Number(metrics.paidRate || 0);
  const visitToSignup = Number(metrics.visitToSignup || 0);
  const qualifiedLeads = Number(metrics.qualifiedLeads || 0);

  const byAction = {
    scale: [
      { label: 'Top Channel Score', value: channelScore },
      { label: 'Activation Rate', value: `${activationRate}%` },
      { label: 'Paid Rate', value: `${paidRate}%` }
    ],
    test: [
      { label: 'Top Channel Score', value: channelScore },
      { label: 'Qualified Leads', value: qualifiedLeads },
      { label: 'Visit->Signup', value: `${visitToSignup}%` }
    ],
    fix_funnel_first: [
      { label: 'Visit->Signup', value: `${visitToSignup}%` },
      { label: 'Activation Rate', value: `${activationRate}%` },
      { label: 'Repeat Rate', value: `${repeatRate}%` }
    ],
    seed: [
      { label: 'Qualified Leads', value: qualifiedLeads },
      { label: 'Engagement', value: `${engagement}%` },
      { label: 'Conversion', value: `${conversion}%` }
    ],
    pause: [
      { label: 'Top Channel Score', value: channelScore },
      { label: 'Repeat Rate', value: `${repeatRate}%` },
      { label: 'Paid Rate', value: `${paidRate}%` }
    ]
  };

  return byAction[action] || byAction.test;
}

function getLatestPublicReplyOutcome(customerOpsState, slug) {
  return Object.values((customerOpsState && customerOpsState.actions) || {})
    .filter((task) =>
      task &&
      task.slug === slug &&
      task.status === 'completed' &&
      task.delivery &&
      task.delivery.mode === 'public_thread'
    )
    .sort((a, b) => new Date(b.completedAt || b.updatedAt || 0).getTime() - new Date(a.completedAt || a.updatedAt || 0).getTime())[0] || null;
}

function buildGrowthAction(product, channelScores, messageBank, growthState = { actions: {} }, customerOpsState = { actions: {} }) {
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
  const profitability = product.profitability || null;
  const portfolio = product.portfolio || buildPortfolioDecision(product);
  const latestOutcome = getLatestGrowthOutcome(growthState, product.slug);
  const latestPublicReply = getLatestPublicReplyOutcome(customerOpsState, product.slug);
  let switchedFrom = null;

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

  if (profitability && profitability.status === 'subsidized') {
    action = 'fix_funnel_first';
    recommendation = 'This product is still subsidized after known costs. Improve pricing, conversion, and retention before adding more traffic.';
    reasons.push(`negative contribution margin (${profitability.margin}%)`);
    priority = Math.max(priority, 88);
  } else if (profitability && profitability.status === 'break_even' && action === 'test') {
    action = 'fix_funnel_first';
    recommendation = 'This product is near break-even. Focus on funnel and pricing improvements before widening acquisition.';
    reasons.push('near break-even contribution');
    priority = Math.max(priority, 76);
  } else if (profitability && profitability.status === 'contributing' && action === 'fix_funnel_first' && activationRate >= 35) {
    action = 'scale';
    recommendation = topChannel
      ? `This product is contributing positively. Scale ${topChannel.platform} carefully while protecting conversion and retention.`
      : 'This product is contributing positively. Scale the best-performing acquisition path carefully.';
    reasons.push(`positive contribution margin (${profitability.margin}%)`);
    priority = Math.max(priority, 90);
  }

  if (portfolio && portfolio.action === 'kill') {
    action = 'pause';
    recommendation = 'This asset is marked for kill/stop-investing. Do not add more acquisition work unless portfolio strategy changes.';
    reasons.push('portfolio allocation says kill');
    priority = Math.max(priority, 95);
  } else if (portfolio && portfolio.action === 'pause') {
    action = 'pause';
    recommendation = 'Portfolio allocation says pause. Hold new growth work until the asset is healthier or strategically reactivated.';
    reasons.push('portfolio allocation says pause');
    priority = Math.max(priority, 85);
  } else if (portfolio && portfolio.action === 'rescue' && action === 'scale') {
    switchedFrom = switchedFrom || action;
    action = 'fix_funnel_first';
    recommendation = 'Portfolio allocation says rescue. Fix monetization, retention, or ops instability before scaling more traffic.';
    reasons.push('portfolio allocation says rescue');
    priority = Math.max(priority, 88);
  } else if (portfolio && portfolio.action === 'scale' && ['test', 'seed'].includes(action) && activationRate >= 30) {
    switchedFrom = switchedFrom || action;
    action = 'scale';
    recommendation = topChannel
      ? `Portfolio allocation says scale. Double down on ${topChannel.platform} while protecting contribution and retention.`
      : 'Portfolio allocation says scale. Double down on the best-performing acquisition path.';
    reasons.push('portfolio allocation says scale');
    priority = Math.max(priority, 92);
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

  if (latestOutcome && latestOutcome.executionResult) {
    const publishResult = latestOutcome.executionResult.publishResult || null;
    if (publishResult && publishResult.published) {
      reasons.push('recent growth task published live successfully');
      priority += 6;
      if (action === 'test') {
        recommendation = topChannel
          ? `A recent growth task published successfully. Stay on ${topChannel.platform} and compound what is already getting into market.`
          : 'A recent growth task published successfully. Compound that momentum before changing channels.';
      }
    } else if (publishResult && publishResult.reason) {
      reasons.push(`recent publish attempt stalled: ${String(publishResult.reason).replace(/_/g, ' ')}`);
      priority -= 4;
      if (action === 'scale') {
        switchedFrom = action;
        action = 'test';
        recommendation = 'Publishing friction blocked the last growth pass. Resolve channel/posting issues before scaling harder.';
      } else if (action === 'test') {
        switchedFrom = action;
        action = 'seed';
        recommendation = 'Recent publish attempts stalled. Fall back to a smaller seeding playbook until posting reliability or channel fit improves.';
      }
    } else if (latestOutcome.executionResult.mode === 'draft_content') {
      reasons.push('recent growth work only reached draft stage');
    }
  }

  if (latestOutcome && latestOutcome.executionResult && latestOutcome.executionResult.publishResult && latestOutcome.executionResult.publishResult.reason === 'preferred_platform_unavailable') {
    if (action !== 'fix_funnel_first') {
      switchedFrom = switchedFrom || action;
      action = 'test';
      recommendation = 'The preferred publishing path was unavailable. Test alternate channels before committing to the same growth playbook again.';
      reasons.push('switching to alternate-channel testing');
    }
  }

  if (latestPublicReply && latestPublicReply.publicReplyPosted) {
    reasons.push('recent public clarification was posted live');
    priority += 4;
    if (action === 'test') {
      recommendation = 'A recent public clarification is now live. Watch whether question/complaint pressure drops, then compound the strongest channel.';
    }
  } else if (latestPublicReply && latestPublicReply.delivery && latestPublicReply.delivery.reason === 'public_reply_pack_ready') {
    reasons.push('public clarification pack is ready but not posted yet');
    if (action === 'scale') {
      switchedFrom = switchedFrom || action;
      action = 'test';
      recommendation = 'A public clarification pack is ready but not yet posted. Publish it and watch community pressure before scaling harder.';
    }
  }

  const recommendedHooks = topHooksForPlatform(messageBank, topChannel && topChannel.platform, 2);
  const suggestedAngles = topAngles(messageBank, 2);
  const strategyNote = switchedFrom
    ? `Switched from ${String(switchedFrom).replace(/_/g, ' ')} to ${String(action).replace(/_/g, ' ')} because the last growth playbook stalled.`
    : (latestOutcome && latestOutcome.executionResult && latestOutcome.executionResult.publishResult && latestOutcome.executionResult.publishResult.published
      ? `The current ${String(action).replace(/_/g, ' ')} playbook is working in market and can be compounded.`
      : `The current ${String(action).replace(/_/g, ' ')} playbook remains the best operating hypothesis right now.`);

  return {
    slug: product.slug,
    date: product.date,
    productName: product.name,
    action,
    switchedFrom,
    priority,
    recommendation,
    strategyNote,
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
    kpis: buildGrowthKpis(action, topChannel, {
      signups,
      qualifiedLeads,
      activationRate,
      repeatRate,
      paidRate: conversionRate,
      visitToSignup
    }),
    latestOutcome: latestOutcome ? {
      status: latestOutcome.status || null,
      mode: latestOutcome.executionResult && latestOutcome.executionResult.mode || null,
      published: !!(latestOutcome.executionResult && latestOutcome.executionResult.publishResult && latestOutcome.executionResult.publishResult.published),
      publishReason: latestOutcome.executionResult && latestOutcome.executionResult.publishResult && latestOutcome.executionResult.publishResult.reason || null
    } : null,
    metrics: {
      signups,
      qualifiedLeads,
      activationRate,
      repeatRate,
      paidRate: conversionRate,
      visitToSignup,
      profitabilityStatus: profitability ? profitability.status : 'pre_revenue',
      contributionMargin: profitability ? profitability.margin : 0,
      contribution: profitability ? profitability.contribution : 0,
      portfolioAction: portfolio ? portfolio.action : 'maintain'
    }
  };
}

function buildGrowthQueue(products = []) {
  const channelScores = loadChannelScores();
  const messageBank = loadMessageBank();
  const growthState = loadGrowthQueueState();
  const customerOpsState = loadCustomerOpsState();

  return products
    .filter((product) => product && product.slug)
    .map((product) => buildGrowthAction(product, channelScores, messageBank, growthState, customerOpsState))
    .sort((a, b) => (b.priority || 0) - (a.priority || 0));
}

module.exports = {
  buildGrowthAction,
  buildGrowthQueue
};
