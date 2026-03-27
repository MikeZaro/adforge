/**
 * Priority scoring for feedback entries.
 * Returns 0-100 score used by the aggregator to order FEEDBACK.md.
 */

const TYPE_SCORES = {
  bug_report: 30,
  email_reply: 25,
  form: 20,
  telemetry: 15
};

const CATEGORY_SCORES = {
  bug: 20,
  ux_issue: 15,
  feature_request: 10,
  error: 15,
  general: 5,
  praise: 0,
  usage: 0
};

/**
 * Score a single feedback entry
 */
function scoreFeedbackEntry(entry) {
  let score = 0;

  // Type score
  score += TYPE_SCORES[entry.type] || 10;

  // Category score
  score += CATEGORY_SCORES[entry.category] || 5;

  // Recency bonus
  const age = Date.now() - new Date(entry.metadata.receivedAt).getTime();
  if (age < 60 * 60 * 1000) score += 10;       // < 1 hour
  else if (age < 24 * 60 * 60 * 1000) score += 5; // < 24 hours

  // Has email (user wants follow-up)
  if (entry.source && entry.source.email) score += 5;

  // Negative rating
  if (entry.content && entry.content.rating && entry.content.rating <= 2) score += 10;

  return Math.min(score, 100);
}

/**
 * Deduplicate entries by message similarity (simple substring match).
 * Returns array of { entry, count, score } sorted by score desc.
 */
function deduplicateAndScore(entries) {
  const groups = [];

  for (const entry of entries) {
    const msg = (entry.content && (entry.content.message || entry.content.details || '')) || '';
    if (!msg) {
      groups.push({ entry, count: 1, score: scoreFeedbackEntry(entry) });
      continue;
    }

    const msgLower = msg.toLowerCase().trim();
    let matched = false;

    for (const group of groups) {
      const groupMsg = ((group.entry.content && (group.entry.content.message || group.entry.content.details || '')) || '').toLowerCase().trim();
      if (!groupMsg) continue;

      // Simple similarity: one contains the other, or >60% overlap
      if (msgLower.includes(groupMsg) || groupMsg.includes(msgLower) || similarity(msgLower, groupMsg) > 0.6) {
        group.count++;
        group.score += 5; // frequency bonus
        matched = true;
        break;
      }
    }

    if (!matched) {
      groups.push({ entry, count: 1, score: scoreFeedbackEntry(entry) });
    }
  }

  return groups.sort((a, b) => b.score - a.score);
}

/**
 * Simple word-overlap similarity (0-1)
 */
function similarity(a, b) {
  const wordsA = new Set(a.split(/\s+/));
  const wordsB = new Set(b.split(/\s+/));
  let overlap = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) overlap++;
  }
  return (2 * overlap) / (wordsA.size + wordsB.size);
}

module.exports = { scoreFeedbackEntry, deduplicateAndScore };
