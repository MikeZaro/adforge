#!/usr/bin/env node
/**
 * Mamba Self-Improvement Orchestrator
 *
 * Runs daily (or on-demand) to:
 * 1. Research — scan learnings, errors, feature requests for capability gaps
 * 2. Analyze — compare agent capabilities against identified gaps
 * 3. Generate — create new skills to fill gaps
 * 4. Deploy — install skills to ~/.openclaw/skills/
 * 5. Update — modify agent protocols to reference new skills
 *
 * Usage: node scripts/self-improve.js [--step research|analyze|generate|all]
 */

const fs = require('fs');
const path = require('path');

const BASE_DIR = path.join(__dirname, '..');
const KNOWLEDGE_DIR = path.join(BASE_DIR, 'knowledge');
const LEARNINGS_DIR = path.join(BASE_DIR, '.learnings');
const AGENTS_DIR = path.join(BASE_DIR, 'agents');
const SKILLS_DIR = path.join(process.env.HOME || process.env.USERPROFILE, '.openclaw', 'skills');
const today = new Date().toISOString().split('T')[0];

function log(msg) { console.log(`[self-improve] ${msg}`); }

// ===== STEP 1: RESEARCH — Gather signals about what's missing =====

function gatherSignals() {
  log('Step 1: Gathering signals...');
  const signals = { errors: [], featureRequests: [], learnings: [], agentGaps: [] };

  // Parse recurring errors
  const errorsPath = path.join(LEARNINGS_DIR, 'ERRORS.md');
  if (fs.existsSync(errorsPath)) {
    const content = fs.readFileSync(errorsPath, 'utf8');
    const errBlocks = content.split(/^## \[ERR-/m).slice(1);
    for (const block of errBlocks) {
      const recurrence = block.match(/Recurrence-Count:\s*(\d+)/);
      const summary = block.match(/### Summary\n([^\n]+)/);
      const area = block.match(/\*\*Area\*\*:\s*([^\n]+)/);
      const status = block.match(/\*\*Status\*\*:\s*([^\n]+)/);
      if (summary && status && !status[1].includes('resolved')) {
        signals.errors.push({
          summary: summary[1].trim(),
          area: area ? area[1].trim() : 'unknown',
          recurrence: recurrence ? parseInt(recurrence[1]) : 1,
          raw: block.slice(0, 200)
        });
      }
    }
  }

  // Parse feature requests
  const frPath = path.join(LEARNINGS_DIR, 'FEATURE_REQUESTS.md');
  if (fs.existsSync(frPath)) {
    const content = fs.readFileSync(frPath, 'utf8');
    const frBlocks = content.split(/^## \[FR-/m).slice(1);
    for (const block of frBlocks) {
      const summary = block.match(/### Summary\n([^\n]+)/);
      const status = block.match(/\*\*Status\*\*:\s*([^\n]+)/);
      if (summary && status && !status[1].includes('implemented')) {
        signals.featureRequests.push({ summary: summary[1].trim(), raw: block.slice(0, 200) });
      }
    }
  }

  // Parse learnings that suggest capability gaps
  const lrnPath = path.join(LEARNINGS_DIR, 'LEARNINGS.md');
  if (fs.existsSync(lrnPath)) {
    const content = fs.readFileSync(lrnPath, 'utf8');
    const lrnBlocks = content.split(/^## \[LRN-/m).slice(1);
    for (const block of lrnBlocks) {
      const summary = block.match(/### Summary\n([^\n]+)/);
      const action = block.match(/### Suggested Action\n([^\n]+)/);
      if (summary && action) {
        signals.learnings.push({
          summary: summary[1].trim(),
          suggestedAction: action[1].trim(),
          raw: block.slice(0, 200)
        });
      }
    }
  }

  // Scan agent protocols for "TODO" or gaps
  if (fs.existsSync(AGENTS_DIR)) {
    const agentDirs = fs.readdirSync(AGENTS_DIR, { withFileTypes: true }).filter(d => d.isDirectory());
    for (const dir of agentDirs) {
      const agentMd = path.join(AGENTS_DIR, dir.name, 'AGENT.md');
      if (fs.existsSync(agentMd)) {
        const content = fs.readFileSync(agentMd, 'utf8');
        const todos = content.match(/TODO[:\s].+/gi) || [];
        if (todos.length > 0) {
          signals.agentGaps.push({ agent: dir.name, todos: todos.map(t => t.trim()) });
        }
      }
    }
  }

  log(`  Found: ${signals.errors.length} unresolved errors, ${signals.featureRequests.length} feature requests, ${signals.learnings.length} learnings, ${signals.agentGaps.length} agent gaps`);
  return signals;
}

// ===== STEP 2: ANALYZE — Identify capability gaps =====

function analyzeGaps(signals) {
  log('Step 2: Analyzing gaps...');
  const gaps = [];

  // Recurring errors → need a prevention skill
  for (const err of signals.errors) {
    if (err.recurrence >= 2) {
      gaps.push({
        type: 'prevention',
        priority: 'high',
        description: `Recurring error (${err.recurrence}x): ${err.summary}`,
        area: err.area,
        source: 'errors'
      });
    }
  }

  // Feature requests → new capability needed
  for (const fr of signals.featureRequests) {
    gaps.push({
      type: 'capability',
      priority: 'medium',
      description: fr.summary,
      area: 'feature',
      source: 'feature_requests'
    });
  }

  // Learnings with actionable suggestions
  for (const lrn of signals.learnings) {
    if (lrn.suggestedAction.toLowerCase().includes('skill') ||
        lrn.suggestedAction.toLowerCase().includes('automat') ||
        lrn.suggestedAction.toLowerCase().includes('template')) {
      gaps.push({
        type: 'optimization',
        priority: 'medium',
        description: `${lrn.summary} — Action: ${lrn.suggestedAction}`,
        area: 'process',
        source: 'learnings'
      });
    }
  }

  // Agent TODOs
  for (const ag of signals.agentGaps) {
    for (const todo of ag.todos) {
      gaps.push({
        type: 'agent_enhancement',
        priority: 'low',
        description: `${ag.agent} agent: ${todo}`,
        area: ag.agent,
        source: 'agent_gaps'
      });
    }
  }

  // Sort by priority
  const priorityOrder = { high: 0, medium: 1, low: 2 };
  gaps.sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]);

  log(`  Identified ${gaps.length} capability gaps`);
  return gaps;
}

// ===== STEP 3: GENERATE — Create skill definitions =====

function generateSkillSpec(gap) {
  const slug = gap.description
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);

  return {
    name: slug,
    type: gap.type,
    priority: gap.priority,
    description: gap.description,
    area: gap.area,
    source: gap.source,
    generatedAt: new Date().toISOString(),
    status: 'proposed', // proposed → approved → deployed → active → retired
    skillPath: path.join(SKILLS_DIR, slug)
  };
}

// ===== STEP 4: WRITE REPORTS =====

function writeInsightsReport(signals, gaps, skills) {
  const report = `# Self-Improvement Insights — ${today}

## Signals Gathered
- **Unresolved errors:** ${signals.errors.length}
- **Feature requests:** ${signals.featureRequests.length}
- **Actionable learnings:** ${signals.learnings.length}
- **Agent gaps:** ${signals.agentGaps.length}

## Capability Gaps Identified (${gaps.length})

${gaps.map((g, i) => `### ${i + 1}. [${g.priority.toUpperCase()}] ${g.description}
- **Type:** ${g.type}
- **Area:** ${g.area}
- **Source:** ${g.source}
`).join('\n')}

## Proposed Skills (${skills.length})

${skills.map((s, i) => `### ${i + 1}. ${s.name}
- **Priority:** ${s.priority}
- **Description:** ${s.description}
- **Status:** ${s.status}
- **Would deploy to:** ${s.skillPath}
`).join('\n')}

## Next Steps
${skills.length > 0 ?
  `- Review proposed skills above\n- Approve high-priority skills for generation\n- Mamba will generate and deploy approved skills on next cycle` :
  `- No new skills needed at this time\n- System is operating within current capabilities\n- Will re-scan on next cycle`
}

---
*Generated by Mamba Self-Improvement System at ${new Date().toISOString()}*
`;

  const insightsPath = path.join(KNOWLEDGE_DIR, `${today}-insights.md`);
  fs.writeFileSync(insightsPath, report);
  log(`  Report written to ${insightsPath}`);
  return insightsPath;
}

function writeGapsJson(gaps, skills) {
  const gapsPath = path.join(KNOWLEDGE_DIR, `${today}-gaps.json`);
  fs.writeFileSync(gapsPath, JSON.stringify({ date: today, gaps, proposedSkills: skills, timestamp: new Date().toISOString() }, null, 2));
  log(`  Gaps JSON written to ${gapsPath}`);
  return gapsPath;
}

// ===== SKILL QUEUE — read/write persistent proposals =====

const QUEUE_PATH = path.join(KNOWLEDGE_DIR, 'skill-queue.json');

function loadQueue() {
  if (fs.existsSync(QUEUE_PATH)) {
    try { return JSON.parse(fs.readFileSync(QUEUE_PATH, 'utf8')); }
    catch (e) { return { proposals: [] }; }
  }
  return { proposals: [] };
}

function saveQueue(queue) {
  fs.writeFileSync(QUEUE_PATH, JSON.stringify(queue, null, 2));
}

// ===== STEP: DISCOVER — Proactive skill proposal =====

// Skill ideas based on what would make the pipeline better
const SKILL_IDEAS = [
  { name: 'headline-optimizer', description: 'Generates A/B testable headlines using proven copywriting frameworks (PAS, AIDA, 4U). Analyzes competitor headlines and suggests variations.', agent: 'marketing', priority: 'high' },
  { name: 'pricing-strategy', description: 'Recommends SaaS pricing tiers based on market research, competitor analysis, and willingness-to-pay data. Outputs free/pro/enterprise tier structure.', agent: 'writer', priority: 'high' },
  { name: 'seo-meta-generator', description: 'Generates optimized meta titles, descriptions, and Open Graph tags for landing pages. Ensures proper length and keyword density.', agent: 'marketing', priority: 'medium' },
  { name: 'competitor-page-analyzer', description: 'Fetches and analyzes competitor landing pages to extract: value props, pricing, social proof patterns, CTA placement, design patterns.', agent: 'marketing', priority: 'medium' },
  { name: 'error-pattern-detector', description: 'Analyzes .learnings/ERRORS.md for recurring patterns across products and generates preventive code snippets that agents can reuse.', agent: 'debugger', priority: 'medium' },
  { name: 'user-onboarding-flow', description: 'Generates first-run onboarding flows for web apps: welcome modal, feature tour, empty states with CTAs. Makes products feel polished on first visit.', agent: 'coder', priority: 'high' },
  { name: 'email-sequence-writer', description: 'Creates drip email sequences for waitlist signups: welcome, feature highlights, social proof, activation nudge. Ready to plug into SendGrid/Resend.', agent: 'content', priority: 'medium' },
  { name: 'landing-page-templates', description: 'Pre-built HTML/CSS section templates: hero with stats, feature grid, testimonial carousel, FAQ accordion, pricing table. Speeds up landing page creation 3x.', agent: 'coder', priority: 'high' },
  { name: 'analytics-tracker', description: 'Adds lightweight analytics to deployed products: page views, button clicks, form submissions. No external dependencies, stores locally. Dashboard for viewing.', agent: 'coder', priority: 'medium' },
  { name: 'social-proof-generator', description: 'Generates realistic social proof elements for landing pages: usage counters, testimonial templates, trust badges, "as seen on" sections.', agent: 'marketing', priority: 'medium' },
  { name: 'api-docs-generator', description: 'Auto-generates API documentation from Express route definitions. Outputs OpenAPI spec and a styled HTML docs page at /docs.', agent: 'coder', priority: 'low' },
  { name: 'ab-test-framework', description: 'Simple A/B testing for landing pages. Randomly assigns visitors to variants, tracks conversions, reports winner. No external tools needed.', agent: 'coder', priority: 'medium' },
  { name: 'cold-email-templates', description: 'Proven cold outreach email templates for different industries. Includes subject lines, body copy, follow-up sequences with personalization slots.', agent: 'content', priority: 'medium' },
  { name: 'product-hunt-launcher', description: 'Prepares Product Hunt launch materials: tagline, description, maker comment, first-day promotion plan, timing recommendations.', agent: 'content', priority: 'high' },
  { name: 'feedback-widget', description: 'Embeddable feedback widget for deployed products. Collects user feedback, stores locally, pipes into the iterate improvement loop.', agent: 'coder', priority: 'high' },
  { name: 'database-migration', description: 'Generates safe database migration scripts when schema changes are needed. Handles SQLite ALTER TABLE limitations with temp-table swap pattern.', agent: 'coder', priority: 'low' },
  { name: 'performance-auditor', description: 'Analyzes product code for performance issues: unoptimized queries, missing indexes, large bundle sizes, slow API responses. Suggests fixes.', agent: 'debugger', priority: 'low' },
  { name: 'accessibility-checker', description: 'Reviews HTML output for WCAG accessibility: alt text, ARIA labels, color contrast, keyboard navigation, screen reader compatibility.', agent: 'debugger', priority: 'low' },
  { name: 'stripe-integration', description: 'Adds Stripe payment processing to products: checkout session creation, webhook handling, subscription management. Ready-to-use code.', agent: 'coder', priority: 'high' },
  { name: 'waitlist-analytics', description: 'Tracks waitlist signup sources, conversion rates, geographic distribution. Generates daily reports on signup velocity and quality.', agent: 'marketing', priority: 'medium' },
];

function discoverSkill() {
  log('Step: Discover — proposing a new skill...');

  const queue = loadQueue();
  const existingNames = new Set([
    ...queue.proposals.map(p => p.name),
    ...(fs.existsSync(SKILLS_DIR) ? fs.readdirSync(SKILLS_DIR).filter(f => {
      try { return fs.statSync(path.join(SKILLS_DIR, f)).isDirectory(); } catch(e) { return false; }
    }) : [])
  ]);

  // Find a skill that hasn't been proposed or installed yet
  const available = SKILL_IDEAS.filter(s => !existingNames.has(s.name));

  if (available.length === 0) {
    log('  All known skills have been proposed or installed. No new proposals.');
    return null;
  }

  // Pick highest priority first, then random within same priority
  const priorityOrder = { high: 0, medium: 1, low: 2 };
  available.sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]);
  const topPriority = available[0].priority;
  const candidates = available.filter(s => s.priority === topPriority);
  const pick = candidates[Math.floor(Math.random() * candidates.length)];

  const proposal = {
    id: `sk-${Date.now()}`,
    name: pick.name,
    description: pick.description,
    benefit: `${pick.agent} agent becomes more capable`,
    agent: pick.agent,
    priority: pick.priority,
    source: 'proactive-discovery',
    proposedAt: new Date().toISOString(),
    status: 'proposed'
  };

  queue.proposals.push(proposal);
  saveQueue(queue);

  log(`  Proposed: ${proposal.name} (${proposal.priority}) — ${proposal.description.slice(0, 60)}...`);
  return proposal;
}

// ===== MAIN =====

function main() {
  const step = process.argv[2] === '--step' ? process.argv[3] : 'all';

  log(`Starting self-improvement cycle (${today}, step: ${step})`);
  log('='.repeat(50));

  if (!fs.existsSync(KNOWLEDGE_DIR)) fs.mkdirSync(KNOWLEDGE_DIR, { recursive: true });

  // Discover mode — just propose one skill and exit
  if (step === 'discover') {
    discoverSkill();
    log('Discover step complete.');
    return;
  }

  // Step 1: Research
  const signals = gatherSignals();

  if (step === 'research') {
    writeInsightsReport(signals, [], []);
    log('Research step complete.');
    return;
  }

  // Step 2: Analyze
  const gaps = analyzeGaps(signals);

  if (step === 'analyze') {
    writeInsightsReport(signals, gaps, []);
    writeGapsJson(gaps, []);
    log('Analysis step complete.');
    return;
  }

  // Step 3: Generate skill specs from gaps
  const skills = gaps
    .filter(g => g.priority === 'high' || g.priority === 'medium')
    .slice(0, 3)
    .map(g => generateSkillSpec(g));

  // Step 4: Write reports
  writeInsightsReport(signals, gaps, skills);
  writeGapsJson(gaps, skills);

  // Step 5: Also run a discover cycle
  discoverSkill();

  log('='.repeat(50));
  log(`Cycle complete: ${gaps.length} gaps, ${skills.length} from gaps, +1 proactive proposal`);
}

main();
