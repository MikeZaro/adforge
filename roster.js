#!/usr/bin/env node

/**
 * roster.js — Display sub-agent team status
 * Usage: node roster.js
 */

const fs = require('fs');
const path = require('path');

const AGENTS_DIR = path.join(__dirname, 'agents');

// ANSI colors for terminal
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  cyan: '\x1b[36m',
  yellow: '\x1b[33m',
  magenta: '\x1b[35m',
};

function extractMission(content) {
  // Find the Mission section and get the first line after it
  const missionMatch = content.match(/## Mission\s*\n+(.+)/);
  if (missionMatch) {
    return missionMatch[1].trim();
  }
  return '(no mission defined)';
}

function extractAgentName(content, fallback) {
  // Try to get name from the first heading
  const nameMatch = content.match(/# ([^—\n]+)/);
  if (nameMatch) {
    return nameMatch[1].trim();
  }
  return fallback;
}

function getAgents() {
  const agents = [];

  if (!fs.existsSync(AGENTS_DIR)) {
    return agents;
  }

  const dirs = fs.readdirSync(AGENTS_DIR, { withFileTypes: true })
    .filter(dirent => dirent.isDirectory())
    .map(dirent => dirent.name);

  for (const dir of dirs) {
    const agentFile = path.join(AGENTS_DIR, dir, 'AGENT.md');
    
    if (fs.existsSync(agentFile)) {
      const content = fs.readFileSync(agentFile, 'utf-8');
      agents.push({
        id: dir,
        name: extractAgentName(content, dir),
        mission: extractMission(content),
        path: `agents/${dir}/AGENT.md`,
      });
    }
  }

  return agents;
}

function printRoster() {
  console.log('');
  console.log(`${colors.bright}${colors.cyan}╔════════════════════════════════════════════════════════════════╗${colors.reset}`);
  console.log(`${colors.bright}${colors.cyan}║${colors.reset}           ${colors.bright}🐍 MAMBA COMMAND CENTRAL — ROSTER${colors.reset}                ${colors.cyan}║${colors.reset}`);
  console.log(`${colors.bright}${colors.cyan}╚════════════════════════════════════════════════════════════════╝${colors.reset}`);
  console.log('');

  const agents = getAgents();

  if (agents.length === 0) {
    console.log(`${colors.dim}  No agents found in agents/ directory${colors.reset}`);
    console.log(`${colors.dim}  Create agents at: agents/<name>/AGENT.md${colors.reset}`);
    console.log('');
    return;
  }

  const icons = {
    'debugger': '🐛',
    'coder': '💻',
    'researcher': '🔬',
    'writer': '✍️',
    'scraper': '🌐',
    'analyst': '📊',
  };

  for (const agent of agents) {
    const icon = icons[agent.id] || '🤖';
    console.log(`  ${icon} ${colors.bright}${colors.green}${agent.name}${colors.reset}`);
    console.log(`     ${colors.dim}${agent.mission}${colors.reset}`);
    console.log(`     ${colors.magenta}${agent.path}${colors.reset}`);
    console.log('');
  }

  console.log(`${colors.dim}  Total: ${agents.length} agent(s) ready${colors.reset}`);
  console.log('');
}

// Check for --json flag
const args = process.argv.slice(2);
const jsonMode = args.includes('--json');

if (jsonMode) {
  // Output machine-readable JSON
  const agents = getAgents();
  console.log(JSON.stringify(agents, null, 2));
} else {
  // Default: styled terminal output
  printRoster();
}
