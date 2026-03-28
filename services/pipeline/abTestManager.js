const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');

const AB_TESTS_FILE = path.join(BASE_DIR, 'knowledge', 'ab-tests.json');

function loadTests() {
  if (fs.existsSync(AB_TESTS_FILE)) {
    try { return JSON.parse(fs.readFileSync(AB_TESTS_FILE, 'utf8')); } catch (e) { /* ignore */ }
  }
  return [];
}

function saveTests(tests) {
  const dir = path.dirname(AB_TESTS_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(AB_TESTS_FILE, JSON.stringify(tests, null, 2), 'utf8');
}

/**
 * Create an A/B test.
 * @param {string} slug - Product slug
 * @param {string} variable - What's being tested: 'hook', 'cta', 'angle', 'timing'
 * @param {string[]} variants - The variant names (e.g., ['question hook', 'stat hook', 'story hook'])
 */
function createTest(slug, variable, variants) {
  const tests = loadTests();
  const testId = `${slug}-${variable}-${Date.now()}`;

  tests.push({
    id: testId,
    slug,
    variable,
    variants: variants.map(v => ({
      name: v,
      results: [] // { engagement, impressions, conversions, postedAt }
    })),
    status: 'active',
    createdAt: new Date().toISOString(),
    winner: null
  });

  saveTests(tests);
  return testId;
}

/**
 * Get which variant to use for the next post.
 * Uses round-robin with preference for variants with fewer data points.
 */
function assignVariant(testId) {
  const tests = loadTests();
  const test = tests.find(t => t.id === testId);
  if (!test || test.status !== 'active') return null;

  // Find variant with fewest results
  const sorted = [...test.variants].sort((a, b) => a.results.length - b.results.length);
  return sorted[0].name;
}

/**
 * Record engagement outcome for a variant.
 */
function recordResult(testId, variantName, metrics) {
  const tests = loadTests();
  const test = tests.find(t => t.id === testId);
  if (!test) return false;

  const variant = test.variants.find(v => v.name === variantName);
  if (!variant) return false;

  variant.results.push({
    engagement: metrics.engagement || 0,
    impressions: metrics.impressions || 0,
    conversions: metrics.conversions || 0,
    engagementRate: metrics.impressions > 0 ? metrics.engagement / metrics.impressions : 0,
    postedAt: new Date().toISOString()
  });

  saveTests(tests);
  return true;
}

/**
 * Evaluate a test. Requires 3+ results per variant.
 * Declares winner by average engagement rate.
 */
function evaluateTest(testId) {
  const tests = loadTests();
  const test = tests.find(t => t.id === testId);
  if (!test || test.status !== 'active') return null;

  // Check if we have enough data
  const allHaveEnough = test.variants.every(v => v.results.length >= 3);
  if (!allHaveEnough) return { status: 'insufficient_data', test };

  // Compute average engagement rate per variant
  const variantStats = test.variants.map(v => {
    const avgEngRate = v.results.length > 0
      ? v.results.reduce((sum, r) => sum + r.engagementRate, 0) / v.results.length
      : 0;
    const totalConversions = v.results.reduce((sum, r) => sum + r.conversions, 0);
    return { name: v.name, avgEngRate, totalConversions, dataPoints: v.results.length };
  });

  variantStats.sort((a, b) => b.avgEngRate - a.avgEngRate);
  const winner = variantStats[0];

  // Check if winner is meaningfully better (at least 20% higher engagement)
  const runnerUp = variantStats[1];
  const isClear = !runnerUp || winner.avgEngRate > runnerUp.avgEngRate * 1.2;

  if (isClear) {
    test.winner = winner.name;
    test.status = 'completed';
    test.completedAt = new Date().toISOString();
    test.results = variantStats;
    saveTests(tests);
  }

  return { status: isClear ? 'winner_declared' : 'no_clear_winner', winner: winner.name, stats: variantStats };
}

/**
 * Get active tests for a product.
 */
function getActiveTests(slug) {
  const tests = loadTests();
  return tests.filter(t => t.slug === slug && t.status === 'active');
}

/**
 * Format active A/B test info for injection into content agent prompts.
 */
function getABTestIntelligence(slug) {
  const active = getActiveTests(slug);
  if (active.length === 0) return '';

  const lines = ['ACTIVE A/B TESTS:'];

  for (const test of active) {
    const variantInfo = test.variants.map(v => {
      if (v.results.length === 0) return `"${v.name}" (no data yet)`;
      const avgEng = v.results.reduce((s, r) => s + r.engagementRate, 0) / v.results.length;
      return `"${v.name}" (${(avgEng * 100).toFixed(1)}% eng, ${v.results.length} posts)`;
    }).join(' vs ');

    lines.push(`- Test: "${test.variable}" — ${variantInfo}`);

    // Suggest what to do next
    const leastTested = [...test.variants].sort((a, b) => a.results.length - b.results.length)[0];
    if (leastTested.results.length < 3) {
      lines.push(`  → Test "${leastTested.name}" in your next ${test.variable}-style post (needs more data)`);
    }
  }

  return lines.join('\n');
}

/**
 * Evaluate all active tests and close any with sufficient data.
 */
function evaluateAllTests() {
  const tests = loadTests();
  const activeTests = tests.filter(t => t.status === 'active');

  for (const test of activeTests) {
    const result = evaluateTest(test.id);
    if (result && result.status === 'winner_declared') {
      console.log(`[ab-test] Test "${test.variable}" for ${test.slug}: winner is "${result.winner}"`);
    }
  }
}

function getCompletedTestsForSlug(slug) {
  const tests = loadTests();
  return tests.filter(t => t.slug === slug && t.status === 'completed' && t.winner);
}

function getTestResultsSummary(slug) {
  const completed = getCompletedTestsForSlug(slug);
  if (completed.length === 0) return '';

  let text = 'A/B TEST RESULTS:\n';
  for (const t of completed) {
    text += `- ${t.variable}: Winner is "${t.winner}"`;
    if (t.results) {
      const winStats = t.results.find(r => r.name === t.winner);
      if (winStats) text += ` (${(winStats.avgEngRate * 100).toFixed(1)}% eng)`;
    }
    text += '\n';
  }
  return text;
}

module.exports = {
  createTest,
  assignVariant,
  recordResult,
  evaluateTest,
  getActiveTests,
  getABTestIntelligence,
  evaluateAllTests,
  getCompletedTestsForSlug,
  getTestResultsSummary
};
