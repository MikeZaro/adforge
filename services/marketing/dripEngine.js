/**
 * Drip Email Engine — Sends scheduled email sequences to waitlist signups.
 * Nurtures leads from signup to customer with a multi-touch email campaign.
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR, CONFIG_DIR } = require('../../shared/config');

const WAITLIST_DIR = path.join(BASE_DIR, 'products', 'waitlists');
const TEMPLATES_DIR = path.join(BASE_DIR, 'templates', 'drip-emails');

// Default drip sequence — days after signup
const DEFAULT_SEQUENCE = [
  { step: 1, dayOffset: 2, template: 'day-2-pain.html', subject: '{{PRODUCT_NAME}}: The real cost of {{PROBLEM_SHORT}}' },
  { step: 2, dayOffset: 5, template: 'day-5-preview.html', subject: 'Sneak peek: what {{PRODUCT_NAME}} does differently' },
  { step: 3, dayOffset: 10, template: 'day-10-proof.html', subject: '{{SIGNUP_COUNT}} people are waiting for {{PRODUCT_NAME}}' },
  { step: 4, dayOffset: 14, template: 'day-14-urgency.html', subject: '{{PRODUCT_NAME}} is launching soon — are you in?' },
  { step: 5, dayOffset: 0, template: 'launch.html', subject: '{{PRODUCT_NAME}} is LIVE — claim your early access', trigger: 'launch' }
];

// Compressed sequence for hot leads
const HOT_SEQUENCE = [
  { step: 1, dayOffset: 1, template: 'day-2-pain.html', subject: '{{PRODUCT_NAME}}: The real cost of {{PROBLEM_SHORT}}' },
  { step: 2, dayOffset: 3, template: 'day-5-preview.html', subject: 'Sneak peek: what {{PRODUCT_NAME}} does differently' },
  { step: 3, dayOffset: 5, template: 'day-10-proof.html', subject: 'You\'re on the VIP list for {{PRODUCT_NAME}}' },
  { step: 4, dayOffset: 7, template: 'day-14-urgency.html', subject: '{{PRODUCT_NAME}} launches this week' }
];

// Extended sequence for cold leads
const COLD_SEQUENCE = [
  { step: 1, dayOffset: 5, template: 'day-2-pain.html', subject: '{{PRODUCT_NAME}}: Are you still dealing with {{PROBLEM_SHORT}}?' },
  { step: 2, dayOffset: 14, template: 'day-5-preview.html', subject: 'Here\'s what {{PRODUCT_NAME}} can do for you' },
  { step: 3, dayOffset: 30, template: 'day-14-urgency.html', subject: 'Last chance: {{PRODUCT_NAME}} early access closing soon' }
];

function getSequenceForTier(tier) {
  if (tier === 'hot') return HOT_SEQUENCE;
  if (tier === 'cold') return COLD_SEQUENCE;
  return DEFAULT_SEQUENCE;
}

function loadWaitlist(slug) {
  const file = path.join(WAITLIST_DIR, `${slug}.json`);
  if (!fs.existsSync(file)) return [];
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return []; }
}

function saveWaitlist(slug, entries) {
  if (!fs.existsSync(WAITLIST_DIR)) fs.mkdirSync(WAITLIST_DIR, { recursive: true });
  fs.writeFileSync(path.join(WAITLIST_DIR, `${slug}.json`), JSON.stringify(entries, null, 2), 'utf8');
}

/**
 * Initialize drip state for a new signup.
 */
function initDripState(entry, tier) {
  const sequence = getSequenceForTier(tier || entry.leadTier || 'warm');
  const signupDate = new Date(entry.date || Date.now());
  const firstStep = sequence[0];
  const nextSend = new Date(signupDate.getTime() + firstStep.dayOffset * 24 * 60 * 60 * 1000);

  entry.drip = {
    sequence: tier || entry.leadTier || 'default',
    step: 0,
    lastSentAt: null,
    nextSendAt: nextSend.toISOString(),
    completed: false,
    paused: false,
    sentEmails: []
  };
  return entry;
}

/**
 * Get the email template for a drip step.
 * Checks product-specific templates first, falls back to generic.
 */
function getDripTemplate(slug, date, templateName) {
  // Check for product-specific template
  const productDir = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content', 'drip-emails');
  const productTemplate = path.join(productDir, templateName);
  if (fs.existsSync(productTemplate)) {
    return fs.readFileSync(productTemplate, 'utf8');
  }

  // Fall back to generic template
  const genericTemplate = path.join(TEMPLATES_DIR, templateName);
  if (fs.existsSync(genericTemplate)) {
    return fs.readFileSync(genericTemplate, 'utf8');
  }

  return null;
}

