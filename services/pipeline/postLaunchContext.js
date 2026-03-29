const fs = require('fs');
const path = require('path');

const { BASE_DIR } = require('../../shared/config');
const { getFeedbackSummary } = require('../feedback/feedbackStore');
const { loadChannelScores } = require('./channelScoring');

function loadSupportRequestsForSlug(slug) {
  const supportDir = path.join(BASE_DIR, 'dashboard', 'support');
  if (!slug || !fs.existsSync(supportDir)) return [];
  try {
    return fs.readdirSync(supportDir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        try {
          return JSON.parse(fs.readFileSync(path.join(supportDir, name), 'utf8'));
        } catch (e) {
          return null;
        }
      })
      .filter((entry) => entry && entry.slug === slug);
  } catch (e) {
    return [];
  }
}

function loadCommunitySnapshot(slug, date) {
  if (!slug || !date) return { totalReplies: 0, flaggedReplies: 0, byFlag: {}, recentFlagged: [] };
  try {
    const file = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content', 'COMMUNITY.json');
    if (!fs.existsSync(file)) return { totalReplies: 0, flaggedReplies: 0, byFlag: {}, recentFlagged: [] };
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const entries = Array.isArray(data) ? data : [];
    const replies = entries.flatMap((entry) => Array.isArray(entry.replies) ? entry.replies : []);
    const flagged = replies.filter((reply) => Array.isArray(reply.flags) && reply.flags.length > 0);
    const byFlag = {};
    for (const reply of flagged) {
      for (const flag of reply.flags) {
        byFlag[flag] = (byFlag[flag] || 0) + 1;
      }
    }
    return {
      totalReplies: replies.length,
      flaggedReplies: flagged.length,
      byFlag,
      recentFlagged: flagged.slice(-4)
    };
  } catch (e) {
    return { totalReplies: 0, flaggedReplies: 0, byFlag: {}, recentFlagged: [] };
  }
}

