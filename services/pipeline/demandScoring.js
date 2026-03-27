/**
 * Multi-signal demand scoring engine.
 * Replaces raw signup count with a weighted 0-100 score.
 */

const SOCIAL_DOMAINS = [
  'twitter.com', 'x.com', 't.co',
  'facebook.com', 'fb.com',
  'linkedin.com', 'lnkd.in',
  'reddit.com', 'instagram.com',
  'tiktok.com', 'youtube.com'
];

const SEARCH_DOMAINS = [
  'google.com', 'bing.com', 'duckduckgo.com',
  'yahoo.com', 'baidu.com', 'yandex.com'
];

function extractUtmParams(sourceUrl) {
  if (!sourceUrl) return {};
  try {
    const url = new URL(sourceUrl, 'http://localhost');
    return {
      utmSource: url.searchParams.get('utm_source') || null,
      utmMedium: url.searchParams.get('utm_medium') || null,
      utmCampaign: url.searchParams.get('utm_campaign') || null,
      utmContent: url.searchParams.get('utm_content') || null
    };
  } catch (e) {
    return {};
  }
}

function classifySource(sourceUrl) {
  if (!sourceUrl || sourceUrl === 'direct') return 'direct';

  const lower = sourceUrl.toLowerCase();
  const utm = extractUtmParams(sourceUrl);
  if (utm.utmMedium === 'social') return 'social';
  if (utm.utmMedium === 'email') return 'email';
  if (utm.utmMedium === 'referral') return 'referral';
  if (utm.utmMedium === 'paid' || utm.utmMedium === 'cpc' || utm.utmMedium === 'ppc') return 'paid';

  if (
    lower.includes('utm_medium=paid') ||
    lower.includes('utm_medium=cpc') ||
    lower.includes('utm_medium=ppc') ||
    lower.includes('gclid=')
  ) {
    return 'paid';
  }

  for (const domain of SOCIAL_DOMAINS) {
    if (lower.includes(domain)) return 'social';
  }

  for (const domain of SEARCH_DOMAINS) {
    if (lower.includes(domain)) return 'organic';
  }

  if (lower.startsWith('http')) return 'organic';
  return 'direct';
}

const SOURCE_WEIGHTS = {
  organic: 1.0,
  referral: 1.0,
  email: 0.9,
  direct: 0.8,
  social: 0.5,
  paid: 0.2
};

function computeSourceQualityScore(waitlistEntries) {
  if (!waitlistEntries || waitlistEntries.length === 0) return 0;

  let weightedSum = 0;
  for (const entry of waitlistEntries) {
    const type = entry.firstTouchSourceType || entry.sourceType || classifySource(entry.source);
    weightedSum += SOURCE_WEIGHTS[type] || 0.5;
  }

  return (weightedSum / waitlistEntries.length) * 15;
}

function computeLeadQualityScore(waitlistEntries) {
  if (!waitlistEntries || waitlistEntries.length === 0) return 0;

  const hot = waitlistEntries.filter(entry => entry.leadTier === 'hot').length;
  const warm = waitlistEntries.filter(entry => entry.leadTier === 'warm').length;
  const weightedRatio = ((hot * 1.0) + (warm * 0.5)) / waitlistEntries.length;
  return Math.min(weightedRatio, 1) * 10;
}

function computeQualifiedLeads(waitlistEntries) {
  return (waitlistEntries || []).filter(entry => entry.qualifiedLead).length;
}

