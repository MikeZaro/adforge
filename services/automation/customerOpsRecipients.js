const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { normalizeWaitlistData } = require('../integrations/waitlistService');

const WAITLIST_DIR = path.join(BASE_DIR, 'products', 'waitlists');
const SUPPORT_DIR = path.join(BASE_DIR, 'dashboard', 'support');
const BUILDS_DIR = path.join(BASE_DIR, 'builds');
const PROXY_DB_PATH = path.join(BASE_DIR, 'services', 'proxy', 'data', 'proxy.db');

function uniqEmails(items = []) {
  const seen = new Set();
  const out = [];
  for (const value of items) {
    const email = String(value || '').trim().toLowerCase();
    if (!email || !email.includes('@') || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

function loadWaitlistEntries(slug) {
  if (!slug) return [];
  const file = path.join(WAITLIST_DIR, `${slug}.json`);
  if (!fs.existsSync(file)) return [];
  try {
    return normalizeWaitlistData(JSON.parse(fs.readFileSync(file, 'utf8'))).emails;
  } catch (_) {
    return [];
  }
}

function loadSupportEmails(slug) {
  if (!slug || !fs.existsSync(SUPPORT_DIR)) return [];
  try {
    return fs.readdirSync(SUPPORT_DIR)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        try {
          return JSON.parse(fs.readFileSync(path.join(SUPPORT_DIR, name), 'utf8'));
        } catch (_) {
          return null;
        }
      })
      .filter((entry) => entry && entry.slug === slug && entry.status !== 'answered' && entry.customerEmail)
      .map((entry) => entry.customerEmail);
  } catch (_) {
    return [];
  }
}

function getBuildDbPath(slug) {
  if (!slug || !fs.existsSync(BUILDS_DIR)) return null;
  const dirs = fs.readdirSync(BUILDS_DIR, { withFileTypes: true })
    .filter((dirent) => dirent.isDirectory() && dirent.name.endsWith(`-${slug}`))
    .sort((a, b) => b.name.localeCompare(a.name));

  for (const dirent of dirs) {
    const dbPath = path.join(BUILDS_DIR, dirent.name, 'data', 'app.db');
    if (fs.existsSync(dbPath)) return dbPath;
  }
  return null;
}

async function loadAppUserBuckets(slug) {
  const dbPath = getBuildDbPath(slug);
  if (!dbPath) return {
    users: [],
    preAuthSignupNudge: [],
    activatedNotRepeated: [],
    signedUpNotActivated: [],
    dormant: [],
    paidAtRisk: []
  };

  let SQL;
  try {
    SQL = require('sql.js');
  } catch (_) {
    return {
      users: [],
      preAuthSignupNudge: [],
      activatedNotRepeated: [],
      signedUpNotActivated: [],
      dormant: [],
      paidAtRisk: []
    };
  }

  try {
    const SQLLib = await SQL();
    const db = new SQLLib.Database(fs.readFileSync(dbPath));
    const userRows = db.exec('SELECT id, email, has_payment_method, last_seen FROM users_local');
    const preAuthRows = db.exec('SELECT email, converted FROM pre_auth_leads WHERE email IS NOT NULL AND email != \'\'');
    const analyticsRows = db.exec('SELECT user_id, event, created_at FROM analytics_events WHERE user_id IS NOT NULL');

    const users = (userRows[0] && userRows[0].values ? userRows[0].values : []).map(([id, email, hasPaymentMethod, lastSeen]) => ({
      id,
      email,
      hasPaymentMethod: Number(hasPaymentMethod || 0) === 1,
      lastSeen
    }));

    const eventsByUser = new Map();
    for (const [userId, event, createdAt] of ((analyticsRows[0] && analyticsRows[0].values) || [])) {
      if (!eventsByUser.has(userId)) eventsByUser.set(userId, []);
      eventsByUser.get(userId).push({ event, createdAt });
    }

    const now = Date.now();
    const daysSince = (iso) => {
      const ts = new Date(iso || 0).getTime();
      if (!Number.isFinite(ts) || ts <= 0) return Infinity;
      return Math.abs(now - ts) / (1000 * 60 * 60 * 24);
    };

    const activatedEvents = new Set(['activation_started', 'core_action_submitted', 'core_action_completed']);
    const repeatEvents = new Set(['repeat_usage', 'core_action_completed_repeat']);

    const activatedNotRepeated = [];
    const signedUpNotActivated = [];
    const dormant = [];
    const paidAtRisk = [];
    const preAuthSignupNudge = ((preAuthRows[0] && preAuthRows[0].values) || [])
      .filter(([email, converted]) => email && Number(converted || 0) !== 1)
      .map(([email]) => email);

    for (const user of users) {
      const events = eventsByUser.get(user.id) || [];
      const hasActivated = events.some((entry) => activatedEvents.has(entry.event));
      const hasRepeated = events.some((entry) => repeatEvents.has(entry.event));
      const recentRepeat = events.some((entry) => repeatEvents.has(entry.event) && daysSince(entry.createdAt) <= 7);
      const recentlyActive = events.some((entry) => daysSince(entry.createdAt) <= 30) || daysSince(user.lastSeen) <= 30;

      if (!hasActivated) signedUpNotActivated.push(user.email);
      if (hasActivated && !hasRepeated) activatedNotRepeated.push(user.email);
      if (!recentlyActive) dormant.push(user.email);
      if (user.hasPaymentMethod && !recentRepeat) paidAtRisk.push(user.email);
    }

    return {
      users,
      preAuthSignupNudge: uniqEmails(preAuthSignupNudge),
      activatedNotRepeated: uniqEmails(activatedNotRepeated),
      signedUpNotActivated: uniqEmails(signedUpNotActivated),
      dormant: uniqEmails(dormant),
      paidAtRisk: uniqEmails(paidAtRisk)
    };
  } catch (_) {
    return {
      users: [],
      preAuthSignupNudge: [],
      activatedNotRepeated: [],
      signedUpNotActivated: [],
      dormant: [],
      paidAtRisk: []
    };
  }
}

async function loadProxyUsersBySlug() {
  if (!fs.existsSync(PROXY_DB_PATH)) return {};
  let SQL;
  try {
    SQL = require('sql.js');
  } catch (_) {
    return {};
  }

  try {
    const SQLLib = await SQL();
    const db = new SQLLib.Database(fs.readFileSync(PROXY_DB_PATH));
    const rows = db.exec(`
      SELECT email, subscription_product_slug, subscription_status
      FROM users
      WHERE subscription_product_slug IS NOT NULL AND subscription_product_slug != ''
    `);
    const bySlug = {};
    for (const [email, slug, status] of ((rows[0] && rows[0].values) || [])) {
      if (!bySlug[slug]) bySlug[slug] = [];
      bySlug[slug].push({ email, status: status || null });
    }
    return bySlug;
  } catch (_) {
    return {};
  }
}

function getActiveProxyEmails(proxyUsers = []) {
  return proxyUsers
    .filter((entry) => ['active', 'trialing', 'checkout_completed', 'payment_method_added'].includes(entry.status))
    .map((entry) => entry.email);
}

async function resolveRecipientsForAction(action, context = {}) {
  const slug = action && action.slug;
  if (!slug) {
    return { recipients: [], source: 'none', resolution: 'missing_slug' };
  }

  const waitlist = context.waitlist || loadWaitlistEntries(slug);
  const supportEmails = context.supportEmails || loadSupportEmails(slug);
  const appBuckets = context.appBuckets || await loadAppUserBuckets(slug);
  const proxyUsersBySlug = context.proxyUsersBySlug || await loadProxyUsersBySlug();
  const proxyUsers = proxyUsersBySlug[slug] || [];

  let recipients = [];
  let source = 'mixed';

  switch (action.type) {
    case 'signup_nudge':
      recipients = appBuckets.preAuthSignupNudge || [];
      source = 'pre_auth_leads';
      break;
    case 'activation_nudge':
      recipients = appBuckets.signedUpNotActivated || [];
      source = 'app_users';
      break;
    case 'repeat_use_nudge':
      recipients = appBuckets.activatedNotRepeated || [];
      source = 'app_users';
      break;
    case 'dormant_reengagement':
      recipients = appBuckets.dormant || [];
      source = 'app_users';
      break;
    case 'reactivation_nudge':
      recipients = uniqEmails([
        ...proxyUsers
          .filter((entry) => entry.status === 'canceled')
          .map((entry) => entry.email),
        ...(appBuckets.dormant || [])
      ]);
      source = 'billing_and_app_users';
      break;
    case 'churn_rescue':
      recipients = uniqEmails([
        ...proxyUsers
          .filter((entry) => entry.status === 'past_due' || entry.status === 'unpaid' || entry.status === 'canceled')
          .map((entry) => entry.email),
        ...(appBuckets.paidAtRisk || [])
      ]);
      source = 'billing_and_app_users';
      break;
    case 'expansion_prompt':
      recipients = uniqEmails([
        ...getActiveProxyEmails(proxyUsers),
        ...(appBuckets.activatedNotRepeated || [])
      ]);
      source = 'billing_and_app_users';
      break;
    case 'pilot_followup':
      recipients = waitlist.filter((entry) => entry.pilotInterest).map((entry) => entry.email);
      source = 'waitlist';
      break;
    case 'support_followup':
      recipients = supportEmails;
      source = 'support';
      break;
    case 'community_question_followup':
    case 'community_complaint_response':
      recipients = [];
      source = 'community_threads';
      break;
    default:
      recipients = [];
      source = 'unknown';
      break;
  }

  const uniqueRecipients = uniqEmails(recipients);
  return {
    recipients: uniqueRecipients,
    recipientCount: uniqueRecipients.length,
    source,
    resolution: uniqueRecipients.length
      ? 'resolved'
      : (source === 'community_threads' ? 'aggregate_public_threads' : 'no_recipients')
  };
}

async function enrichCustomerOpsRecipients(actions = []) {
  const proxyUsersBySlug = await loadProxyUsersBySlug();
  const waitlistCache = new Map();
  const supportCache = new Map();
  const appBucketCache = new Map();

  const enriched = [];
  for (const action of actions) {
    const slug = action.slug;
    if (!waitlistCache.has(slug)) waitlistCache.set(slug, loadWaitlistEntries(slug));
    if (!supportCache.has(slug)) supportCache.set(slug, loadSupportEmails(slug));
    if (!appBucketCache.has(slug)) appBucketCache.set(slug, await loadAppUserBuckets(slug));

    const recipientInfo = await resolveRecipientsForAction(action, {
      waitlist: waitlistCache.get(slug),
      supportEmails: supportCache.get(slug),
      appBuckets: appBucketCache.get(slug),
      proxyUsersBySlug
    });

    enriched.push({
      ...action,
      recipients: recipientInfo.recipients,
      recipientCount: recipientInfo.recipientCount,
      recipientSource: recipientInfo.source,
      recipientResolution: recipientInfo.resolution
    });
  }

  return enriched;
}

module.exports = {
  enrichCustomerOpsRecipients,
  resolveRecipientsForAction
};
