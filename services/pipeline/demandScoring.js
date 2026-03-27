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
  } catch (e) { return {}; }
}

function classifySource(sourceUrl) {
  if (!sourceUrl || sourceUrl === 'direct') return 'direct';

  const lower = sourceUrl.toLowerCase();

  // Check UTM medium first for explicit classification
  const utm = extractUtmParams(sourceUrl);
  if (utm.utmMedium === 'social') return 'social';
  if (utm.utmMedium === 'paid' || utm.utmMedium === 'cpc' || utm.utmMedium === 'ppc') return 'paid';

  // Check for paid indicators
  if (lower.includes('utm_medium=paid') || lower.includes('utm_medium=cpc') ||
      lower.includes('utm_medium=ppc') || lower.includes('gclid=')) {
    return 'paid';
  }

  // Check for social domains
  for (const domain of SOCIAL_DOMAINS) {
    if (lower.includes(domain)) return 'social';
  }

  // Check for search engines (organic)
  for (const domain of SEARCH_DOMAINS) {
    if (lower.includes(domain)) return 'organic';
  }

  // If it has a referer but isn't social/search/paid, treat as organic
  if (lower.startsWith('http')) return 'organic';

  return 'direct';
}

const SOURCE_WEIGHTS = { organic: 1.0, direct: 1.0, social: 0.5, paid: 0.2 };

function computeSourceQualityScore(waitlistEntries) {
  if (!waitlistEntries || waitlistEntries.length === 0) return 0;

  let weightedSum = 0;
  for (const entry of waitlistEntries) {
    const type = entry.sourceType || classifySource(entry.source);
    weightedSum += SOURCE_WEIGHTS[type] || 0.5;
  }

  return (weightedSum / waitlistEntries.length) * 15;
}

function computeDemandScore(monitor, waitlistEntries) {
  const signups = monitor.signups || 0;
  const threshold = monitor.threshold || 50;
  const pageViews = monitor.pageViews || 0;
  const repliesOrClicks = monitor.repliesOrClicks || 0;
  const pilotInterests = monitor.pilotInterests || 0;
  const bookedCalls = monitor.bookedCalls || 0;

  // 1. Volume (15 pts)
  const volume = Math.min(signups / threshold, 1) * 15;

  // 2. Source quality (15 pts)
  const sourceQuality = computeSourceQualityScore(waitlistEntries || []);

  // 3. Conversion rate (15 pts) — 20% conversion = perfect
  const conversion = pageViews > 0
    ? Math.min((signups / pageViews) / 0.20, 1) * 15
    : 0;

  // 4. Reply/click rate (20 pts) — 50% reply rate = perfect
  const replyRate = signups > 0
    ? Math.min((repliesOrClicks / signups) / 0.50, 1) * 20
    : 0;

  // 5. Pilot interest (15 pts) — 30% expressing interest = perfect
  const pilotInterest = signups > 0
    ? Math.min((pilotInterests / signups) / 0.30, 1) * 15
    : 0;

  // 6. Booked calls (20 pts) — 3 calls = perfect
  const calls = Math.min(bookedCalls / 3, 1) * 20;

  // 7. User feedback engagement (bonus: up to 5 pts)
  const feedbackCount = monitor.feedbackCount || 0;
  const feedbackBonus = Math.min(feedbackCount / 5, 1) * 5;

  const breakdown = {
    volume: Math.round(volume * 10) / 10,
    sourceQuality: Math.round(sourceQuality * 10) / 10,
    conversion: Math.round(conversion * 10) / 10,
    replyRate: Math.round(replyRate * 10) / 10,
    pilotInterest: Math.round(pilotInterest * 10) / 10,
    bookedCalls: Math.round(calls * 10) / 10,
    feedbackEngagement: Math.round(feedbackBonus * 10) / 10
  };

  const total = Math.round(
    (breakdown.volume + breakdown.sourceQuality + breakdown.conversion +
     breakdown.replyRate + breakdown.pilotInterest + breakdown.bookedCalls +
     breakdown.feedbackEngagement) * 10
  ) / 10;

  return { total, breakdown };
}

function evaluateHardMinimums(monitor) {
  const signups = monitor.signups || 0;
  const pageViews = monitor.pageViews || 0;
  const repliesOrClicks = monitor.repliesOrClicks || 0;
  const pilotInterests = monitor.pilotInterests || 0;
  const bookedCalls = monitor.bookedCalls || 0;

  const minSignups = monitor.minSignups ?? 10;
  const minConversionRate = monitor.minConversionRate ?? 0.05;
  const minHighIntent = monitor.minHighIntentResponses ?? 3;

  const conversionRate = pageViews > 0 ? signups / pageViews : 0;
  const highIntentTotal = repliesOrClicks + pilotInterests + bookedCalls;

  const checks = [
    {
      passed: signups >= minSignups,
      reason: `Signups: ${signups} (min: ${minSignups}) — ${signups >= minSignups ? 'PASS' : 'FAIL'}`
    },
    {
      passed: pageViews > 0 && conversionRate >= minConversionRate,
      reason: pageViews === 0
        ? 'Conversion rate: no page views yet — FAIL'
        : `Conversion rate: ${(conversionRate * 100).toFixed(1)}% (min: ${(minConversionRate * 100).toFixed(1)}%) — ${conversionRate >= minConversionRate ? 'PASS' : 'FAIL'}`
    },
    {
      passed: highIntentTotal >= minHighIntent,
      reason: `High-intent responses: ${highIntentTotal} (min: ${minHighIntent}) — ${highIntentTotal >= minHighIntent ? 'PASS' : 'FAIL'}`
    }
  ];

  const passedCount = checks.filter(c => c.passed).length;
  const reasons = checks.map(c => c.reason);

  if (passedCount === checks.length) {
    return { result: 'pass', reasons };
  } else if (passedCount > 0) {
    return { result: 'review', reasons };
  } else {
    return { result: 'fail', reasons };
  }
}

module.exports = { classifySource, extractUtmParams, computeDemandScore, evaluateHardMinimums };
