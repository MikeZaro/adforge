/**
 * Meta-Research Processor — Parses meta-research reports and extracts
 * proposals into the skill queue for implementation.
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');

let sanitizeForPrompt, logSecurityEvent;
try {
  const cs = require('../selfmod/contentSanitizer');
  sanitizeForPrompt = cs.sanitizeForPrompt;
  logSecurityEvent = cs.logSecurityEvent;
} catch (e) {
  sanitizeForPrompt = (text) => ({ text, filtered: 0 });
  logSecurityEvent = () => {};
}

const SKILL_QUEUE_FILE = path.join(BASE_DIR, 'knowledge', 'skill-queue.json');

function loadSkillQueue() {
  try {
    if (fs.existsSync(SKILL_QUEUE_FILE)) {
      const data = JSON.parse(fs.readFileSync(SKILL_QUEUE_FILE, 'utf8'));
      // Handle both { proposals: [...] } and [...] formats
      return Array.isArray(data) ? data : (data.proposals || []);
    }
  } catch (e) { /* ignore */ }
  return [];
}

function saveSkillQueue(queue) {
  const dir = path.dirname(SKILL_QUEUE_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  // Read existing to preserve wrapper format
  let wrapper = { proposals: queue };
  try {
    if (fs.existsSync(SKILL_QUEUE_FILE)) {
      const existing = JSON.parse(fs.readFileSync(SKILL_QUEUE_FILE, 'utf8'));
      if (!Array.isArray(existing) && existing.proposals) {
        existing.proposals = queue;
        wrapper = existing;
      }
    }
  } catch (e) { /* use default wrapper */ }
  fs.writeFileSync(SKILL_QUEUE_FILE, JSON.stringify(wrapper, null, 2), 'utf8');
}

// Map target areas to agent types
const AREA_TO_AGENT = {
  research: 'researcher',
  build: 'coder',
  debug: 'debugger',
  marketing: 'marketing',
  distribution: 'content',
  iteration: 'debugger',
  'self-improvement': null // system-level, no specific agent
};

/**
 * Parse a meta-research report and extract structured proposals.
 * Returns the number of new proposals added to the skill queue.
 */
function processMetaResearch(date) {
  const reportPath = path.join(BASE_DIR, 'knowledge', `${date}-meta-research.md`);
  if (!fs.existsSync(reportPath)) return 0;

  const content = fs.readFileSync(reportPath, 'utf8');
  const queue = loadSkillQueue();
  const existingNames = new Set(queue.map(s => s.name.toLowerCase()));
  let added = 0;

  // Parse proposal blocks: ### N. [TYPE] Title
  const proposalRegex = /### \d+\.\s*\[(SKILL|PATTERN|TOOL|INTEGRATION)\]\s*(.+)\n([\s\S]*?)(?=\n### \d+\.|## Sources|## Recommended|## Rejected|$)/gi;
  let match;

  while ((match = proposalRegex.exec(content)) !== null) {
    try {
      const type = match[1].toUpperCase();
      const title = match[2].trim();
      const body = match[3];

      // Extract fields
      const sourceMatch = body.match(/\*\*Source:\*\*\s*(.*)/i);
      const descMatch = body.match(/\*\*What it does:\*\*\s*(.*)/i);
      const helpsMatch = body.match(/\*\*How it helps.*?:\*\*\s*(.*)/i);
      const effortMatch = body.match(/\*\*Effort:\*\*\s*(low|medium|high)/i);
      const impactMatch = body.match(/\*\*Impact:\*\*\s*(low|medium|high)/i);
      const relevanceMatch = body.match(/\*\*Relevance.*?:\*\*\s*(\d+)/i);
      const implMatch = body.match(/\*\*Implementation:\*\*\s*([\s\S]*?)(?=\n- \*\*|$)/i);
      const areaMatch = body.match(/\*\*Target area:\*\*\s*([\w-]+)/i);

      const effort = effortMatch ? effortMatch[1].toLowerCase() : 'medium';
      const impact = impactMatch ? impactMatch[1].toLowerCase() : 'medium';
      const relevance = relevanceMatch ? parseInt(relevanceMatch[1]) : 5;

      // Filter: only add proposals with impact >= medium and effort <= medium and relevance >= 6
      if (relevance < 6) continue;
      if (impact === 'low' && effort !== 'low') continue;
      if (effort === 'high' && impact !== 'high') continue;

      // Generate slug from title
      const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').substring(0, 40);

      // Deduplicate
      if (existingNames.has(slug)) continue;

      // Determine agent type from target area
      const area = areaMatch ? areaMatch[1].toLowerCase() : 'self-improvement';
      const agent = AREA_TO_AGENT[area] || null;

      // Map impact to priority
      const priority = impact === 'high' ? 'high' : impact === 'medium' ? 'medium' : 'low';

      // SECURITY: Sanitize all fields extracted from external meta-research report
      const safeDesc = sanitizeForPrompt(descMatch ? descMatch[1].trim() : title, 'meta-research-proposal').text;
      const safeBenefit = sanitizeForPrompt(helpsMatch ? helpsMatch[1].trim() : `Improves ${area}`, 'meta-research-proposal').text;
      const safeImpl = sanitizeForPrompt(implMatch ? implMatch[1].trim() : null, 'meta-research-proposal').text;

      queue.push({
        id: `sk-meta-${Date.now()}-${added}`,
        name: slug,
        description: safeDesc,
        benefit: safeBenefit,
        agent: agent,
        priority,
        source: 'meta-research',
        sourceUrl: sourceMatch ? sourceMatch[1].trim() : null,
        type: type.toLowerCase(),
        effort,
        impact,
        relevance,
        implementation: safeImpl,
        targetArea: area,
        proposedAt: new Date().toISOString(),
        status: 'proposed'
      });

      existingNames.add(slug);
      added++;
      console.log(`[meta-research] Proposal added: [${type}] ${title} (${impact} impact, ${effort} effort)`);
    } catch (e) {
      console.error(`[meta-research] Failed to parse proposal:`, e.message);
    }
  }

  if (added > 0) {
    saveSkillQueue(queue);
  }

  return added;
}

module.exports = { processMetaResearch };
