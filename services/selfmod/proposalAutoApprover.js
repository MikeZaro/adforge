/**
 * Proposal Auto-Approver — Risk-scored automatic approval for safe proposals.
 * Scans skill-queue.json, classifies risk, auto-approves low-risk proposals.
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { classifyRisk } = require('./riskConfig');

const SKILL_QUEUE_FILE = path.join(BASE_DIR, 'knowledge', 'skill-queue.json');
const CONFIG_FILE = path.join(BASE_DIR, 'knowledge', 'auto-approve-config.json');

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch (e) { /* ignore */ }
  return { enabled: true, maxAutoApprovalsPerDay: 3, allowedTypes: ['skill', 'pattern', 'tool'], blockedTypes: ['integration'], requireManualForPipelineJS: true, dismissStaleAfterDays: 7 };
}

function loadQueue() {
  try {
    if (fs.existsSync(SKILL_QUEUE_FILE)) {
      const data = JSON.parse(fs.readFileSync(SKILL_QUEUE_FILE, 'utf8'));
      return Array.isArray(data) ? data : (data.proposals || []);
    }
  } catch (e) { /* ignore */ }
  return [];
}

function saveQueue(queue) {
  try {
    if (fs.existsSync(SKILL_QUEUE_FILE)) {
      const existing = JSON.parse(fs.readFileSync(SKILL_QUEUE_FILE, 'utf8'));
      if (!Array.isArray(existing) && existing.proposals) {
        existing.proposals = queue;
        fs.writeFileSync(SKILL_QUEUE_FILE, JSON.stringify(existing, null, 2), 'utf8');
        return;
      }
    }
    fs.writeFileSync(SKILL_QUEUE_FILE, JSON.stringify({ proposals: queue }, null, 2), 'utf8');
  } catch (e) { console.error('[auto-approve] Failed to save queue:', e.message); }
}

// Map target areas to the files they'd affect
const TARGET_FILE_MAP = {
  research: 'agents/researcher/AGENT.md',
  build: 'agents/coder/AGENT.md',
  debug: 'agents/debugger/AGENT.md',
  marketing: 'agents/marketing/AGENT.md',
  distribution: 'agents/content/AGENT.md',
  iteration: 'agents/debugger/AGENT.md'
};

/**
 * Classify the risk of a proposal based on type, target, and implementation text.
 */
function classifyProposalRisk(proposal) {
  const type = (proposal.type || '').toLowerCase();
  const area = (proposal.targetArea || '').toLowerCase();
  const impl = (proposal.implementation || '').toLowerCase();

  // Skills are always low risk (additive, new directory only)
  if (type === 'skill') return 'low';

  // Patterns targeting agent AGENT.md files are low risk
  if (type === 'pattern') {
    const targetFile = TARGET_FILE_MAP[area];
    if (targetFile) return classifyRisk(targetFile); // Uses riskConfig — AGENT.md = 'low'

    // Check if implementation mentions pipeline, scheduler, or shared code
    if (/pipeline|scheduler|pipelineservice|stephandlers|shared\/config/i.test(impl)) return 'high';
    if (/self-improvement|selfmod|selfattach/i.test(area)) return 'high';

    return 'medium';
  }

  // Tools: npm install is medium, config changes are critical
  if (type === 'tool') {
    if (/ecosystem|config\.js|shared\/config/i.test(impl)) return 'critical';
    if (/npm install|package/i.test(impl)) return 'medium';
    return 'medium';
  }

  // Integrations: new files are medium, modifications or secrets are high
  if (type === 'integration') {
    if (/api.?key|secret|token|credential|password/i.test(impl)) return 'high';
    if (/new file|create.*service/i.test(impl)) return 'medium';
    return 'high';
  }

  return 'high'; // Unknown type — be cautious
}

/**
 * Scan the proposal queue and auto-approve safe proposals.
 * Returns number of proposals approved.
 */
function scanAndApprove() {
  const config = loadConfig();
  if (!config.enabled) return 0;

  const queue = loadQueue();
  const today = new Date().toISOString().split('T')[0];
  let approvedToday = 0;
  let changed = false;

  // Count already-approved today
  for (const p of queue) {
    if (p.approvedAt && p.approvedAt.startsWith(today)) approvedToday++;
  }

  for (const proposal of queue) {
    if (proposal.status !== 'proposed') continue;

    // Check daily limit
    if (approvedToday >= config.maxAutoApprovalsPerDay) break;

    const type = (proposal.type || '').toLowerCase();

    // Check if type is blocked
    if (config.blockedTypes && config.blockedTypes.includes(type)) {
      proposal.status = 'needs-review';
      proposal.reviewReason = `Type "${type}" requires manual approval`;
      changed = true;
      continue;
    }

    // Check if type is in allowed list
    if (config.allowedTypes && !config.allowedTypes.includes(type)) {
      proposal.status = 'needs-review';
      proposal.reviewReason = `Type "${type}" not in auto-approve list`;
      changed = true;
      continue;
    }

    // Classify risk
    const risk = classifyProposalRisk(proposal);

    if (risk === 'low') {
      // Auto-approve immediately
      proposal.status = 'approved';
      proposal.approvedAt = new Date().toISOString();
      proposal.approvalMethod = 'auto';
      proposal.riskLevel = risk;
      approvedToday++;
      changed = true;
      console.log(`[auto-approve] Approved: [${type}] ${proposal.name} (risk: ${risk})`);
    } else if (risk === 'medium') {
      // Auto-approve medium risk for allowed types
      proposal.status = 'approved';
      proposal.approvedAt = new Date().toISOString();
      proposal.approvalMethod = 'auto';
      proposal.riskLevel = risk;
      approvedToday++;
      changed = true;
      console.log(`[auto-approve] Approved (medium risk): [${type}] ${proposal.name}`);
    } else {
      // High/critical → needs manual review
      proposal.status = 'needs-review';
      proposal.reviewReason = `Risk level "${risk}" requires manual approval`;
      proposal.riskLevel = risk;
      changed = true;
      console.log(`[auto-approve] Flagged for review: [${type}] ${proposal.name} (risk: ${risk})`);
    }
  }

  // Dismiss stale proposals
  const staleDays = config.dismissStaleAfterDays || 7;
  const staleThreshold = Date.now() - (staleDays * 24 * 60 * 60 * 1000);
  for (const proposal of queue) {
    if (proposal.status === 'needs-review' && proposal.proposedAt) {
      if (new Date(proposal.proposedAt).getTime() < staleThreshold) {
        proposal.status = 'dismissed';
        proposal.dismissReason = `Stale after ${staleDays} days without manual review`;
        changed = true;
        console.log(`[auto-approve] Dismissed stale: ${proposal.name}`);
      }
    }
  }

  if (changed) saveQueue(queue);
  return approvedToday;
}

module.exports = { scanAndApprove, classifyProposalRisk };
