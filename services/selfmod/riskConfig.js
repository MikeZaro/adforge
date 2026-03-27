/**
 * File Risk Classification
 *
 * Determines what level of safety checks are needed before self-patching a file.
 */

const path = require('path');

// Risk levels and their rules:
// low      — Markdown docs, auto-patch freely (Tier 1)
// medium   — Integration services, shared utils — backup + validate
// high     — Pipeline, agents, scheduler — backup + validate + monitor
// critical — Entry points, core config — only with PM2 running
const RISK_RULES = [
  // Critical — never auto-patch without PM2
  { pattern: /dashboard[/\\]server\.js$/, risk: 'critical' },
  { pattern: /shared[/\\]config\.js$/, risk: 'critical' },
  { pattern: /shared[/\\]paths\.js$/, risk: 'critical' },

  // High — core orchestration
  { pattern: /services[/\\]pipeline[/\\]/, risk: 'high' },
  { pattern: /services[/\\]agents[/\\]/, risk: 'high' },
  { pattern: /scheduler[/\\]/, risk: 'high' },

  // Medium — services, shared, scripts
  { pattern: /services[/\\]integrations[/\\]/, risk: 'medium' },
  { pattern: /shared[/\\]/, risk: 'medium' },
  { pattern: /scripts[/\\]/, risk: 'medium' },

  // Low — documentation and agent prompts
  { pattern: /agents[/\\].*AGENT\.md$/, risk: 'low' },
  { pattern: /SOUL\.md$/, risk: 'low' },
  { pattern: /AGENTS\.md$/, risk: 'low' },
  { pattern: /TOOLS\.md$/, risk: 'low' },
  { pattern: /\.md$/, risk: 'low' },
];

function classifyRisk(filePath) {
  const normalized = filePath.replace(/\\/g, '/');
  for (const rule of RISK_RULES) {
    if (rule.pattern.test(normalized)) {
      return rule.risk;
    }
  }
  return 'medium'; // Default: be cautious
}

function canAutoPatch(filePath, pm2Running = false) {
  const risk = classifyRisk(filePath);
  if (risk === 'critical' && !pm2Running) return false;
  return true; // All other levels can be patched with their respective safety checks
}

function getSafetyChecks(filePath) {
  const risk = classifyRisk(filePath);
  return {
    risk,
    backup: risk !== 'low',
    validate: risk !== 'low',
    monitor: risk === 'high' || risk === 'critical',
    requiresPM2: risk === 'critical'
  };
}

module.exports = { classifyRisk, canAutoPatch, getSafetyChecks, RISK_RULES };
