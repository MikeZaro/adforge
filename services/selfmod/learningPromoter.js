/**
 * Learning Promotion Engine
 *
 * Parses .learnings/ files, detects recurring patterns, auto-promotes
 * to agent AGENT.md / SOUL.md / AGENTS.md, and injects context into agent spawns.
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR, KNOWLEDGE_DIR } = require('../../shared/config');

const LEARNINGS_DIR = path.join(BASE_DIR, '.learnings');
const AGENTS_DIR = path.join(BASE_DIR, 'agents');
const PROMOTIONS_PATH = path.join(KNOWLEDGE_DIR, 'promotions.json');

// ===== PARSING =====

function parseLearnings() {
  const entries = [];

  // Parse LEARNINGS.md
  const lrnPath = path.join(LEARNINGS_DIR, 'LEARNINGS.md');
  if (fs.existsSync(lrnPath)) {
    const content = fs.readFileSync(lrnPath, 'utf8');
    const blocks = content.split(/^## \[LRN-/m).slice(1);
    for (const block of blocks) {
      const idMatch = block.match(/^(\d{8}-\d{3})\]\s*(.+)/);
      if (!idMatch) continue;
      const id = `LRN-${idMatch[1]}`;
      const category = idMatch[2].trim();
      const status = extractField(block, 'Status') || 'pending';
      const priority = extractField(block, 'Priority') || 'medium';
      const area = extractField(block, 'Area') || 'unknown';
      const agent = extractField(block, 'Agent') || '';
      const recurrence = parseInt(extractField(block, 'Recurrence-Count') || '1');
      const summary = extractSection(block, 'Summary');
      const action = extractSection(block, 'Suggested Action');

      entries.push({
        id, category, status, priority, area, agent, recurrence,
        summary, action, source: 'learnings', filePath: lrnPath
      });
    }
  }

  // Parse ERRORS.md
  const errPath = path.join(LEARNINGS_DIR, 'ERRORS.md');
  if (fs.existsSync(errPath)) {
    const content = fs.readFileSync(errPath, 'utf8');
    const blocks = content.split(/^## \[ERR-/m).slice(1);
    for (const block of blocks) {
      const idMatch = block.match(/^(\d{8}-\d{3})\]\s*(.+)/);
      if (!idMatch) continue;
      const id = `ERR-${idMatch[1]}`;
      const category = idMatch[2].trim();
      const status = extractField(block, 'Status') || 'pending';
      const priority = extractField(block, 'Priority') || 'medium';
      const area = extractField(block, 'Area') || 'unknown';
      const agent = extractField(block, 'Agent') || '';
      const recurrence = parseInt(extractField(block, 'Recurrence-Count') || '1');
      const summary = extractSection(block, 'Summary');
      const fix = extractSection(block, 'Suggested Fix') || extractSection(block, 'Fix');

      entries.push({
        id, category, status, priority, area, agent, recurrence,
        summary, action: fix, source: 'errors', filePath: errPath
      });
    }
  }

  return entries;
}

function extractField(block, fieldName) {
  const match = block.match(new RegExp(`\\*\\*${fieldName}\\*\\*:\\s*(.+)`, 'i'));
  return match ? match[1].trim() : null;
}

function extractSection(block, sectionName) {
  const match = block.match(new RegExp(`### ${sectionName}\\n([\\s\\S]*?)(?=###|$)`, 'i'));
  return match ? match[1].trim() : null;
}

// ===== PROMOTION DETECTION =====

function findPromotionCandidates(entries) {
  const candidates = [];
  const promotions = loadPromotions();
  const alreadyPromoted = new Set(promotions.map(p => p.id));

  // Direct candidates: recurrence >= 3 and not already promoted
  for (const entry of entries) {
    if (alreadyPromoted.has(entry.id)) continue;
    if (entry.status === 'promoted') continue;

    if (entry.recurrence >= 3) {
      candidates.push({
        entries: [entry],
        reason: `Recurred ${entry.recurrence} times`,
        targetFile: resolveTargetFile(entry),
        priority: entry.priority
      });
    }
  }

  // Group candidates: 3+ entries with same area
  const byArea = {};
  for (const entry of entries) {
    if (alreadyPromoted.has(entry.id)) continue;
    if (entry.status === 'promoted') continue;
    if (!byArea[entry.area]) byArea[entry.area] = [];
    byArea[entry.area].push(entry);
  }

  for (const [area, areaEntries] of Object.entries(byArea)) {
    if (areaEntries.length >= 3) {
      // Check if these share similar themes (simple keyword overlap)
      const keywords = areaEntries.map(e =>
        (e.summary || '').toLowerCase().split(/\s+/).filter(w => w.length > 4)
      );

      // Find common keywords across at least 2 entries
      const allWords = keywords.flat();
      const wordCounts = {};
      for (const w of allWords) wordCounts[w] = (wordCounts[w] || 0) + 1;
      const commonWords = Object.entries(wordCounts)
        .filter(([_, count]) => count >= 2)
        .map(([word]) => word);

      if (commonWords.length >= 2) {
        candidates.push({
          entries: areaEntries,
          reason: `${areaEntries.length} entries in area "${area}" with shared themes: ${commonWords.slice(0, 5).join(', ')}`,
          targetFile: resolveTargetFile(areaEntries[0]),
          priority: 'medium'
        });
      }
    }
  }

  return candidates;
}

function resolveTargetFile(entry) {
  const area = (entry.area || '').toLowerCase();
  const category = (entry.category || '').toLowerCase();

  // Agent-specific learnings
  const agentNames = ['debugger', 'coder', 'researcher', 'market-researcher', 'writer', 'marketing', 'content', 'deployer'];
  for (const name of agentNames) {
    if (area.includes(name) || (entry.agent || '').toLowerCase().includes(name)) {
      const agentFile = path.join(AGENTS_DIR, name, 'AGENT.md');
      if (fs.existsSync(agentFile)) return agentFile;
    }
  }

  // Category-based routing
  if (category.includes('behavior') || category.includes('correction')) {
    return path.join(BASE_DIR, 'SOUL.md');
  }
  if (category.includes('tool') || area.includes('api') || area.includes('integration')) {
    return path.join(BASE_DIR, 'TOOLS.md');
  }

  // Default: AGENTS.md (workflow/process learnings)
  return path.join(BASE_DIR, 'AGENTS.md');
}

// ===== PROMOTION APPLICATION =====

function generatePromotionSnippet(candidate) {
  const entries = candidate.entries;
  const summaries = entries.map(e => e.summary).filter(Boolean);
  const actions = entries.map(e => e.action).filter(Boolean);

  let snippet = `\n\n### Auto-Promoted Learning (${new Date().toISOString().split('T')[0]})\n`;
  snippet += `> Promoted from: ${entries.map(e => e.id).join(', ')}\n`;
  snippet += `> Reason: ${candidate.reason}\n\n`;

  if (summaries.length === 1) {
    snippet += `**${summaries[0]}**\n`;
  } else {
    snippet += `**Pattern detected across ${entries.length} learnings:**\n`;
    for (const s of summaries) {
      snippet += `- ${s}\n`;
    }
  }

  if (actions.length > 0) {
    snippet += `\n**Action:** ${actions[0]}\n`;
  }

  return snippet;
}

function applyPromotion(candidate) {
  const snippet = generatePromotionSnippet(candidate);
  const targetFile = candidate.targetFile;

  if (!fs.existsSync(targetFile)) {
    console.log(`[promoter] Target file not found: ${targetFile}, skipping`);
    return null;
  }

  // Append snippet to target file
  const content = fs.readFileSync(targetFile, 'utf8');
  fs.writeFileSync(targetFile, content + snippet, 'utf8');

  // Update source entries status to 'promoted'
  for (const entry of candidate.entries) {
    markAsPromoted(entry);
  }

  // Record in promotions.json
  const promotions = loadPromotions();
  for (const entry of candidate.entries) {
    promotions.push({
      id: entry.id,
      promotedTo: path.relative(BASE_DIR, targetFile),
      promotedAt: new Date().toISOString(),
      reason: candidate.reason,
      snippet: snippet.trim().slice(0, 200)
    });
  }
  savePromotions(promotions);

  console.log(`[promoter] Promoted ${candidate.entries.length} entries to ${path.relative(BASE_DIR, targetFile)}`);
  return { targetFile, entries: candidate.entries.map(e => e.id) };
}

function markAsPromoted(entry) {
  if (!fs.existsSync(entry.filePath)) return;
  let content = fs.readFileSync(entry.filePath, 'utf8');

  // Find the entry by ID and update its status
  const idPattern = entry.id.replace(/^(LRN|ERR)-/, '');
  const statusRegex = new RegExp(
    `(## \\[(?:LRN|ERR)-${idPattern.replace(/[-]/g, '\\-')}\\][\\s\\S]*?\\*\\*Status\\*\\*:\\s*)([^\\n]+)`,
    'm'
  );

  if (statusRegex.test(content)) {
    content = content.replace(statusRegex, '$1promoted');
    fs.writeFileSync(entry.filePath, content, 'utf8');
  }
}

// ===== SPAWN CONTEXT (inject learnings into agent prompts) =====

function buildWeeklySummary() {
  const entries = parseLearnings();
  const oneWeekAgo = new Date();
  oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);

  // Filter to recent entries
  const recent = entries.filter(e => {
    const dateMatch = e.id.match(/(\d{4})(\d{2})(\d{2})/);
    if (!dateMatch) return false;
    const entryDate = new Date(`${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`);
    return entryDate >= oneWeekAgo;
  });

  if (recent.length === 0) return null;

  // Group by area
  const byArea = {};
  for (const e of recent) {
    if (!byArea[e.area]) byArea[e.area] = [];
    byArea[e.area].push(e);
  }

  let summary = '## Recent Learnings (Last 7 Days)\n\n';
  let wordCount = 0;

  for (const [area, areaEntries] of Object.entries(byArea)) {
    if (wordCount > 400) break; // Cap at ~500 words
    summary += `### ${area}\n`;
    for (const e of areaEntries) {
      if (wordCount > 400) break;
      const line = `- [${e.id}] ${e.summary || e.category}`;
      summary += line + '\n';
      if (e.action) {
        summary += `  - Action: ${e.action.slice(0, 100)}\n`;
      }
      wordCount += line.split(/\s+/).length;
    }
    summary += '\n';
  }

  return summary;
}

function getSpawnContext(agentType) {
  if (!agentType) return '';

  try {
    const entries = parseLearnings();
    const parts = [];

    // Weekly summary (abbreviated)
    const weekly = buildWeeklySummary();
    if (weekly) parts.push(weekly);

    // Agent-specific learnings
    const agentEntries = entries.filter(e => {
      const a = (e.agent || '').toLowerCase();
      const area = (e.area || '').toLowerCase();
      return a.includes(agentType) || area.includes(agentType);
    });

    if (agentEntries.length > 0) {
      let section = `## Learnings Specific to ${agentType}\n\n`;
      for (const e of agentEntries.slice(0, 5)) { // Max 5 agent-specific
        section += `- **${e.summary || e.category}**`;
        if (e.action) section += ` — ${e.action.slice(0, 80)}`;
        section += '\n';
      }
      parts.push(section);
    }

    // Recent errors in this area
    const recentErrors = entries.filter(e =>
      e.source === 'errors' &&
      e.status !== 'resolved' &&
      ((e.area || '').toLowerCase().includes(agentType) ||
       (e.agent || '').toLowerCase().includes(agentType))
    );

    if (recentErrors.length > 0) {
      let section = `## Known Issues (avoid these)\n\n`;
      for (const e of recentErrors.slice(0, 3)) {
        section += `- [${e.id}] ${e.summary || e.category}\n`;
      }
      parts.push(section);
    }

    if (parts.length === 0) return '';

    // Enforce 500-word cap
    let result = parts.join('\n');
    const words = result.split(/\s+/);
    if (words.length > 500) {
      result = words.slice(0, 500).join(' ') + '\n\n[...truncated for brevity]';
    }

    return result;
  } catch (err) {
    console.error('[promoter] Error building spawn context:', err.message);
    return '';
  }
}

// ===== PROMOTION CYCLE =====

async function runPromotionCycle() {
  try {
    console.log('[promoter] Starting promotion cycle...');
    const entries = parseLearnings();

    if (entries.length === 0) {
      console.log('[promoter] No learnings found, skipping');
      return { promoted: 0 };
    }

    const candidates = findPromotionCandidates(entries);

    if (candidates.length === 0) {
      console.log('[promoter] No promotion candidates found');
      return { promoted: 0 };
    }

    console.log(`[promoter] Found ${candidates.length} promotion candidates`);

    let promoted = 0;
    for (const candidate of candidates) {
      const result = applyPromotion(candidate);
      if (result) promoted += result.entries.length;
    }

    console.log(`[promoter] Cycle complete: ${promoted} entries promoted`);
    return { promoted, candidates: candidates.length };
  } catch (err) {
    console.error('[promoter] Promotion cycle failed:', err.message);
    return { promoted: 0, error: err.message };
  }
}

// ===== STATE MANAGEMENT =====

function loadPromotions() {
  if (fs.existsSync(PROMOTIONS_PATH)) {
    try { return JSON.parse(fs.readFileSync(PROMOTIONS_PATH, 'utf8')).promotions || []; }
    catch (e) { return []; }
  }
  return [];
}

function savePromotions(promotions) {
  if (!fs.existsSync(KNOWLEDGE_DIR)) fs.mkdirSync(KNOWLEDGE_DIR, { recursive: true });
  fs.writeFileSync(PROMOTIONS_PATH, JSON.stringify({ promotions, lastUpdated: new Date().toISOString() }, null, 2));
}

module.exports = {
  parseLearnings,
  findPromotionCandidates,
  runPromotionCycle,
  buildWeeklySummary,
  getSpawnContext,
  loadPromotions
};