/**
 * Substitute placeholders in email template.
 */
function fillTemplate(template, vars) {
  let filled = template;
  for (const [key, value] of Object.entries(vars)) {
    filled = filled.split(`{{${key}}}`).join(value || '');
  }
  return filled;
}

/**
 * Get product context for template filling.
 */
function getProductContext(slug, date) {
  const context = { PRODUCT_NAME: slug, PROBLEM_SHORT: 'this problem', SIGNUP_COUNT: '0', LANDING_URL: '', LIVE_URL: '' };

  // Try to read marketing plan for product name and problem
  const marketingPath = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'MARKETING-PLAN.md');
  if (fs.existsSync(marketingPath)) {
    const content = fs.readFileSync(marketingPath, 'utf8');
    const nameMatch = content.match(/# Marketing.*?:\s*(.+)/i) || content.match(/\*\*Product:\*\*\s*(.+)/i);
    if (nameMatch) context.PRODUCT_NAME = nameMatch[1].trim();
    const painMatch = content.match(/\*\*Pain statement:\*\*\s*(.+)/i) || content.match(/\*\*Problem:\*\*\s*(.+)/i);
    if (painMatch) context.PROBLEM_SHORT = painMatch[1].trim().substring(0, 60);
  }

  // Get signup count
  const waitlist = loadWaitlist(slug);
  context.SIGNUP_COUNT = String(waitlist.length);

  // Get landing URL
  try {
    const { loadPipelineState } = require('../pipeline/pipelineState');
    const state = loadPipelineState();
    if (state[date] && state[date].landingPage) {
      context.LANDING_URL = state[date].landingPage.liveUrl || '';
    }
    if (state[date] && state[date].deploy && state[date].deploy.liveUrl) {
      context.LIVE_URL = state[date].deploy.liveUrl;
    }
  } catch (e) { /* ignore */ }

  return context;
}

/**
 * Find the date key for a given slug in pipeline state.
 */
function findDateForSlug(slug) {
  try {
    const { loadPipelineState } = require('../pipeline/pipelineState');
    const state = loadPipelineState();
    for (const [date, ds] of Object.entries(state)) {
      if (ds && ds.slug === slug) return date;
    }
  } catch (e) { /* ignore */ }
  return null;
}

/**
 * Process the drip queue — send emails that are due.
 * Called every 15 minutes by the scheduler.
 */
async function processDripQueue() {
  let emailService;
  try {
    emailService = require('../integrations/emailService');
    if (!emailService.canSendEmail()) return 0;
  } catch (e) { return 0; }

  const now = new Date();
  let sent = 0;

  // Iterate all waitlist files
  if (!fs.existsSync(WAITLIST_DIR)) return 0;
  const files = fs.readdirSync(WAITLIST_DIR).filter(f => f.endsWith('.json'));

  for (const file of files) {
    const slug = file.replace('.json', '');
    const entries = loadWaitlist(slug);
    let modified = false;
    const date = findDateForSlug(slug);
    if (!date) continue;

    for (const entry of entries) {
      if (!entry.drip) continue;
      if (entry.drip.completed || entry.drip.paused) continue;
      if (!entry.drip.nextSendAt) continue;

      const nextSend = new Date(entry.drip.nextSendAt);
      if (nextSend > now) continue;

      // Time to send the next drip email
      const sequence = getSequenceForTier(entry.drip.sequence);
      const stepIndex = entry.drip.step;
      if (stepIndex >= sequence.length) {
        entry.drip.completed = true;
        modified = true;
        continue;
      }

      const step = sequence[stepIndex];

      // Skip launch emails unless product is actually launched
      if (step.trigger === 'launch') {
        try {
          const { loadPipelineState } = require('../pipeline/pipelineState');
          const state = loadPipelineState();
          if (!state[date] || !state[date].deploy || state[date].deploy.status !== 'complete') {
            continue; // Don't send launch email yet
          }
        } catch (e) { continue; }
      }

      const template = getDripTemplate(slug, date, step.template);
      if (!template) {
        console.log(`[drip] Template not found: ${step.template} for ${slug}, skipping step ${stepIndex}`);
        // Advance to next step anyway
        advanceDripStep(entry, sequence);
        modified = true;
        continue;
      }

      const context = getProductContext(slug, date);
      const html = fillTemplate(template, context);
      const subject = fillTemplate(step.subject, context);

      try {
        await emailService.sendLifecycleEmail({
          to: entry.email,
          subject,
          body: html,
          productName: context.PRODUCT_NAME
        });

        entry.drip.sentEmails.push({ step: stepIndex, template: step.template, sentAt: now.toISOString() });
        advanceDripStep(entry, sequence);
        sent++;
        modified = true;
        console.log(`[drip] Sent step ${stepIndex} (${step.template}) to ${entry.email} for ${slug}`);
      } catch (e) {
        console.error(`[drip] Failed to send to ${entry.email}:`, e.message);
      }
    }

    if (modified) saveWaitlist(slug, entries);
  }

  if (sent > 0) console.log(`[drip] Processed queue: ${sent} emails sent`);
  return sent;
}

