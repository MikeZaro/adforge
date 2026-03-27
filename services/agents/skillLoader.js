const fs = require('fs');
const path = require('path');
const { SKILLS_DIR } = require('../../shared/paths');
const { BASE_DIR } = require('../../shared/config');

/**
 * Discover installed skills and return compact summaries filtered by agent type.
 * Returns all skills if agentType is null or no mapping exists.
 */
function getSkillsForAgent(agentType) {
  if (!fs.existsSync(SKILLS_DIR)) return [];

  // Load agent→skill mapping from skill-queue.json
  const agentMap = {}; // skillName → targetAgent
  const queuePath = path.join(BASE_DIR, 'knowledge', 'skill-queue.json');
  if (fs.existsSync(queuePath)) {
    try {
      const queue = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
      for (const p of queue.proposals || []) {
        if (p.name && p.agent) agentMap[p.name] = p.agent;
      }
    } catch (e) { /* skip if corrupt */ }
  }

  const skills = [];

  let entries;
  try {
    entries = fs.readdirSync(SKILLS_DIR, { withFileTypes: true });
  } catch (e) { return []; }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    const skillMdPath = path.join(SKILLS_DIR, entry.name, 'SKILL.md');
    if (!fs.existsSync(skillMdPath)) continue;

    // Filter by agent type if we have mapping info
    const targetAgent = agentMap[entry.name];
    if (agentType && targetAgent && targetAgent !== agentType) continue;

    // Extract description from SKILL.md (first non-empty, non-heading, non-frontmatter line)
    let description = '';
    try {
      const lines = fs.readFileSync(skillMdPath, 'utf8').split('\n');
      let inFrontmatter = false;
      for (const line of lines) {
        if (line.trim() === '---') { inFrontmatter = !inFrontmatter; continue; }
        if (inFrontmatter) {
          // Grab description from frontmatter if available
          const match = line.match(/^description:\s*"?(.+?)"?\s*$/);
          if (match) description = match[1];
          continue;
        }
        if (!line.trim() || line.startsWith('#')) continue;
        if (!description) description = line.trim();
        break;
      }
    } catch (e) { /* skip unreadable */ }

    skills.push({
      name: entry.name,
      description: description.slice(0, 150),
      path: skillMdPath.replace(/\\/g, '/'),
    });
  }

  return skills;
}

module.exports = { getSkillsForAgent };