function computeDemandScore(monitor, waitlistEntries) {
  const signups = monitor.signups || 0;
  const threshold = monitor.threshold || 50;
  const pageViews = monitor.uniquePageViews || monitor.pageViews || 0;
  const repliesOrClicks = monitor.repliesOrClicks || 0;
  const pilotInterests = monitor.pilotInterests || 0;
  const qualifiedLeads = monitor.qualifiedLeads || computeQualifiedLeads(waitlistEntries);

  const volume = Math.min(signups / threshold, 1) * 15;
  const sourceQuality = computeSourceQualityScore(waitlistEntries || []);
  const conversion = pageViews > 0 ? Math.min((signups / pageViews) / 0.2, 1) * 15 : 0;
  const replyRate = signups > 0 ? Math.min((repliesOrClicks / signups) / 0.5, 1) * 25 : 0;
  const pilotInterest = signups > 0 ? Math.min((pilotInterests / signups) / 0.3, 1) * 20 : 0;
  const leadQuality = computeLeadQualityScore(waitlistEntries || []) * 1.5;
  const feedbackCount = monitor.feedbackCount || 0;
  const feedbackBonus = Math.min(feedbackCount / 5, 1) * 5;

  const breakdown = {
    volume: Math.round(volume * 10) / 10,
    sourceQuality: Math.round(sourceQuality * 10) / 10,
    conversion: Math.round(conversion * 10) / 10,
    replyRate: Math.round(replyRate * 10) / 10,
    pilotInterest: Math.round(pilotInterest * 10) / 10,
    leadQuality: Math.round(leadQuality * 10) / 10,
    qualifiedLeads,
    feedbackEngagement: Math.round(feedbackBonus * 10) / 10
  };

  const total = Math.round(
    (
      breakdown.volume +
      breakdown.sourceQuality +
      breakdown.conversion +
      breakdown.replyRate +
      breakdown.pilotInterest +
      breakdown.leadQuality +
      breakdown.feedbackEngagement
    ) * 10
  ) / 10;

  return { total, breakdown };
}

function evaluateHardMinimums(monitor) {
  const signups = monitor.signups || 0;
  const pageViews = monitor.uniquePageViews || monitor.pageViews || 0;
  const repliesOrClicks = monitor.repliesOrClicks || 0;
  const pilotInterests = monitor.pilotInterests || 0;
  const qualifiedLeads = monitor.qualifiedLeads || 0;

  const minSignups = monitor.minSignups ?? 10;
  const minConversionRate = monitor.minConversionRate ?? 0.05;
  const minHighIntent = monitor.minHighIntentResponses ?? 3;
  const minQualifiedLeads = monitor.minQualifiedLeads ?? 2;

  const conversionRate = pageViews > 0 ? signups / pageViews : 0;
  const highIntentTotal = repliesOrClicks + pilotInterests;

  const checks = [
    {
      passed: signups >= minSignups,
      reason: `Signups: ${signups} (min: ${minSignups}) - ${signups >= minSignups ? 'PASS' : 'FAIL'}`
    },
    {
      passed: pageViews > 0 && conversionRate >= minConversionRate,
      reason: pageViews === 0
        ? 'Conversion rate: no page views yet - FAIL'
        : `Conversion rate: ${(conversionRate * 100).toFixed(1)}% (min: ${(minConversionRate * 100).toFixed(1)}%) - ${conversionRate >= minConversionRate ? 'PASS' : 'FAIL'}`
    },
    {
      passed: highIntentTotal >= minHighIntent,
      reason: `High-intent responses: ${highIntentTotal} (min: ${minHighIntent}) - ${highIntentTotal >= minHighIntent ? 'PASS' : 'FAIL'}`
    },
    {
      passed: qualifiedLeads >= minQualifiedLeads,
      reason: `Qualified leads: ${qualifiedLeads} (min: ${minQualifiedLeads}) - ${qualifiedLeads >= minQualifiedLeads ? 'PASS' : 'FAIL'}`
    }
  ];

  const passedCount = checks.filter(check => check.passed).length;
  const reasons = checks.map(check => check.reason);

  if (passedCount === checks.length) return { result: 'pass', reasons };
  if (passedCount > 0) return { result: 'review', reasons };
  return { result: 'fail', reasons };
}

module.exports = {
  classifySource,
  extractUtmParams,
  computeDemandScore,
  evaluateHardMinimums,
  computeQualifiedLeads
};