function loadCompetitorSnapshot(slug, date) {
  if (!slug || !date) return null;
  try {
    const file = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'COMPETITOR-BRIEF.md');
    if (!fs.existsSync(file)) return null;
    const content = fs.readFileSync(file, 'utf8');
    const headings = content.split('\n')
      .filter((line) => line.startsWith('## ') && !line.includes('Differentiation Opportunities'))
      .map((line) => line.replace(/^##\s+/, '').trim());
    const mentionLines = content.split('\n').filter((line) => line.trim().startsWith('- [')).slice(0, 4);
    return {
      competitors: headings.slice(0, 4),
      mentionLines
    };
  } catch (e) {
    return null;
  }
}

function buildPostLaunchContext(dayState, slug, date = null) {
  const feedbackSummary = getFeedbackSummary(slug);
  const supportRequests = loadSupportRequestsForSlug(slug);
  const channelScores = loadChannelScores();
  const communitySnapshot = loadCommunitySnapshot(slug, date);
  const competitorSnapshot = loadCompetitorSnapshot(slug, date);
  const relatedChannels = (channelScores.channels || []).filter((channel) =>
    Array.isArray(channel.products) && channel.products.includes(slug)
  );
  const topChannels = relatedChannels
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, 3)
    .map((channel) => `- ${channel.platform} ${channel.contentType}: score ${channel.score}, conv ${channel.conversionRate}%`)
    .join('\n') || '- No meaningful channel traction yet';

  const unansweredSupport = supportRequests.filter((entry) => entry.status !== 'answered').length;
  const bugCount = (feedbackSummary.byCategory && ((feedbackSummary.byCategory.bug || 0) + (feedbackSummary.byCategory.error || 0))) || 0;
  const featureCount = (feedbackSummary.byCategory && (feedbackSummary.byCategory.feature_request || 0)) || 0;

  const blockers = [];
  if (unansweredSupport > 0) blockers.push(`${unansweredSupport} unanswered support requests`);
  if (bugCount > 0) blockers.push(`${bugCount} bug/error feedback items`);
  if (featureCount > 0) blockers.push(`${featureCount} feature requests`);
  if (relatedChannels.length === 0) blockers.push('weak distribution traction');
  const priorityRecommendation = dayState.iterate && dayState.iterate.priorityRecommendation
    ? dayState.iterate.priorityRecommendation
    : 'Monitor signals and improve the core experience based on real user friction.';
  const priorityReasons = dayState.iterate && Array.isArray(dayState.iterate.priorityReasons)
    ? dayState.iterate.priorityReasons
    : [];
  const priorityScore = dayState.iterate && typeof dayState.iterate.priorityScore === 'number'
    ? dayState.iterate.priorityScore
    : 0;
  const priorityActionClass = dayState.iterate && dayState.iterate.priorityActionClass
    ? dayState.iterate.priorityActionClass
    : 'core_experience';
  const actionGuidanceMap = {
    billing_recovery: 'Prefer fixes that reduce payment friction, clarify upgrade value, improve billing messaging, and make paid-state recovery obvious.',
    retention_recovery: 'Prefer fixes that help past-due or at-risk customers succeed again: reduce friction after login, clarify next steps, and stabilize the core paid workflow.',
    churn_prevention: 'Prefer fixes that address cancellation causes: weak onboarding, poor activation, unclear value, or frustrating repeat pain points.',
    revenue_protection: 'Prefer fixes that protect existing paying users before growth work: bugs in core workflows, broken premium actions, or confusing upgrade states.',
    retention_support: 'Prefer fixes that cut support load for existing users: clearer UX, better empty/error states, and answers to repeated customer confusion.',
    scale_paid_traction: 'Prefer fixes that improve conversion and retention on already-working demand paths before inventing new features.',
    pricing_optimization: 'Prefer changes that test stronger pricing, clearer packaging, plan differentiation, and higher-value upgrade messaging without harming conversion.',
    pricing_recovery: 'Prefer changes that reduce offer friction: simplify plans, improve pricing clarity, reduce sticker shock, and repair conversion before another price increase.',
    bug_fixing: 'Prefer production-visible bug fixes over polish or feature expansion.',
    support_clearance: 'Prefer changes that answer recurring questions in-product and reduce manual support burden.',
    launch_readiness: 'Prefer deployment, monetization, onboarding, and trust fixes that make the product truly shippable.',
    distribution_scaling: 'Prefer onboarding, landing-to-product continuity, and activation improvements that help convert incoming traffic better.',
    feature_delivery: 'Prefer the most repeated customer-requested improvement if it is feasible without destabilizing the product.',
    finish_launch: 'Prefer the smallest set of changes needed to make real demand monetizable and deployable.',
    onboarding_conversion: 'Prefer first-run experience, clarity, and activation improvements over backend expansion.',
    architecture_redesign: 'Prefer structural simplification over patch accumulation: redesign weak flows, collapse duplicated logic, and fix root architecture problems before more feature work.',
    core_experience: 'Prefer the fixes that most improve the core product experience for real users.'
  };
  const actionGuidance = actionGuidanceMap[priorityActionClass] || actionGuidanceMap.core_experience;

  return [
    '## POST-LAUNCH BUSINESS CONTEXT',
    `- Iteration priority score: ${priorityScore}/100`,
    `- Iteration theme: ${priorityActionClass.replace(/_/g, ' ')}`,
    `- Recommended action: ${priorityRecommendation}`,
    `- Theme guidance: ${actionGuidance}`,
    `- Why now: ${priorityReasons.length ? priorityReasons.join('; ') : 'baseline maintenance'}`,
    `- Qualified leads: ${dayState.monitor && dayState.monitor.qualifiedLeads || 0}`,
    `- Pilot interests: ${dayState.monitor && dayState.monitor.pilotInterests || 0}`,
    `- Feedback entries: ${feedbackSummary.total || 0}`,
    `- Unanswered support requests: ${unansweredSupport}`,
    `- Bug/error feedback: ${bugCount}`,
    `- Feature requests: ${featureCount}`,
    '',
    'Top channels:',
    topChannels,
    '',
    `Community pressure: ${communitySnapshot.flaggedReplies || 0} flagged replies from ${communitySnapshot.totalReplies || 0} total`,
    `Community signal mix: ${Object.entries(communitySnapshot.byFlag || {}).length ? Object.entries(communitySnapshot.byFlag).map(([flag, count]) => `${flag.replace(/_/g, ' ')} ${count}`).join('; ') : 'none yet'}`,
    `Recent community examples: ${communitySnapshot.recentFlagged && communitySnapshot.recentFlagged.length ? communitySnapshot.recentFlagged.map((reply) => `[${reply.platform}] ${reply.flags.join(', ')}: ${String(reply.text || '').replace(/\s+/g, ' ').trim().slice(0, 90)}`).join(' | ') : 'none'}`,
    `Competitor pressure: ${competitorSnapshot && competitorSnapshot.competitors ? competitorSnapshot.competitors.join(', ') : 'no competitor brief yet'}`,
    `Recent competitor mentions: ${competitorSnapshot && competitorSnapshot.mentionLines && competitorSnapshot.mentionLines.length ? competitorSnapshot.mentionLines.join(' | ') : 'none'}`,
    '',
    `Priority blockers: ${blockers.length ? blockers.join('; ') : 'none'}`
  ].join('\n');
}

