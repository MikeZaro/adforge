const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { loadPipelineState } = require('../pipeline/pipelineState');
const { aggregateLandingAnalytics } = require('./landingAnalytics');

/**
 * Run optimization analysis for all active product landing pages.
 * Generates OPTIMIZATION-REPORT.md per product with actionable insights.
 */
function runLandingOptimization() {
  const state = loadPipelineState();
  let optimized = 0;

  for (const [date, dayState] of Object.entries(state)) {
    if (!dayState.slug) continue;
    if (!dayState.landingPage || dayState.landingPage.status !== 'complete') continue;

    try {
      const analytics = aggregateLandingAnalytics(dayState.slug, date);
      if (analytics.totalPageviews < 5) continue; // Not enough data

      const report = generateOptimizationReport(analytics, dayState);
      const reportPath = path.join(BASE_DIR, 'products', `${date}-${dayState.slug}`, 'landing', 'OPTIMIZATION-REPORT.md');
      fs.writeFileSync(reportPath, report, 'utf8');
      optimized++;
    } catch (e) {
      console.error(`[landing-opt] Failed for ${date}/${dayState.slug}:`, e.message);
    }
  }

  if (optimized > 0) console.log(`[landing-opt] Generated reports for ${optimized} products`);
  return optimized;
}

function generateOptimizationReport(analytics, dayState) {
  const issues = [];
  const wins = [];

  // Conversion analysis
  if (analytics.conversionRate < 3) {
    issues.push(`Low conversion rate: ${analytics.conversionRate}% (target: 5%+)`);
  } else if (analytics.conversionRate >= 5) {
    wins.push(`Strong conversion rate: ${analytics.conversionRate}%`);
  }

  // Bounce rate
  if (analytics.bounceRate > 70) {
    issues.push(`High bounce rate: ${analytics.bounceRate}% — hero copy may not be resonating`);
  }

  // Scroll depth
  if (analytics.avgScrollDepth < 50) {
    issues.push(`Low scroll depth: avg ${analytics.avgScrollDepth}% — visitors aren't reaching the waitlist form`);
  }

  // Form funnel leaks
  if (analytics.formFunnel.viewedForm > 0 && analytics.formFunnel.submitted === 0) {
    issues.push(`Form viewed ${analytics.formFunnel.viewedForm}x but 0 submissions — form friction or weak CTA`);
  } else if (analytics.formFunnel.focusedInput > 0 && analytics.formFunnel.submitted === 0) {
    issues.push(`${analytics.formFunnel.focusedInput} users focused the email input but didn't submit — form abandonment`);
  }

  // Drop-off section
  if (analytics.topDropOffSection) {
    issues.push(`Biggest drop-off at "${analytics.topDropOffSection}" section (${analytics.topDropOffRate}% exit rate)`);
  }

  // Session duration
  if (analytics.avgDuration < 10) {
    issues.push(`Very short sessions: avg ${analytics.avgDuration}s — content may not be engaging`);
  } else if (analytics.avgDuration > 60) {
    wins.push(`Good engagement: avg ${analytics.avgDuration}s on page`);
  }

  // CTA analysis
  const ctaTotal = Object.values(analytics.ctaClicks).reduce((s, v) => s + v, 0);
  if (ctaTotal === 0 && analytics.totalPageviews > 10) {
    issues.push('Zero CTA clicks despite traffic — CTAs may not be visible or compelling');
  }

  let report = `# Landing Page Optimization Report\n`;
  report += `**Product:** ${dayState.topProduct || dayState.slug}\n`;
  report += `**Date:** ${analytics.date}\n`;
  report += `**Generated:** ${new Date().toISOString()}\n\n`;

  report += `## Key Metrics\n`;
  report += `| Metric | Value |\n|--------|-------|\n`;
  report += `| Pageviews | ${analytics.totalPageviews} |\n`;
  report += `| Unique Visitors | ${analytics.uniqueVisitors} |\n`;
  report += `| Signups | ${analytics.signups} |\n`;
  report += `| Conversion Rate | ${analytics.conversionRate}% |\n`;
  report += `| Bounce Rate | ${analytics.bounceRate}% |\n`;
  report += `| Avg Scroll Depth | ${analytics.avgScrollDepth}% |\n`;
  report += `| Avg Session Duration | ${analytics.avgDuration}s |\n\n`;

  report += `## Scroll Depth Distribution\n`;
  report += `| Depth | Visitors |\n|-------|----------|\n`;
  for (const [depth, count] of Object.entries(analytics.scrollDepthDistribution)) {
    report += `| ${depth}% | ${count} |\n`;
  }
  report += '\n';

  report += `## Form Funnel\n`;
  report += `| Step | Count |\n|------|-------|\n`;
  report += `| Viewed waitlist section | ${analytics.formFunnel.viewedForm} |\n`;
  report += `| Focused email input | ${analytics.formFunnel.focusedInput} |\n`;
  report += `| Submitted form | ${analytics.formFunnel.submitted} |\n\n`;

  if (wins.length > 0) {
    report += `## What's Working\n`;
    wins.forEach(w => { report += `- ${w}\n`; });
    report += '\n';
  }

  if (issues.length > 0) {
    report += `## Issues to Fix\n`;
    issues.forEach(i => { report += `- ${i}\n`; });
    report += '\n';

    report += `## Recommended Actions\n`;
    if (issues.some(i => i.includes('bounce rate'))) {
      report += `- Test a different headline (run A/B test on hero H1)\n`;
      report += `- Strengthen the hero subheadline with a more specific value prop\n`;
    }
    if (issues.some(i => i.includes('scroll depth'))) {
      report += `- Move the waitlist form higher on the page\n`;
      report += `- Add a sticky CTA that follows the user\n`;
      report += `- Shorten the problem section — get to solution faster\n`;
    }
    if (issues.some(i => i.includes('form'))) {
      report += `- Simplify the CTA text (test "Get Early Access" vs "Join Waitlist")\n`;
      report += `- Add stronger trust signals near the form\n`;
      report += `- Reduce form friction (just email, nothing else)\n`;
    }
    if (issues.some(i => i.includes('CTA clicks'))) {
      report += `- Make CTA buttons larger and more prominent\n`;
      report += `- Add contrast to CTA color\n`;
      report += `- Test urgency copy ("Only X spots left")\n`;
    }
  }

  return report;
}