/**
 * Advance a signup to the next drip step.
 */
function advanceDripStep(entry, sequence) {
  const nextStep = entry.drip.step + 1;
  if (nextStep >= sequence.length) {
    entry.drip.completed = true;
    entry.drip.step = nextStep;
    return;
  }

  entry.drip.step = nextStep;
  entry.drip.lastSentAt = new Date().toISOString();

  const nextStepDef = sequence[nextStep];
  if (nextStepDef.trigger === 'launch') {
    // Launch emails don't have a fixed schedule — checked each cycle
    entry.drip.nextSendAt = new Date(Date.now() + 60 * 60 * 1000).toISOString(); // check again in 1hr
  } else {
    const signupDate = new Date(entry.date || Date.now());
    entry.drip.nextSendAt = new Date(signupDate.getTime() + nextStepDef.dayOffset * 24 * 60 * 60 * 1000).toISOString();
  }
}

/**
 * Get drip status summary for a product.
 */
function getDripSummary(slug) {
  const entries = loadWaitlist(slug);
  const withDrip = entries.filter(e => e.drip);
  return {
    total: entries.length,
    inDrip: withDrip.filter(e => !e.drip.completed && !e.drip.paused).length,
    completed: withDrip.filter(e => e.drip.completed).length,
    paused: withDrip.filter(e => e.drip.paused).length,
    noDrip: entries.length - withDrip.length
  };
}

/**
 * Generate product-specific drip emails using the drip-writer agent.
 * Injects email performance intelligence so the agent learns from past results.
 */
async function generateProductDripEmails(slug, date) {
  const { spawnAgent } = require('../agents/agentService');
  const productDir = path.join(BASE_DIR, 'products', `${date}-${slug}`);
  const dripDir = path.join(productDir, 'content', 'drip-emails');

  // Skip if product-specific drip emails already exist
  if (fs.existsSync(path.join(dripDir, 'day-2-pain.html'))) return null;

  const agentPromptPath = path.join(BASE_DIR, 'agents', 'drip-writer', 'AGENT.md');
  if (!fs.existsSync(agentPromptPath)) return null;

  const agentPrompt = fs.readFileSync(agentPromptPath, 'utf8');

  // Gather email intelligence
  let emailIntel = '';
  try {
    const { getEmailIntelligence } = require('../integrations/emailService');
    emailIntel = getEmailIntelligence();
  } catch (e) { /* ignore */ }

  let playbook = '';
  try {
    const { getMarketingPlaybook } = require('../pipeline/marketingIntelligence');
    playbook = getMarketingPlaybook();
  } catch (e) { /* ignore */ }

  const task = `${agentPrompt}

---

## CONTEXT FOR THIS PRODUCT

Read these files for product details:
- ${path.join(productDir, 'MARKETING-PLAN.md').replace(/\\/g, '/')}
- ${path.join(productDir, 'PRODUCT-BRIEF.md').replace(/\\/g, '/')}
- ${path.join(BASE_DIR, 'research', `${date}-pain-points.md`).replace(/\\/g, '/')}

Write all 5 email files to: ${dripDir.replace(/\\/g, '/')}

${emailIntel ? `## EMAIL PERFORMANCE DATA (learn from this)\n${emailIntel}\nUse the best-performing subject patterns. Avoid patterns with low reply rates.\n` : ''}
${playbook ? `## MARKETING PLAYBOOK\n${playbook}\n` : ''}
Go.`;

  if (!fs.existsSync(dripDir)) fs.mkdirSync(dripDir, { recursive: true });

  const runId = await spawnAgent(
    `drip-writer-${date}-${slug.substring(0, 20)}`,
    'claude-haiku-4-5',
    600,
    task,
    'content',
    'low'
  );

  if (runId) console.log(`[drip] Product-specific drip emails spawned for ${slug}`);
  return runId;
}

module.exports = {
  processDripQueue,
  initDripState,
  getDripTemplate,
  getDripSummary,
  getSequenceForTier,
  findDateForSlug,
  generateProductDripEmails,
  DEFAULT_SEQUENCE,
  HOT_SEQUENCE,
  COLD_SEQUENCE
};
