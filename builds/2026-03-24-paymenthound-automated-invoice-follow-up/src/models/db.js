/**
 * Database setup and query helpers
 * Uses better-sqlite3 for synchronous SQLite operations
 */

const Database = require('better-sqlite3');
const path = require('path');

// Get database path from env or default
const dbPath = process.env.DATABASE_PATH || './data/paymenthound.db';

// Ensure the path is absolute
const absoluteDbPath = path.isAbsolute(dbPath) 
  ? dbPath 
  : path.join(process.cwd(), dbPath);

// Initialize database connection
const db = new Database(absoluteDbPath);

// Enable WAL mode for better concurrent access
db.pragma('journal_mode = WAL');

// Prepared statements - initialized lazily after schema creation
let invoiceStatements = null;
let settingsStatements = null;
let emailLogStatements = null;

/**
 * Initialize database schema and prepared statements
 */
function initializeSchema() {
  // Create invoices table
  db.exec(`
    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      clientName TEXT NOT NULL,
      clientEmail TEXT NOT NULL,
      invoiceNumber TEXT NOT NULL,
      amount REAL NOT NULL,
      dueDate TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      reminderCount INTEGER NOT NULL DEFAULT 0,
      lastReminderSent TEXT,
      paidAt TEXT,
      createdAt TEXT NOT NULL
    )
  `);

  // Create settings table (single row for MVP)
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      fromName TEXT NOT NULL DEFAULT 'Freelancer',
      fromEmail TEXT NOT NULL DEFAULT 'invoices@example.com',
      updatedAt TEXT NOT NULL
    )
  `);

  // Create email_log table
  db.exec(`
    CREATE TABLE IF NOT EXISTS email_log (
      id TEXT PRIMARY KEY,
      invoiceId TEXT NOT NULL,
      reminderType TEXT NOT NULL,
      sentAt TEXT NOT NULL,
      resendId TEXT,
      status TEXT NOT NULL DEFAULT 'sent',
      FOREIGN KEY (invoiceId) REFERENCES invoices(id) ON DELETE CASCADE
    )
  `);

  // Insert default settings if not exists
  const settingsExist = db.prepare('SELECT COUNT(*) as count FROM settings').get();
  if (settingsExist.count === 0) {
    db.prepare(`
      INSERT INTO settings (id, fromName, fromEmail, updatedAt) 
      VALUES (1, 'Freelancer', 'invoices@example.com', ?)
    `).run(new Date().toISOString());
  }

  // NOW initialize prepared statements (tables exist)
  invoiceStatements = {
    create: db.prepare(`
      INSERT INTO invoices (id, clientName, clientEmail, invoiceNumber, amount, dueDate, status, reminderCount, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, ?)
    `),
    
    getAll: db.prepare(`
      SELECT * FROM invoices ORDER BY createdAt DESC
    `),
    
    getByStatus: db.prepare(`
      SELECT * FROM invoices WHERE status = ? ORDER BY createdAt DESC
    `),
    
    getById: db.prepare(`
      SELECT * FROM invoices WHERE id = ?
    `),
    
    getOverdue: db.prepare(`
      SELECT * FROM invoices 
      WHERE status IN ('pending', 'overdue') 
      AND dueDate < date('now')
      ORDER BY dueDate ASC
    `),
    
    updateStatus: db.prepare(`
      UPDATE invoices SET status = ? WHERE id = ?
    `),
    
    markPaid: db.prepare(`
      UPDATE invoices SET status = 'paid', paidAt = ? WHERE id = ?
    `),
    
    updateReminder: db.prepare(`
      UPDATE invoices SET reminderCount = ?, lastReminderSent = ? WHERE id = ?
    `),
    
    delete: db.prepare(`
      DELETE FROM invoices WHERE id = ?
    `)
  };

  settingsStatements = {
    get: db.prepare(`
      SELECT * FROM settings WHERE id = 1
    `),
    
    update: db.prepare(`
      UPDATE settings SET fromName = ?, fromEmail = ?, updatedAt = ? WHERE id = 1
    `)
  };

  emailLogStatements = {
    create: db.prepare(`
      INSERT INTO email_log (id, invoiceId, reminderType, sentAt, resendId, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    
    getByInvoice: db.prepare(`
      SELECT * FROM email_log WHERE invoiceId = ? ORDER BY sentAt DESC
    `)
  };

  console.log('✓ Database schema initialized');
}

// Getter functions to access statements (ensures they're initialized)
function getInvoiceStatements() {
  if (!invoiceStatements) {
    throw new Error('Database not initialized. Call initializeSchema() first.');
  }
  return invoiceStatements;
}

function getSettingsStatements() {
  if (!settingsStatements) {
    throw new Error('Database not initialized. Call initializeSchema() first.');
  }
  return settingsStatements;
}

function getEmailLogStatements() {
  if (!emailLogStatements) {
    throw new Error('Database not initialized. Call initializeSchema() first.');
  }
  return emailLogStatements;
}

// Export database and helpers using getters
module.exports = {
  db,
  initializeSchema,
  get invoiceStatements() { return getInvoiceStatements(); },
  get settingsStatements() { return getSettingsStatements(); },
  get emailLogStatements() { return getEmailLogStatements(); }
};