function collectIterationThemeKpis(dayState, slug) {
  const feedbackSummary = getFeedbackSummary(slug);
  const supportRequests = loadSupportRequestsForSlug(slug);
  const unansweredSupport = supportRequests.filter((entry) => entry.status !== 'answered').length;
  const actionClass = dayState.iterate && dayState.iterate.priorityActionClass
    ? dayState.iterate.priorityActionClass
    : 'core_experience';
  const signups = dayState.monitor && dayState.monitor.signups || 0;
  const uniquePageViews = dayState.monitor && (dayState.monitor.uniquePageViews || dayState.monitor.pageViews) || 0;
  const repliesOrClicks = dayState.monitor && dayState.monitor.repliesOrClicks || 0;
  const qualifiedLeads = dayState.monitor && dayState.monitor.qualifiedLeads || 0;
  const pilotInterests = dayState.monitor && dayState.monitor.pilotInterests || 0;
  const bugCount = (feedbackSummary.byCategory && ((feedbackSummary.byCategory.bug || 0) + (feedbackSummary.byCategory.error || 0))) || 0;
  const featureCount = (feedbackSummary.byCategory && (feedbackSummary.byCategory.feature_request || 0)) || 0;
  const billing = dayState.billing || {};
  const conversionRate = uniquePageViews > 0 ? Number(((signups / uniquePageViews) * 100).toFixed(1)) : 0;
  const activationRate = signups > 0 ? Number(((repliesOrClicks / signups) * 100).toFixed(1)) : 0;
  const monthlyPrice = Number(billing.monthlyPrice || 0);
  const activePaid = Number(billing.activeSubscriptions || 0);
  const activeMrr = Number(billing.activeMrr || 0);
  const paidRate = signups > 0 ? Number(((activePaid / signups) * 100).toFixed(1)) : 0;

  return {
    actionClass,
    capturedAt: new Date().toISOString(),
    paymentFailures: Number(billing.paymentFailures || 0),
    activePaid,
    activeMrr,
    monthlyPrice,
    paidRate,
    lastSubscriptionStatus: String(billing.lastSubscriptionStatus || ''),
    unansweredSupport,
    bugCount,
    featureCount,
    qualifiedLeads,
    pilotInterests,
    signups,
    uniquePageViews,
    repliesOrClicks,
    conversionRate,
    activationRate
  };
}

function summarizeIterationImpact(beforeKpis, afterKpis) {
  if (!beforeKpis || !afterKpis) return null;
  const delta = (key) => Number((Number(afterKpis[key] || 0) - Number(beforeKpis[key] || 0)).toFixed(1));
  const summary = {
    actionClass: afterKpis.actionClass || beforeKpis.actionClass || 'core_experience',
    before: beforeKpis,
    after: afterKpis,
    deltas: {
      paymentFailures: delta('paymentFailures'),
      activePaid: delta('activePaid'),
      activeMrr: delta('activeMrr'),
      monthlyPrice: delta('monthlyPrice'),
      paidRate: delta('paidRate'),
      unansweredSupport: delta('unansweredSupport'),
      bugCount: delta('bugCount'),
      qualifiedLeads: delta('qualifiedLeads'),
      pilotInterests: delta('pilotInterests'),
      conversionRate: delta('conversionRate'),
      activationRate: delta('activationRate')
    }
  };

  const highlights = [];
  if (summary.deltas.paymentFailures < 0) highlights.push(`payment failures down ${Math.abs(summary.deltas.paymentFailures)}`);
  if (summary.deltas.unansweredSupport < 0) highlights.push(`support backlog down ${Math.abs(summary.deltas.unansweredSupport)}`);
  if (summary.deltas.bugCount < 0) highlights.push(`bug pressure down ${Math.abs(summary.deltas.bugCount)}`);
  if (summary.deltas.activePaid > 0) highlights.push(`active paid up ${summary.deltas.activePaid}`);
  if (summary.deltas.activeMrr > 0) highlights.push(`MRR up $${summary.deltas.activeMrr}`);
  if (summary.deltas.monthlyPrice !== 0) highlights.push(`price ${summary.deltas.monthlyPrice > 0 ? 'changed up' : 'changed down'} by $${Math.abs(summary.deltas.monthlyPrice)}`);
  if (summary.deltas.paidRate > 0) highlights.push(`paid rate up ${summary.deltas.paidRate} pts`);
  if (summary.deltas.paidRate < 0) highlights.push(`paid rate down ${Math.abs(summary.deltas.paidRate)} pts`);
  if (summary.deltas.conversionRate > 0) highlights.push(`conversion up ${summary.deltas.conversionRate} pts`);
  if (summary.deltas.activationRate > 0) highlights.push(`activation up ${summary.deltas.activationRate} pts`);
  if (summary.deltas.qualifiedLeads > 0) highlights.push(`qualified leads up ${summary.deltas.qualifiedLeads}`);
  summary.highlights = highlights;

  return summary;
}

module.exports = {
  buildPostLaunchContext,
  collectIterationThemeKpis,
  loadSupportRequestsForSlug,
  summarizeIterationImpact
};
