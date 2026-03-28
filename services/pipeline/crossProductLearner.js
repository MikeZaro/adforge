/**
 * Cross-Product Learning Store — Records iteration outcomes and surfaces
 * patterns that worked across products for reuse.
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');

const PATTERNS_FILE = path.join(BASE_DIR, 'knowledge', 'iteration-patterns.json');

function loadPatterns() {
  try {
    if (fs.existsSync(PATTERNS_FILE)) return JSON.parse(fs.readFileSync(PATTERNS_FILE, 'utf8'));
  } catch (e) { /* ignore */ }
  return { patterns: [], updatedAt: null };
}

function savePatterns(data) {
  const dir = path.dirname(PATTERNS_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  data.updatedAt = new Date().toISOString();
  fs.writeFileSync(PATTERNS_FILE, JSON.stringify(data, null, 2), 'utf8');
}

/**
 * Classify improvement type by keyword matching.
 */
function classifyImprovementType(text) {
  const lower = (text || '').toLowerCase();
  if (/\bbug\b|crash|error|fix|broken|fail/i.test(lower)) return 'bug_fix';
  if (/convert|funnel|cta|signup|waitlist|bounce/i.test(lower)) return 'conversion_optimization';
  if (/ux|ui|layout|nav|design|responsive|mobile|label|form|input|spinner|loading|theme/i.test(lower)) return 'ux_enhancement';
  if (/headline|copy|message|text|wording/i.test(lower)) return 'copy_improvement';
  if (/perf|speed|fast|slow|optim|cache|load time/i.test(lower)) return 'performance_improvement';
  if (/feature|add|new.*endpoint|capability/i.test(lower)) return 'feature_addition';
  return 'ux_enhancement'; // default
}

/**
 * Record an iteration outcome after successful redeploy.
 * metricsSnapshot is { conversionRate, bounceRate, supportCount, bugCount, capturedAt }
 */
function recordIterationOutcome(slug, date, iteration, improvementText, metricsSnapshot) {
  const data = loadPatterns();
  const id = `pat-${slug}-${iteration}-${Date.now()}`;
  const type = classifyImprovementType(improvementText);

  // Extract a concise summary (first 150 chars of improvement text)
  const summary = (improvementText || '').split('\n')[0].replace(/^\d+\.\s*\*{0,2}\[(HIGH|MED|LOW)\]\*{0,2}\s*/i, '').substring(0, 150);

  data.patterns.push({
    id,
    type,
    summary,
    sourceProduct: slug,
    sourceDate: date,
    iteration,
    metricsSnapshot: metricsSnapshot || null,
    metricsImpact: null, // Will be computed on next iteration when new snapshot is captured
    appliedTo: [],
    confidence: 0.5, // Starts at 50%, adjusted as impact is measured
    createdAt: new Date().toISOString()
  });

  // Keep last 100 patterns max
  if (data.patterns.length > 100) {
    data.patterns = data.patterns.slice(-100);
  }

  savePatterns(data);
  console.log(`[cross-learn] Recorded pattern: [${type}] ${summary.substring(0, 60)}`);
  return id;
}

/**
 * Update metrics impact for the most recent pattern of a product.
 * Called when a new metricsSnapshot is captured on the NEXT iteration.
 */
function updateMetricsImpact(slug, newSnapshot) {
  const data = loadPatterns();
  // Find the most recent pattern for this slug that has no impact yet
  const pattern = [...data.patterns].reverse().find(p =>
    p.sourceProduct === slug && !p.metricsImpact && p.metricsSnapshot
  );
  if (!pattern || !newSnapshot) return;

  const before = pattern.metricsSnapshot;
  pattern.metricsImpact = {
    supportTicketsDelta: (newSnapshot.supportCount || 0) - (before.supportCount || 0),
    bugDelta: (newSnapshot.bugCount || 0) - (before.bugCount || 0),
    conversionDelta: (newSnapshot.conversionRate || 0) - (before.conversionRate || 0),
    bounceDelta: (newSnapshot.bounceRate || 0) - (before.bounceRate || 0)
  };

  // Adjust confidence based on impact
  const impact = pattern.metricsImpact;
  if (impact.supportTicketsDelta < 0 || impact.conversionDelta > 0) {
    pattern.confidence = Math.min(1.0, pattern.confidence + 0.2);
  } else if (impact.supportTicketsDelta > 0 || impact.conversionDelta < -0.5) {
    pattern.confidence = Math.max(0.1, pattern.confidence - 0.2);
  }

  savePatterns(data);
}

/**
 * Get patterns from other products that might apply to this one.
 * Filtered by improvement type relevance and positive impact.
 */
function getRelevantPatterns(slug) {
  const data = loadPatterns();
  return data.patterns
    .filter(p => p.sourceProduct !== slug) // Not from this product
    .filter(p => !p.appliedTo.includes(slug)) // Not already applied
    .filter(p => p.confidence >= 0.4) // Minimum confidence
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 5);
}

/**
 * Mark a pattern as applied to a product.
 */
function markPatternApplied(patternId, slug) {
  const data = loadPatterns();
  const pattern = data.patterns.find(p => p.id === patternId);
  if (pattern && !pattern.appliedTo.includes(slug)) {
    pattern.appliedTo.push(slug);
    savePatterns(data);
  }
}

module.exports = {
  classifyImprovementType,
  recordIterationOutcome,
  updateMetricsImpact,
  getRelevantPatterns,
  markPatternApplied,
  loadPatterns
};
