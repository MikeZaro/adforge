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

function daysBetween(dateA, dateB) {
  const a = new Date(dateA).getTime();
  const b = new Date(dateB).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Infinity;
  return Math.abs(a - b) / (1000 * 60 * 60 * 24);
}

function normalizeFeatureKey(value) {
  if (!value) return '';
  return String(value).trim().toLowerCase().replace(/\s+/g, '_').slice(0, 80);
}

function titleizeFeatureKey(value) {
  if (!value) return '';
  return String(value)
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function summarizeFeatureUsage(events) {
  const features = new Map();
  const workflows = new Map();

  const ensureEntry = (map, key) => {
    if (!map.has(key)) {
      map.set(key, {
        key,
        label: titleizeFeatureKey(key),
        events: 0,
        users: new Set(),
        starts: 0,
        completions: 0,
        failures: 0,
        upgrades: 0,
        checkouts: 0
      });
    }
    return map.get(key);
  };

  for (const entry of events) {
    const props = entry.properties || {};
    const featureKey = normalizeFeatureKey(
      props.feature || props.tool || props.surface || props.module || props.capability
    );
    const workflowKey = normalizeFeatureKey(
      props.workflow || props.flow || props.intent || props.journey
    );

    const update = (map, key) => {
      if (!key) return;
      const bucket = ensureEntry(map, key);
      bucket.events += 1;
      if (entry.userId) bucket.users.add(entry.userId);
      if (['activation_started', 'core_action_submitted'].includes(entry.event)) bucket.starts += 1;
      if (['core_action_completed', 'repeat_usage', 'core_action_completed_repeat'].includes(entry.event)) bucket.completions += 1;
      if (/(fail|error)/i.test(entry.event) || props.status === 'error' || props.success === false) bucket.failures += 1;
      if (entry.event === 'upgrade_cta_clicked') bucket.upgrades += 1;
      if (entry.event === 'checkout_started') bucket.checkouts += 1;
    };

    update(features, featureKey);
    update(workflows, workflowKey);
  }

  const finalize = (map) => Array.from(map.values())
    .map((entry) => ({
      key: entry.key,
      label: entry.label || entry.key,
      events: entry.events,
      users: entry.users.size,
      starts: entry.starts,
      completions: entry.completions,
      failures: entry.failures,
      upgrades: entry.upgrades,
      checkouts: entry.checkouts
    }))
    .sort((a, b) => {
      if (b.completions !== a.completions) return b.completions - a.completions;
      if (b.users !== a.users) return b.users - a.users;
      return b.events - a.events;
    });

  return {
    topFeatures: finalize(features).slice(0, 5),
    topWorkflows: finalize(workflows).slice(0, 5)
  };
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
      const analyticsRows = db.exec('SELECT event, user_id, properties, created_at FROM analytics_events');
      const userRows = db.exec('SELECT id, has_payment_method FROM users_local');
      const waitlistRows = db.exec('SELECT email, converted FROM waitlist');

      const events = analyticsRows[0] && analyticsRows[0].values
        ? analyticsRows[0].values.map(([event, userId, properties, createdAt]) => ({
            event,
            userId,
            properties: parseJson(properties, {}),
            createdAt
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

      const uniqueUsersByEventSince = (name, maxDays) => new Set(
        events
          .filter((entry) => entry.event === name && entry.userId && daysBetween(entry.createdAt, new Date().toISOString()) <= maxDays)
          .map((entry) => entry.userId)
      ).size;

      const activeWithinDays = (maxDays) => new Set(
        events
          .filter((entry) => entry.userId && daysBetween(entry.createdAt, new Date().toISOString()) <= maxDays)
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
      const active7d = activeWithinDays(7);
      const active30d = activeWithinDays(30);
      const repeat7d = uniqueUsersByEventSince('repeat_usage', 7) + uniqueUsersByEventSince('core_action_completed_repeat', 7);
      const retainedUsers = Math.min(repeatUsers, active30d);
      const dormantUsers = Math.max(0, signedUpUsers - active30d);
      const churnRiskUsers = Math.max(0, paidUsers - repeat7d);
      const featureUsage = summarizeFeatureUsage(events);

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
        active7d,
        active30d,
        retainedUsers,
        dormantUsers,
        churnRiskUsers,
        upgradeClicks,
        checkoutStarts,
        waitlistConverted,
        activationRate: signedUpUsers > 0 ? Math.round((activatedUsers / signedUpUsers) * 100) : 0,
        repeatRate: activatedUsers > 0 ? Math.round((repeatUsers / activatedUsers) * 100) : 0,
        paidRate: signedUpUsers > 0 ? Math.round((paidUsers / signedUpUsers) * 100) : 0,
        retentionRate: signedUpUsers > 0 ? Math.round((retainedUsers / signedUpUsers) * 100) : 0,
        activeRate7d: signedUpUsers > 0 ? Math.round((active7d / signedUpUsers) * 100) : 0,
        featureUsage,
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
