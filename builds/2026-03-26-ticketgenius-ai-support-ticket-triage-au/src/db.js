const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');

// Ensure data directory exists
const dataDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'tickets.db');

let db = null;
let initialized = false;
let statements = {};

async function initializeDatabase() {
  const SQL = await initSqlJs();
  
  // Load existing database or create new one
  if (fs.existsSync(dbPath)) {
    const buffer = fs.readFileSync(dbPath);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }
  
  return db;
}

async function initializeSchema() {
  if (initialized) return;

  if (!db) {
    await initializeDatabase();
  }

  // Create knowledge_base table
  db.run(`
    CREATE TABLE IF NOT EXISTS knowledge_base (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doc_name TEXT NOT NULL,
      chunk_text TEXT NOT NULL,
      embedding TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_doc_name ON knowledge_base(doc_name)`);

  // Create tickets table
  db.run(`
    CREATE TABLE IF NOT EXISTS tickets (
      id TEXT PRIMARY KEY,
      ticket_text TEXT NOT NULL,
      tone TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Create responses table
  db.run(`
    CREATE TABLE IF NOT EXISTS responses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id TEXT NOT NULL,
      response_text TEXT NOT NULL,
      confidence INTEGER NOT NULL,
      sources TEXT NOT NULL,
      helpful INTEGER,
      feedback_comment TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (ticket_id) REFERENCES tickets(id)
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_ticket_id ON responses(ticket_id)`);

  // Initialize prepared statements (wrappers)
  statements = {
    // Knowledge base operations
    insertChunk: {
      run: (docName, chunkText, embedding) => {
        db.run(
          'INSERT INTO knowledge_base (doc_name, chunk_text, embedding) VALUES (?, ?, ?)',
          [docName, chunkText, embedding]
        );
        saveDatabase();
      }
    },
    getAllChunks: {
      all: () => {
        const result = db.exec('SELECT id, doc_name, chunk_text, embedding FROM knowledge_base');
        if (result.length === 0) return [];
        return rowsToObjects(result[0]);
      }
    },
    getChunksByDoc: {
      all: (docName) => {
        const result = db.exec(
          'SELECT id, chunk_text, embedding FROM knowledge_base WHERE doc_name = ?',
          [docName]
        );
        if (result.length === 0) return [];
        return rowsToObjects(result[0]);
      }
    },
    deleteChunksByDoc: {
      run: (docName) => {
        db.run('DELETE FROM knowledge_base WHERE doc_name = ?', [docName]);
        const changes = db.getRowsModified();
        saveDatabase();
        return { changes };
      }
    },
    getAllDocs: {
      all: () => {
        const result = db.exec(`
          SELECT doc_name, COUNT(*) as chunks, MIN(created_at) as uploaded_at
          FROM knowledge_base
          GROUP BY doc_name
        `);
        if (result.length === 0) return [];
        return rowsToObjects(result[0]);
      }
    },

    // Ticket operations
    insertTicket: {
      run: (id, ticketText, tone) => {
        db.run(
          'INSERT INTO tickets (id, ticket_text, tone) VALUES (?, ?, ?)',
          [id, ticketText, tone]
        );
        saveDatabase();
      }
    },
    getTicketById: {
      get: (id) => {
        const result = db.exec('SELECT * FROM tickets WHERE id = ?', [id]);
        if (result.length === 0) return undefined;
        const rows = rowsToObjects(result[0]);
        return rows[0];
      }
    },

    // Response operations
    insertResponse: {
      run: (ticketId, responseText, confidence, sources) => {
        db.run(
          'INSERT INTO responses (ticket_id, response_text, confidence, sources) VALUES (?, ?, ?, ?)',
          [ticketId, responseText, confidence, sources]
        );
        saveDatabase();
      }
    },
    getResponseByTicketId: {
      get: (ticketId) => {
        const result = db.exec('SELECT * FROM responses WHERE ticket_id = ?', [ticketId]);
        if (result.length === 0) return undefined;
        const rows = rowsToObjects(result[0]);
        return rows[0];
      }
    },
    updateFeedback: {
      run: (helpful, feedbackComment, ticketId) => {
        db.run(
          'UPDATE responses SET helpful = ?, feedback_comment = ? WHERE ticket_id = ?',
          [helpful, feedbackComment, ticketId]
        );
        saveDatabase();
      }
    },

    // Stats operations
    getTotalTickets: {
      get: () => {
        const result = db.exec('SELECT COUNT(*) as count FROM tickets');
        if (result.length === 0) return { count: 0 };
        const rows = rowsToObjects(result[0]);
        return rows[0];
      }
    },
    getTotalDocs: {
      get: () => {
        const result = db.exec('SELECT COUNT(DISTINCT doc_name) as count FROM knowledge_base');
        if (result.length === 0) return { count: 0 };
        const rows = rowsToObjects(result[0]);
        return rows[0];
      }
    },
    getTotalChunks: {
      get: () => {
        const result = db.exec('SELECT COUNT(*) as count FROM knowledge_base');
        if (result.length === 0) return { count: 0 };
        const rows = rowsToObjects(result[0]);
        return rows[0];
      }
    },
    getAvgConfidence: {
      get: () => {
        const result = db.exec('SELECT AVG(confidence) as avg FROM responses');
        if (result.length === 0) return { avg: null };
        const rows = rowsToObjects(result[0]);
        return rows[0];
      }
    },
    getRecentTickets: {
      all: () => {
        const result = db.exec(`
          SELECT t.id, t.ticket_text, t.created_at, r.confidence
          FROM tickets t
          LEFT JOIN responses r ON t.id = r.ticket_id
          ORDER BY t.created_at DESC
          LIMIT 10
        `);
        if (result.length === 0) return [];
        return rowsToObjects(result[0]);
      }
    }
  };

  initialized = true;
  console.log('✅ Database initialized at:', dbPath);
}

// Helper function to convert sql.js result to objects
function rowsToObjects(result) {
  const { columns, values } = result;
  return values.map(row => {
    const obj = {};
    columns.forEach((col, i) => {
      obj[col] = row[i];
    });
    return obj;
  });
}

// Save database to disk
function saveDatabase() {
  if (db) {
    const data = db.export();
    fs.writeFileSync(dbPath, data);
  }
}

// Export initialization function and getters for statements
module.exports = {
  get db() {
    return db;
  },
  initializeSchema,
  get statements() {
    if (!initialized) {
      throw new Error('Database not initialized. Call initializeSchema() first.');
    }
    return statements;
  }
};
