/**
 * Fix Memory — Stores, matches, and records fix patterns for the debug loop.
 * Checks past fixes FIRST before spawning fix agents.
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');

const FIXES_MD = path.join(BASE_DIR, 'knowledge', 'fixes.md');
const FIX_HISTORY = path.join(BASE_DIR, 'knowledge', 'fix-history.json');
const ERRORS_MD = path.join(BASE_DIR, '.learnings', 'ERRORS.md');

let cachedPatterns = null;
let cacheTime = 0;
const CACHE_TTL = 60000; // 60 seconds

// ---------------------------------------------------------------------------
// Pattern Loading
// ---------------------------------------------------------------------------

/**
 * Parse fixes.md AND resolved entries from ERRORS.md into searchable patterns.
 */
function loadFixPatterns() {
  if (cachedPatterns && Date.now() - cacheTime < CACHE_TTL) return cachedPatterns;

  const patterns = [];

  // Parse fixes.md
  try {
    if (fs.existsSync(FIXES_MD)) {
      const content = fs.readFileSync(FIXES_MD, 'utf8');
      const blocks = content.split(/\n### /).slice(1); // Split by ### headings

      for (const block of blocks) {
        try {
          const title = block.split('\n')[0].trim();
          const confMatch = block.match(/Confidence:\*\*\s*(\d+)%/);
          const hitsMatch = block.match(/Hits:\*\*\s*(\d+)/);
          const patternMatch = block.match(/\*\*Pattern:\*\*\s*\n```\n?([\s\S]*?)```/);
          const rootMatch = block.match(/\*\*Root Cause:\*\*\s*(.*)/);
          const fixMatch = block.match(/\*\*Fix:\*\*\s*\n```[\w]*\n?([\s\S]*?)```/);
          const altMatch = block.match(/\*\*Alt fixes:\*\*\s*\n([\s\S]*?)(?=\n---|\n### |$)/);

          if (title && title !== '<Error Title>' && (patternMatch || rootMatch)) {
            patterns.push({
              source: 'fixes.md',
              title,
              pattern: patternMatch ? patternMatch[1].trim() : title,
              rootCause: rootMatch ? rootMatch[1].trim() : '',
              fix: fixMatch ? fixMatch[1].trim() : '',
              altFixes: altMatch ? altMatch[1].trim() : '',
              confidence: confMatch ? parseInt(confMatch[1]) : 80,
              hits: hitsMatch ? parseInt(hitsMatch[1]) : 1,
              errorType: classifyErrorType(title + ' ' + (patternMatch ? patternMatch[1] : ''))
            });
          }
        } catch (e) { /* skip unparseable block */ }
      }
    }
  } catch (e) { /* ignore */ }

  // Parse resolved entries from ERRORS.md
  try {
    if (fs.existsSync(ERRORS_MD)) {
      const content = fs.readFileSync(ERRORS_MD, 'utf8');
      const blocks = content.split(/\n## \[ERR-/).slice(1);

      for (const block of blocks) {
        try {
          if (!block.includes('**Status**: resolved')) continue;

          const idMatch = block.match(/^(\d{8}-\d{3})\]/);
          const summaryMatch = block.match(/### Summary\n(.+)/);
          const errorMatch = block.match(/### Error\n```\n?([\s\S]*?)```/);
          const fixMatch = block.match(/### Fix Applied\n([\s\S]*?)(?=\n### |$)/);
          const areaMatch = block.match(/\*\*Area\*\*:\s*(\w+)/);

          if (summaryMatch && (errorMatch || fixMatch)) {
            const errorText = errorMatch ? errorMatch[1].trim() : '';
            patterns.push({
              source: 'ERRORS.md',
              title: `ERR-${idMatch ? idMatch[1] : 'unknown'}: ${summaryMatch[1].trim()}`,
              pattern: errorText || summaryMatch[1].trim(),
              rootCause: summaryMatch[1].trim(),
              fix: fixMatch ? fixMatch[1].trim() : '',
              altFixes: '',
              confidence: 90, // Documented + resolved = high confidence
              hits: 1,
              errorType: classifyErrorType(errorText + ' ' + summaryMatch[1])
            });
          }
        } catch (e) { /* skip */ }
      }
    }
  } catch (e) { /* ignore */ }

  cachedPatterns = patterns;
  cacheTime = Date.now();
  return patterns;
}

/**
 * Classify an error pattern into a known error type.
 */
function classifyErrorType(text) {
  const lower = (text || '').toLowerCase();
  if (/no such table|prepare|not initialized|initializeschema/i.test(lower)) return 'db_init';
  if (/cannot find module|module not found/i.test(lower)) return 'missing_dep';
  if (/enoent.*public|missing.*frontend|no.*index\.html/i.test(lower)) return 'missing_frontend';
  if (/syntaxerror|unexpected token/i.test(lower)) return 'syntax_error';
  if (/destructur|import.*order|require.*before/i.test(lower)) return 'module_import';
  if (/eaddrinuse|port.*already/i.test(lower)) return 'port_conflict';
  if (/404.*route|route.*not.*connected/i.test(lower)) return 'route_404';
  if (/api.?key|unauthorized|openai/i.test(lower)) return 'api_key';
  if (/xss|script.*alert|sanitiz/i.test(lower)) return 'security';
  if (/sql.*error|sqlite_error/i.test(lower)) return 'security';
  return 'unknown';
}

// ---------------------------------------------------------------------------
// Pattern Matching
// ---------------------------------------------------------------------------

/**
 * Check if a known fix applies to the current failure.
 * Returns the best match or null.
 */
function matchFixPattern(failureDetails, errorTypes) {
  const patterns = loadFixPatterns();
  if (patterns.length === 0) return null;

  const failureLower = (failureDetails || '').toLowerCase();
  const matches = [];

  for (const pat of patterns) {
    let score = 0;

    // Substring match against pattern field or title
    const patLower = pat.pattern.toLowerCase().substring(0, 60);
    const titleLower = pat.title.toLowerCase();
    if (patLower && failureLower.includes(patLower)) {
      score += 50;
    } else if (titleLower && failureLower.includes(titleLower.substring(0, 40))) {
      score += 40;
    }

    // Error type match
    if (errorTypes && errorTypes.includes(pat.errorType)) {
      score += 30;
    }

    // Keyword overlap (at least 3 significant words match)
    const patWords = pat.pattern.toLowerCase().split(/\s+/).filter(w => w.length > 4);
    const matchedWords = patWords.filter(w => failureLower.includes(w));
    if (matchedWords.length >= 3) {
      score += 20;
    }

    if (score > 0) {
      matches.push({ ...pat, matchScore: score + (pat.confidence * 0.1) + (pat.hits * 2) });
    }
  }

  if (matches.length === 0) return null;

  // Return best match
  matches.sort((a, b) => b.matchScore - a.matchScore);
  return matches[0];
}

// ---------------------------------------------------------------------------
// Fix Recording
// ---------------------------------------------------------------------------

function loadHistory() {
  try {
    if (fs.existsSync(FIX_HISTORY)) return JSON.parse(fs.readFileSync(FIX_HISTORY, 'utf8'));
  } catch (e) { /* ignore */ }
  return { fixes: [], stats: { byErrorType: {} } };
}

function saveHistory(data) {
  const dir = path.dirname(FIX_HISTORY);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  data.updatedAt = new Date().toISOString();

  // Recompute stats
  data.stats = { byErrorType: {} };
  for (const fix of data.fixes) {
    if (!data.stats.byErrorType[fix.errorType]) {
      data.stats.byErrorType[fix.errorType] = { total: 0, successes: 0, failures: 0, totalIterations: 0 };
    }
    const s = data.stats.byErrorType[fix.errorType];
    s.total++;
    if (fix.success) { s.successes++; s.totalIterations += (fix.iteration || 1); }
    else s.failures++;
  }
  // Compute averages
  for (const s of Object.values(data.stats.byErrorType)) {
    s.successRate = s.total > 0 ? Math.round((s.successes / s.total) * 100) : 0;
    s.avgIterations = s.successes > 0 ? Math.round((s.totalIterations / s.successes) * 10) / 10 : 0;
  }

  fs.writeFileSync(FIX_HISTORY, JSON.stringify(data, null, 2), 'utf8');
}

/**
 * Record a successful fix after tests pass.
 */
function recordSuccessfulFix(errorType, failureDetails, fixDescription, filesChanged, iteration) {
  // Record in fix-history.json
  const history = loadHistory();
  const id = `fix-${new Date().toISOString().split('T')[0].replace(/-/g, '')}-${history.fixes.length + 1}`;
  history.fixes.push({
    id, errorType,
    patternSignature: (failureDetails || '').substring(0, 100),
    fixSummary: (fixDescription || '').substring(0, 200),
    filesChanged: filesChanged || [],
    iteration: iteration || 1,
    success: true,
    date: new Date().toISOString()
  });
  saveHistory(history);

  // Append to fixes.md (dedup: check if similar pattern exists)
  try {
    let fixesMd = fs.existsSync(FIXES_MD) ? fs.readFileSync(FIXES_MD, 'utf8') : '';
    const patSig = (failureDetails || '').substring(0, 60).toLowerCase();

    // Check for existing entry with same error type
    if (fixesMd.toLowerCase().includes(patSig)) {
      // Increment Hits counter
      fixesMd = fixesMd.replace(/(\*\*Hits:\*\*\s*)(\d+)/, (m, prefix, count) => {
        // Only increment for the closest matching block
        return `${prefix}${parseInt(count) + 1}`;
      });
      fs.writeFileSync(FIXES_MD, fixesMd, 'utf8');
    } else {
      // Add new entry
      const newEntry = `\n\n### ${errorType}: ${(failureDetails || '').split('\n')[0].substring(0, 80)}
**Added:** ${new Date().toISOString().split('T')[0]} | **Confidence:** 85% | **Hits:** 1

**Pattern:**
\`\`\`
${(failureDetails || '').substring(0, 300)}
\`\`\`

**Root Cause:** ${errorType} — ${(failureDetails || '').split('\n')[0].substring(0, 100)}

**Fix:**
\`\`\`
${(fixDescription || '').substring(0, 500)}
\`\`\`

---`;
      // Insert before the Index section
      if (fixesMd.includes('## Index')) {
        fixesMd = fixesMd.replace('## Index', newEntry + '\n\n## Index');
      } else {
        fixesMd += newEntry;
      }
      fs.writeFileSync(FIXES_MD, fixesMd, 'utf8');
    }
  } catch (e) {
    console.error('[fix-memory] Failed to update fixes.md:', e.message);
  }

  // Invalidate cache
  cachedPatterns = null;
  console.log(`[fix-memory] Recorded successful fix: [${errorType}] ${(fixDescription || '').substring(0, 60)}`);
}

/**
 * Record a failed fix attempt.
 */
function recordFailedFix(errorType, failureDetails, iteration) {
  const history = loadHistory();
  history.fixes.push({
    id: `fix-${Date.now()}`,
    errorType,
    patternSignature: (failureDetails || '').substring(0, 100),
    fixSummary: 'Fix attempt failed',
    iteration: iteration || 1,
    success: false,
    date: new Date().toISOString()
  });
  saveHistory(history);
}

/**
 * Get fix history stats for an error type.
 */
function getFixHistory(errorType) {
  const history = loadHistory();
  const stats = history.stats.byErrorType[errorType];
  if (!stats) return null;

  // Get common successful fix summaries
  const commonFixes = history.fixes
    .filter(f => f.errorType === errorType && f.success && f.fixSummary)
    .map(f => f.fixSummary)
    .slice(-5);

  return {
    totalAttempts: stats.total,
    successRate: stats.successRate,
    avgIterationsToFix: stats.avgIterations,
    commonFixes: [...new Set(commonFixes)]
  };
}

/**
 * Check if the debug loop is stuck on a particular error type.
 * Returns true if same error type has appeared 3+ consecutive times.
 */
function isStuck(errorType, debugErrorHistory) {
  if (!debugErrorHistory || debugErrorHistory.length < 3) return false;

  // Check last 3 entries
  const last3 = debugErrorHistory.slice(-3);
  return last3.every(e => e.errorType === errorType);
}

// ---------------------------------------------------------------------------
// Seeding from existing data
// ---------------------------------------------------------------------------

/**
 * Seed fix-history.json from .learnings/ERRORS.md resolved entries.
 * Runs once if fix-history.json doesn't exist.
 */
function seedFromLearnings() {
  if (fs.existsSync(FIX_HISTORY)) return; // Already seeded

  console.log('[fix-memory] Seeding fix-history.json from existing learnings...');
  const history = { fixes: [], stats: { byErrorType: {} } };

  // Seed from ERRORS.md resolved entries
  try {
    if (fs.existsSync(ERRORS_MD)) {
      const content = fs.readFileSync(ERRORS_MD, 'utf8');
      const blocks = content.split(/\n## \[ERR-/).slice(1);

      for (const block of blocks) {
        if (!block.includes('**Status**: resolved')) continue;

        const idMatch = block.match(/^(\d{8}-\d{3})\]/);
        const summaryMatch = block.match(/### Summary\n(.+)/);
        const errorMatch = block.match(/### Error\n```\n?([\s\S]*?)```/);
        const fixMatch = block.match(/### Fix Applied\n([\s\S]*?)(?=\n### |$)/);

        if (summaryMatch) {
          const errorText = errorMatch ? errorMatch[1].trim() : summaryMatch[1].trim();
          history.fixes.push({
            id: `fix-seed-${idMatch ? idMatch[1] : Date.now()}`,
            errorType: classifyErrorType(errorText),
            patternSignature: errorText.substring(0, 100),
            fixSummary: fixMatch ? fixMatch[1].trim().substring(0, 200) : 'Resolved',
            iteration: 1,
            success: true,
            date: `2026-03-24T00:00:00.000Z`,
            source: 'ERRORS.md'
          });
        }
      }
    }
  } catch (e) { /* ignore */ }

  saveHistory(history);
  console.log(`[fix-memory] Seeded ${history.fixes.length} fix patterns from ERRORS.md`);
}

// Run seeding on module load
seedFromLearnings();

module.exports = {
  loadFixPatterns,
  matchFixPattern,
  recordSuccessfulFix,
  recordFailedFix,
  getFixHistory,
  isStuck,
  classifyErrorType,
  seedFromLearnings
};
