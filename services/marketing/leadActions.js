/**
 * Lead Score Trigger Actions — Automatically responds to lead score changes.
 * Hot leads get VIP treatment, cold leads get re-engagement, referrers get perks.
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');

const WAITLIST_DIR = path.join(BASE_DIR, 'products', 'waitlists');
const TEMPLATES_DIR = path.join(BASE_DIR, 'templates', 'drip-emails');

function loadWaitlist(slug) {
  const file = path.join(WAITLIST_DIR, `${slug}.json`);
  if (!fs.existsSync(file)) return [];
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return []; }
}

function saveWaitlist(slug, entries) {
  fs.writeFileSync(path.join(WAITLIST_DIR, `${slug}.json`), JSON.stringify(entries, null, 2), 'utf8');
}

function daysSince(isoDate) {
  if (!isoDate) return Infinity;
  return (Date.now() - new Date(isoDate).getTime()) / (1000 * 60 * 60 * 24);
}

/**
 * Process lead score actions for a product.
 * Called after drip queue processing.
 */
async function processLeadScoreActions(slug) {
  let emailService;
  try {
    emailService = require('../integrations/emailService');
    if (!emailService.canSendEmail()) return 0;
  } catch (e) { return 0; }

  const entries = loadWaitlist(slug);
  if (entries.length === 0) return 0;

  let actions = 0;
  let modified = false;

  // Find date for product context
  let date = null;
  let productName = slug;
  let problemShort = 'this problem';
  let landingUrl = '';

  try {
    const { loadPipelineState } = require('../pipeline/pipelineState');
    const state = loadPipelineState();
    for (const [d, ds] of Object.entries(state)) {
      if (ds && ds.slug === slug) {
        date = d;
        productName = ds.topProduct || slug;
        if (ds.landingPage) landingUrl = ds.landingPage.liveUrl || '';
        break;
      }
    }
  } catch (e) { /* ignore */ }

  for (const entry of entries) {
    if (!entry.leadActions) entry.leadActions = { vipSent: false, reEngageSent: false, ambassadorSent: false };
    const la = entry.leadActions;
    const tier = entry.leadTier || 'cold';
    const signupDays = daysSince(entry.date);

    // === HOT LEAD (7+): Send VIP email ===
    if (tier === 'hot' && !la.vipSent) {
      try {
        const template = fs.readFileSync(path.join(TEMPLATES_DIR, 'vip-access.html'), 'utf8');
        const html = template
          .split('{{PRODUCT_NAME}}').join(productName)
          .split('{{PROBLEM_SHORT}}').join(problemShort)
          .split('{{LANDING_URL}}').join(landingUrl);

        await emailService.sendLifecycleEmail({
          to: entry.email,
          subject: `[VIP] You've been selected for early access to ${productName}`,
          body: html,
          productName
        });

        la.vipSent = true;
        la.vipSentAt = new Date().toISOString();
        actions++;
        modified = true;
        console.log(`[lead-actions] VIP email sent to ${entry.email} (score: ${entry.leadScore})`);

        // Compress drip sequence for hot leads
        if (entry.drip && entry.drip.sequence !== 'hot') {
          entry.drip.sequence = 'hot';
          console.log(`[lead-actions] Drip compressed to hot sequence for ${entry.email}`);
        }
      } catch (e) {
        console.error(`[lead-actions] VIP email failed for ${entry.email}:`, e.message);
      }
    }

    // === COLD LEAD after 14 days: Re-engagement ===
    if (tier === 'cold' && signupDays >= 14 && !la.reEngageSent) {
      try {
        const template = fs.readFileSync(path.join(TEMPLATES_DIR, 're-engage.html'), 'utf8');
        const html = template
          .split('{{PRODUCT_NAME}}').join(productName)
          .split('{{PROBLEM_SHORT}}').join(problemShort)
          .split('{{LANDING_URL}}').join(landingUrl);

        await emailService.sendLifecycleEmail({
          to: entry.email,
          subject: `Still interested in ${productName}?`,
          body: html,
          productName
        });

        la.reEngageSent = true;
        la.reEngageSentAt = new Date().toISOString();
        actions++;
        modified = true;
        console.log(`[lead-actions] Re-engage email sent to ${entry.email}`);

        // Pause drip for cold leads after re-engage
        if (entry.drip) entry.drip.paused = true;
      } catch (e) {
        console.error(`[lead-actions] Re-engage email failed for ${entry.email}:`, e.message);
      }
    }

    // === REFERRER (3+ referrals): Ambassador email ===
    if ((entry.referralCount || 0) >= 3 && !la.ambassadorSent) {
      try {
        await emailService.sendLifecycleEmail({
          to: entry.email,
          subject: `You're a ${productName} ambassador!`,
          body: `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:40px;background:#1a1a2e;color:#e0e0e0;border-radius:12px;">
            <h1>You've referred ${entry.referralCount} people!</h1>
            <p>That makes you one of our top ambassadors for ${productName}.</p>
            <p>As a thank you, you'll get:</p>
            <ul><li>Lifetime founding member pricing</li><li>Priority feature requests</li><li>Direct line to the founder</li></ul>
            <p>Keep sharing — you're helping build something great.</p>
          </div>`,
          productName
        });

        la.ambassadorSent = true;
        la.ambassadorSentAt = new Date().toISOString();
        actions++;
        modified = true;
        console.log(`[lead-actions] Ambassador email sent to ${entry.email} (${entry.referralCount} referrals)`);
      } catch (e) {
        console.error(`[lead-actions] Ambassador email failed:`, e.message);
      }
    }
  }

  if (modified) saveWaitlist(slug, entries);
  return actions;
}

/**
 * Process lead actions across all products.
 */
async function processAllLeadActions() {
  if (!fs.existsSync(WAITLIST_DIR)) return 0;
  let total = 0;

  for (const file of fs.readdirSync(WAITLIST_DIR).filter(f => f.endsWith('.json'))) {
    const slug = file.replace('.json', '');
    total += await processLeadScoreActions(slug);
  }

  return total;
}

module.exports = { processLeadScoreActions, processAllLeadActions };
