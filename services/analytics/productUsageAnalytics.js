const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');

const BUILDS_DIR = path.join(BASE_DIR, 'builds');

function parseJson(raw, fallback = {}) {
  try {
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

async function aggregateProductUsageBySlug() {
  let SQL;
  try {
    SQL = require('sql.js');
  } catch (_) {
    return {};
  }

  if (!fs.existsSync(BUILDS_DIR)) return {};

  const SQLLib = await SQL();
  const result = {};

  for (const dirent of fs.readdirSync(BUILDS_DIR, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue;
    const buildDir = path.join(BUILDS_DIR, dirent.name);
    const dbPath = path.join(buildDir, 'data', 'app.db');
    if (!fs.existsSync(dbPath)) continue;

    const parts = dirent.name.split('-');
    if (parts.length < 4) continue;
    const slug = parts.slice(3).join('-');
    if (!slug) continue;

    try {
      const db = new SQLLib.Database(fs.readFileSync(dbPath));
      const analyticsRows = db.exec('SELECT event, user_id, properties FROM analytics_events');
      const userRows = db.exec('SELECT id, has_payment_method FROM users_local');
      const waitlistRows = db.exec('SELECT email, converted FROM waitlist');

      const events = analyticsRows[0] && analyticsRows[0].values
        ? analyticsRows[0].values.map(([event, userId, properties]) => ({
            event,
            userId,
            properties: parseJson(properties, {})
          }))
        : [];

      const users = userRows[0] && userRows[0].values
        ? userRows[0].values.map(([id, hasPaymentMethod]) => ({ id, hasPaymentMethod: Number(hasPaymentMethod || 0) }))
        : [];

      const waitlist = waitlistRows[0] && waitlistRows[0].values
        ? waitlistRows[0].values.map(([email, converted]) => ({ email, converted: Number(converted || 0) }))
        : [];

      const uniqueUsersByEvent = (name) => new Set(
        events
          .filter((entry) => entry.event === name && entry.userId)
          .map((entry) => entry.userId)
      ).size;

      const anyOfEvents = (names) => new Set(
        events
          .filter((entry) => names.includes(entry.event) && entry.userId)
          .map((entry) => entry.userId)
      ).size;

      const totalPageviews = events.filter((entry) => entry.event === 'pageview').length;
      const activatedUsers = anyOfEvents(['activation_started', 'core_action_submitted', 'core_action_completed']);
      const repeatUsers = anyOfEvents(['repeat_usage', 'core_action_completed_repeat']);
      const authPromptedUsers = anyOfEvents(['auth_modal_opened', 'auth_required_prompted']);
      const signedUpUsersByEvent = uniqueUsersByEvent('auth_signed_up');
      const loggedInUsers = uniqueUsersByEvent('auth_logged_in');
      const restoredUsers = uniqueUsersByEvent('auth_session_restored');
      const upgradeClicks = events.filter((entry) => entry.event === 'upgrade_cta_clicked').length;
      const checkoutStarts = events.filter((entry) => entry.event === 'checkout_started').length;
      const paidUsers = users.filter((user) => user.hasPaymentMethod).length;
      const signedUpUsers = users.length;
      const waitlistTotal = waitlist.length;
      const waitlistConverted = waitlist.filter((entry) => entry.converted).length;

      result[slug] = {
        slug,
        pageviews: totalPageviews,
        waitlist: waitlistTotal,
        authPromptedUsers,
        signedUp: signedUpUsers,
        signedUpUsersByEvent,
        loggedInUsers,
        restoredUsers,
        activated: activatedUsers,
        repeatUsers,
        paidUsers,
        upgradeClicks,
        checkoutStarts,
        waitlistConverted,
        activationRate: signedUpUsers > 0 ? Math.round((activatedUsers / signedUpUsers) * 100) : 0,
        repeatRate: activatedUsers > 0 ? Math.round((repeatUsers / activatedUsers) * 100) : 0,
        paidRate: signedUpUsers > 0 ? Math.round((paidUsers / signedUpUsers) * 100) : 0,
        eventCounts: {
          pageview: totalPageviews,
          auth_modal_opened: events.filter((entry) => entry.event === 'auth_modal_opened').length,
          auth_signed_up: events.filter((entry) => entry.event === 'auth_signed_up').length,
          auth_logged_in: events.filter((entry) => entry.event === 'auth_logged_in').length,
          auth_session_restored: events.filter((entry) => entry.event === 'auth_session_restored').length,
          activation_started: events.filter((entry) => entry.event === 'activation_started').length,
          core_action_submitted: events.filter((entry) => entry.event === 'core_action_submitted').length,
          core_action_completed: events.filter((entry) => entry.event === 'core_action_completed').length,
          repeat_usage: events.filter((entry) => entry.event === 'repeat_usage').length,
          upgrade_cta_clicked: upgradeClicks,
          checkout_started: checkoutStarts
        }
      };
    } catch (_) {
      // Ignore malformed or partially generated product DBs
    }
  }

  return result;
}

module.exports = { aggregateProductUsageBySlug };