/**
 * Get aggregate landing page insights across all products.
 * Used to inject into marketing agent prompt for new products.
 */
function getAggregateLandingInsights() {
  const state = loadPipelineState();
  const allAnalytics = [];

  for (const [date, dayState] of Object.entries(state)) {
    if (!dayState.slug || !dayState.landingPage || dayState.landingPage.status !== 'complete') continue;
    try {
      const analytics = aggregateLandingAnalytics(dayState.slug, date);
      if (analytics.totalPageviews >= 5) {
        allAnalytics.push(analytics);
      }
    } catch (e) { /* skip */ }
  }

  if (allAnalytics.length === 0) return '';

  // Compute averages
  const avgConversion = allAnalytics.reduce((s, a) => s + a.conversionRate, 0) / allAnalytics.length;
  const avgScroll = allAnalytics.reduce((s, a) => s + a.avgScrollDepth, 0) / allAnalytics.length;
  const avgDuration = allAnalytics.reduce((s, a) => s + a.avgDuration, 0) / allAnalytics.length;

  // Find top drop-off sections
  const dropoffs = {};
  for (const a of allAnalytics) {
    if (a.topDropOffSection) {
      dropoffs[a.topDropOffSection] = (dropoffs[a.topDropOffSection] || 0) + 1;
    }
  }
  const topDropoff = Object.entries(dropoffs).sort((a, b) => b[1] - a[1])[0];

  let intel = `LANDING PAGE INSIGHTS (from ${allAnalytics.length} products):\n`;
  intel += `- Avg conversion rate: ${avgConversion.toFixed(1)}%\n`;
  intel += `- Avg scroll depth: ${Math.round(avgScroll)}%\n`;
  intel += `- Avg session duration: ${Math.round(avgDuration)}s\n`;
  if (topDropoff) {
    intel += `- Most common drop-off section: "${topDropoff[0]}" — strengthen this section\n`;
  }

  return intel;
}

module.exports = { runLandingOptimization, getAggregateLandingInsights };
