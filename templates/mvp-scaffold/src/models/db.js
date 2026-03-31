/**
 * SQLite Database — Lazy initialization pattern
 *
 * IMPORTANT: Do NOT create prepared statements at module scope.
 * All statements must be created inside initializeSchema() AFTER tables exist.
 * Services should import this module as: const db = require('./models/db')
 * and access statements inside functions as: db.statements.someStatement.run(...)
 */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');

const dataDir = path.join(__dirname, '..', '..', 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const dbPath = path.join(dataDir, 'app.db');
const sqlite = new Database(dbPath);
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');

let initialized = false;

// Prepared statements — populated after schema init
const statements = {};

/**
 * Initialize database schema and prepare statements.
 * Called once at server startup BEFORE any routes execute.
 *
 * CUSTOMIZE: Add your CREATE TABLE statements and prepared statements below.
 */
async function initializeSchema() {
  if (initialized) return;

  // === FOUNDATION TABLES (shared SaaS plumbing — do not remove) ===

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users_local (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      role TEXT DEFAULT 'user',
      plan TEXT DEFAULT 'free',
      free_calls_remaining INTEGER DEFAULT 5,
      has_payment_method INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      last_seen TEXT DEFAULT (datetime('now'))
    )
  `);

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS waitlist (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      source TEXT DEFAULT 'website',
      converted INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      converted_at TEXT
    )
  `);

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS analytics_events (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      event TEXT NOT NULL,
      properties TEXT DEFAULT '{}',
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);
  sqlite.exec(`CREATE INDEX IF NOT EXISTS idx_events_event ON analytics_events(event)`);
  sqlite.exec(`CREATE INDEX IF NOT EXISTS idx_events_created ON analytics_events(created_at)`);
  sqlite.exec(`CREATE INDEX IF NOT EXISTS idx_events_user ON analytics_events(user_id)`);

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS admin_log (
      id TEXT PRIMARY KEY,
      admin_id TEXT,
      action TEXT NOT NULL,
      target TEXT,
      details TEXT DEFAULT '{}',
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  // === FOUNDATION PREPARED STATEMENTS ===

  // Users
  statements.syncUser = sqlite.prepare(`
    INSERT INTO users_local (id, email, role, plan, free_calls_remaining, has_payment_method, last_seen)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(id) DO UPDATE SET
      email = excluded.email,
      role = COALESCE(excluded.role, role),
      plan = COALESCE(excluded.plan, plan),
      free_calls_remaining = COALESCE(excluded.free_calls_remaining, free_calls_remaining),
      has_payment_method = COALESCE(excluded.has_payment_method, has_payment_method),
      last_seen = datetime('now')
  `);
  statements.getUser = sqlite.prepare('SELECT * FROM users_local WHERE id = ?');
  statements.getUserByEmail = sqlite.prepare('SELECT * FROM users_local WHERE email = ?');
  statements.listUsers = sqlite.prepare('SELECT * FROM users_local ORDER BY last_seen DESC');
  statements.updateUserRole = sqlite.prepare('UPDATE users_local SET role = ? WHERE id = ?');
  statements.countUsers = sqlite.prepare('SELECT COUNT(*) as count FROM users_local');
  statements.countActiveToday = sqlite.prepare(`SELECT COUNT(*) as count FROM users_local WHERE last_seen >= date('now')`);

  // Waitlist
  statements.addWaitlist = sqlite.prepare('INSERT OR IGNORE INTO waitlist (id, email, source) VALUES (?, ?, ?)');
  statements.getWaitlistByEmail = sqlite.prepare('SELECT * FROM waitlist WHERE email = ?');
  statements.listWaitlist = sqlite.prepare('SELECT * FROM waitlist ORDER BY created_at DESC');
  statements.countWaitlist = sqlite.prepare('SELECT COUNT(*) as count FROM waitlist');
  statements.countWaitlistConverted = sqlite.prepare('SELECT COUNT(*) as count FROM waitlist WHERE converted = 1');
  statements.convertWaitlist = sqlite.prepare(`UPDATE waitlist SET converted = 1, converted_at = datetime('now') WHERE email = ?`);

  // Analytics
  statements.trackEvent = sqlite.prepare('INSERT INTO analytics_events (id, user_id, event, properties) VALUES (?, ?, ?, ?)');
  statements.eventsByDay = sqlite.prepare(`
    SELECT date(created_at) as day, event, COUNT(*) as count
    FROM analytics_events
    WHERE created_at >= date('now', ?)
    GROUP BY day, event ORDER BY day DESC
  `);
  statements.eventCounts = sqlite.prepare(`
    SELECT event, COUNT(*) as count FROM analytics_events
    WHERE created_at >= date('now', ?)
    GROUP BY event ORDER BY count DESC
  `);
  statements.totalEvents = sqlite.prepare('SELECT COUNT(*) as count FROM analytics_events');

  // Admin log
  statements.logAdmin = sqlite.prepare('INSERT INTO admin_log (id, admin_id, action, target, details) VALUES (?, ?, ?, ?, ?)');

  // === PRODUCT-SPECIFIC TABLES ===
  // Default archetype: internal_workflow_app
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS workflow_item (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      source TEXT DEFAULT 'manual',
      priority TEXT DEFAULT 'normal',
      status TEXT DEFAULT 'queued',
      input_payload TEXT DEFAULT '{}',
      result_payload TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS workflow_event (
      id TEXT PRIMARY KEY,
      workflow_item_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      event_payload TEXT DEFAULT '{}',
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (workflow_item_id) REFERENCES workflow_item(id) ON DELETE CASCADE
    )
  `);

  statements.listWorkflowItems = sqlite.prepare('SELECT * FROM workflow_item ORDER BY created_at DESC');
  statements.getWorkflowItem = sqlite.prepare('SELECT * FROM workflow_item WHERE id = ?');
  statements.createWorkflowItem = sqlite.prepare(`
    INSERT INTO workflow_item (id, title, description, source, priority, status, input_payload, result_payload)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  statements.updateWorkflowItemStatus = sqlite.prepare(`
    UPDATE workflow_item
    SET status = ?, result_payload = ?, updated_at = datetime('now')
    WHERE id = ?
  `);
  statements.createWorkflowEvent = sqlite.prepare(`
    INSERT INTO workflow_event (id, workflow_item_id, event_type, event_payload)
    VALUES (?, ?, ?, ?)
  `);
  statements.listWorkflowEventsForItem = sqlite.prepare(`
    SELECT * FROM workflow_event WHERE workflow_item_id = ? ORDER BY created_at DESC
  `);
  statements.workflowCounts = sqlite.prepare(`
    SELECT
      COUNT(*) as totalItems,
      SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) as queuedItems,
      SUM(CASE WHEN status = 'in_review' THEN 1 ELSE 0 END) as inReviewItems,
      SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as approvedItems
    FROM workflow_item
  `);

  initialized = true;
  console.log('Database initialized');
}

// === FOUNDATION HELPERS ===

/** Sync a user from proxy auth response into local cache */
function syncUser(proxyUser) {
  statements.syncUser.run(
    proxyUser.id,
    proxyUser.email,
    proxyUser.role || 'user',
    proxyUser.plan || 'free',
    proxyUser.freeCallsRemaining ?? 5,
    proxyUser.hasPaymentMethod ? 1 : 0
  );
}

/** Track an analytics event */
function trackEvent(userId, event, properties = {}) {
  statements.trackEvent.run(uuidv4(), userId || null, event, JSON.stringify(properties));
}

/** Mark a waitlisted email as converted (call when they register) */
function convertWaitlistUser(email) {
  return statements.convertWaitlist.run(email);
}

/** Log an admin action for audit trail */
function logAdmin(adminId, action, target, details = {}) {
  statements.logAdmin.run(uuidv4(), adminId, action, target, JSON.stringify(details));
}

module.exports = { sqlite, statements, initializeSchema, syncUser, trackEvent, convertWaitlistUser, logAdmin };
