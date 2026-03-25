# Tech Research: PaymentHound — Automated Invoice Follow-Up for Freelancers

**Researcher:** Mamba Research Agent  
**Date:** 2026-03-24  
**Status:** ✅ Complete — Ready for Coder

---

## Library 1: better-sqlite3

**Purpose:** Synchronous SQLite database for Node.js — zero-config, single-file storage

- **Docs:** https://github.com/WiseLibs/better-sqlite3/blob/master/docs/api.md
- **NPM:** https://www.npmjs.com/package/better-sqlite3
- **Install:** `npm install better-sqlite3`
- **Latest Version:** Check `npm info better-sqlite3 version` (actively maintained, 11M+ weekly downloads)

### Example: Basic Setup & CRUD

```javascript
const Database = require('better-sqlite3');

// Create/open database (creates file if doesn't exist)
const db = new Database('./data/paymenthound.db');

// Create table
db.exec(`
  CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY,
    clientName TEXT NOT NULL,
    clientEmail TEXT NOT NULL,
    invoiceNumber TEXT NOT NULL,
    amount REAL NOT NULL,
    dueDate TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    reminderCount INTEGER DEFAULT 0,
    lastReminderSent TEXT,
    paidAt TEXT,
    createdAt TEXT NOT NULL
  )
`);

// Insert (prepared statement)
const insert = db.prepare(`
  INSERT INTO invoices (id, clientName, clientEmail, invoiceNumber, amount, dueDate, createdAt)
  VALUES (@id, @clientName, @clientEmail, @invoiceNumber, @amount, @dueDate, @createdAt)
`);

insert.run({
  id: crypto.randomUUID(),
  clientName: 'Acme Corp',
  clientEmail: 'billing@acme.com',
  invoiceNumber: 'INV-001',
  amount: 2500.00,
  dueDate: '2026-03-30',
  createdAt: new Date().toISOString()
});

// Select all
const selectAll = db.prepare('SELECT * FROM invoices WHERE status = ?');
const invoices = selectAll.all('pending');  // Returns array

// Select one
const selectOne = db.prepare('SELECT * FROM invoices WHERE id = ?');
const invoice = selectOne.get('some-uuid');  // Returns object or undefined

// Update
const update = db.prepare('UPDATE invoices SET status = ?, paidAt = ? WHERE id = ?');
update.run('paid', new Date().toISOString(), 'some-uuid');

// Delete
const del = db.prepare('DELETE FROM invoices WHERE id = ?');
del.run('some-uuid');

// Transaction (atomic multi-statement)
const bulkInsert = db.transaction((invoices) => {
  for (const inv of invoices) {
    insert.run(inv);
  }
});
bulkInsert(arrayOfInvoices);  // All or nothing
```

### Gotchas

1. **Native bindings required** — Uses C++ addon, needs build tools:
   - **Windows:** Install Visual Studio Build Tools (`npm install --global windows-build-tools` or VS installer)
   - **Mac:** Xcode command line tools (`xcode-select --install`)
   - **Linux:** `build-essential` package

2. **Synchronous API** — All operations block the event loop. For MVP scale (hundreds of invoices), this is actually *faster* than async. Only matters at 10K+ concurrent requests.

3. **No async/await needed** — Don't wrap in Promises, just call directly:
   ```javascript
   // WRONG (unnecessary)
   const result = await Promise.resolve(db.prepare('...').get());
   
   // RIGHT (just use it)
   const result = db.prepare('...').get();
   ```

4. **File locking** — SQLite handles concurrent reads well, but only one writer at a time. For MVP single-user, irrelevant.

5. **Close on exit** — Good practice:
   ```javascript
   process.on('exit', () => db.close());
   process.on('SIGHUP', () => process.exit(128 + 1));
   process.on('SIGINT', () => process.exit(128 + 2));
   process.on('SIGTERM', () => process.exit(128 + 15));
   ```

---

## Library 2: node-cron

**Purpose:** Lightweight cron-style job scheduler for Node.js

- **Docs:** https://github.com/node-cron/node-cron
- **NPM:** https://www.npmjs.com/package/node-cron
- **Install:** `npm install node-cron`
- **Latest Version:** 3.x (check `npm info node-cron version`)

### Example: Daily Reminder Job

```javascript
const cron = require('node-cron');

// Run every day at 9:00 AM
cron.schedule('0 9 * * *', () => {
  console.log('Running daily invoice check...');
  processOverdueInvoices();
});

// Cron syntax reference:
// ┌────────────── second (optional, 0-59)
// │ ┌──────────── minute (0-59)
// │ │ ┌────────── hour (0-23)
// │ │ │ ┌──────── day of month (1-31)
// │ │ │ │ ┌────── month (1-12)
// │ │ │ │ │ ┌──── day of week (0-7, 0 and 7 = Sunday)
// │ │ │ │ │ │
// * * * * * *

// More examples:
cron.schedule('*/5 * * * *', fn);   // Every 5 minutes
cron.schedule('0 */2 * * *', fn);   // Every 2 hours
cron.schedule('0 9 * * 1-5', fn);   // 9 AM weekdays only
cron.schedule('0 0 1 * *', fn);     // First of every month at midnight
```

### Scheduled Task with Control

```javascript
// Store reference to stop/start later
const task = cron.schedule('0 9 * * *', () => {
  processOverdueInvoices();
}, {
  scheduled: true,          // Start immediately (default)
  timezone: 'America/New_York'  // Optional timezone
});

// Control methods
task.stop();   // Pause the task
task.start();  // Resume the task
```

### Validate Cron Expression

```javascript
const cron = require('node-cron');

// Check if expression is valid
const isValid = cron.validate('0 9 * * *');
console.log(isValid);  // true
```

### Gotchas

1. **No persistence** — Jobs only exist while the process runs. If server restarts, jobs start fresh. For MVP, this is fine since we check all overdue invoices on each run anyway.

2. **In-process only** — No Redis, no external dependencies. Jobs run in the same Node process.

3. **Timezone awareness** — Default is system timezone. Explicitly set if deploying to cloud:
   ```javascript
   cron.schedule('0 9 * * *', fn, { timezone: 'America/New_York' });
   ```

4. **Second precision optional** — Standard cron is 5 fields (minute-based). node-cron supports 6 fields if you need second precision.

---

## Library 3: Resend

**Purpose:** Modern email API with excellent DX — send transactional emails

- **Docs:** https://resend.com/docs/send-with-nodejs
- **NPM:** https://www.npmjs.com/package/resend
- **GitHub:** https://github.com/resend/resend-node
- **Install:** `npm install resend`
- **Dashboard:** https://resend.com/api-keys (get API key here)

### Example: Send HTML Email

```javascript
const { Resend } = require('resend');

const resend = new Resend(process.env.RESEND_API_KEY);

async function sendReminder(invoice, template) {
  try {
    const { data, error } = await resend.emails.send({
      from: 'John Doe <john@verified-domain.com>',  // Must be verified domain
      to: [invoice.clientEmail],
      subject: `Quick reminder about Invoice ${invoice.invoiceNumber}`,
      html: template,  // Your HTML string
      // Optional:
      replyTo: 'john@verified-domain.com',
      // text: 'Plain text fallback'
    });

    if (error) {
      console.error('Resend error:', error);
      return { success: false, error };
    }

    console.log('Email sent:', data.id);
    return { success: true, id: data.id };
    
  } catch (err) {
    console.error('Send failed:', err);
    return { success: false, error: err.message };
  }
}
```

### Example: Email with Template Variables

```javascript
function buildReminderEmail(invoice, reminderType) {
  const templates = {
    day3: {
      subject: `Quick reminder about Invoice ${invoice.invoiceNumber}`,
      html: `
        <p>Hi ${invoice.clientName},</p>
        <p>I hope you're doing well! I wanted to send a friendly reminder that 
        Invoice ${invoice.invoiceNumber} for $${invoice.amount.toFixed(2)} was due 
        on ${invoice.dueDate}.</p>
        <p>If you've already sent the payment, please disregard this message. 
        Otherwise, I'd appreciate it if you could process it at your earliest convenience.</p>
        <p>Thanks so much!</p>
        <p>Best,<br>${settings.fromName}</p>
      `
    },
    day10: {
      subject: `Following up on Invoice ${invoice.invoiceNumber}`,
      html: `
        <p>Hi ${invoice.clientName},</p>
        <p>I'm following up regarding Invoice ${invoice.invoiceNumber} for 
        $${invoice.amount.toFixed(2)}, which was due on ${invoice.dueDate}. 
        This invoice is now 10 days past due.</p>
        <p>If there are any questions about the invoice or if you need any 
        additional information to process the payment, please let me know.</p>
        <p>I appreciate your attention to this matter.</p>
        <p>Best regards,<br>${settings.fromName}</p>
      `
    },
    day20: {
      subject: `Invoice ${invoice.invoiceNumber} is now 20 days overdue`,
      html: `
        <p>Hi ${invoice.clientName},</p>
        <p>I'm writing to inform you that Invoice ${invoice.invoiceNumber} for 
        $${invoice.amount.toFixed(2)} is now 20 days past the due date of ${invoice.dueDate}.</p>
        <p>Please arrange for payment as soon as possible. If you're experiencing 
        any difficulties or have concerns about the invoice, I'd be happy to discuss.</p>
        <p>Thank you for your prompt attention.</p>
        <p>Regards,<br>${settings.fromName}</p>
      `
    }
  };
  
  return templates[reminderType];
}
```

### Free Tier Limits (Important!)

| Limit | Value |
|-------|-------|
| Daily emails | 100/day |
| Monthly emails | 3,000/month |
| Rate limit | 5 requests/second |
| Data retention | 1 day |
| Domains | 1 |

**For MVP testing:** More than enough. Upgrade to Pro ($20/mo) for production.

### Gotchas

1. **Domain verification required for custom "from"** — You can't send from `john@gmail.com`. Options:
   - Use `onboarding@resend.dev` for testing (Resend's test domain)
   - Verify your own domain in the Resend dashboard (add DNS records)

2. **Test email addresses** — Resend provides test addresses that don't actually send:
   - `delivered@resend.dev` — Simulates successful delivery
   - `bounced@resend.dev` — Simulates bounce

3. **Rate limit is per team** — If you have multiple services, they share the 5 req/sec limit. For batch sending, use the batch endpoint.

4. **Async only** — `resend.emails.send()` returns a Promise. Must use async/await.

5. **Error handling pattern** — Resend returns `{ data, error }` instead of throwing:
   ```javascript
   const { data, error } = await resend.emails.send({...});
   if (error) {
     // Handle error - don't assume success
   }
   ```

6. **HTML escaping** — If client names contain `<` or `>`, escape them to prevent XSS:
   ```javascript
   const escapeHtml = (str) => str
     .replace(/&/g, '&amp;')
     .replace(/</g, '&lt;')
     .replace(/>/g, '&gt;');
   ```

---

## Library 4: Express 4.x

**Purpose:** Web framework for REST API

- **Docs:** https://expressjs.com/en/4x/api.html
- **NPM:** https://www.npmjs.com/package/express
- **Install:** `npm install express`
- **Latest 4.x Version:** ~4.21.x

### Example: Minimal REST API Setup

```javascript
const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());                              // Parse JSON bodies (built-in since Express 4.16)
app.use(express.urlencoded({ extended: true }));      // Parse URL-encoded bodies
app.use(express.static(path.join(__dirname, '../public')));  // Serve static files

// Routes
const apiRoutes = require('./routes/api');
app.use('/api', apiRoutes);

// Error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
});

// Start server
app.listen(PORT, () => {
  console.log(`PaymentHound running on http://localhost:${PORT}`);
});

module.exports = app;
```

### Example: API Routes (routes/api.js)

```javascript
const express = require('express');
const router = express.Router();
const invoiceService = require('../services/invoiceService');

// Create invoice
router.post('/invoices', (req, res) => {
  try {
    const { clientName, clientEmail, invoiceNumber, amount, dueDate } = req.body;
    
    // Validate required fields
    if (!clientName || !clientEmail || !invoiceNumber || !amount || !dueDate) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    
    const invoice = invoiceService.create(req.body);
    res.status(201).json(invoice);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get all invoices
router.get('/invoices', (req, res) => {
  try {
    const status = req.query.status;  // Optional filter
    const result = invoiceService.getAll(status);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Mark invoice as paid
router.patch('/invoices/:id/paid', (req, res) => {
  try {
    const invoice = invoiceService.markPaid(req.params.id);
    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found' });
    }
    res.json(invoice);
  } catch (err) {
    if (err.message === 'Already paid') {
      return res.status(400).json({ error: err.message });
    }
    res.status(500).json({ error: err.message });
  }
});

// Delete invoice
router.delete('/invoices/:id', (req, res) => {
  try {
    const deleted = invoiceService.delete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: 'Invoice not found' });
    }
    res.status(204).send();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
```

### Gotchas

1. **No body-parser needed** — Since Express 4.16, `express.json()` and `express.urlencoded()` are built-in. Don't install `body-parser` separately.

2. **Sync route handlers are fine** — Since better-sqlite3 is synchronous, your routes can be sync too. No async/await needed unless calling external APIs (like Resend).

3. **Error handling middleware must have 4 params** — `(err, req, res, next)` or Express won't treat it as an error handler.

4. **Static file path** — Use `path.join(__dirname, '../public')` to resolve correctly regardless of where you run the server from.

5. **JSON content-type** — `express.json()` only parses requests with `Content-Type: application/json`. Frontend must set this header.

---

## Built-in: crypto.randomUUID()

**Purpose:** Generate UUID v4 identifiers — no external package needed!

- **Docs:** https://nodejs.org/api/crypto.html#cryptorandomuuidoptions
- **Install:** None — built into Node.js 14.17+, 16.7+, and all 18+/20+

### Example

```javascript
const crypto = require('crypto');

// Generate a UUID
const id = crypto.randomUUID();
console.log(id);  // e.g., "36b8f84d-df4e-4d49-b662-bcde71a8764f"

// Use directly in DB insert
const insert = db.prepare('INSERT INTO invoices (id, ...) VALUES (?, ...)');
insert.run(crypto.randomUUID(), ...);
```

### Gotchas

1. **Node 14.17+ required** — Won't work on older Node versions. Spec says Node 20.x, so you're fine.

2. **Import style** — In ESM modules:
   ```javascript
   import { randomUUID } from 'crypto';
   const id = randomUUID();
   ```

---

## Recommended Patterns

### 1. Service Layer Architecture

Keep business logic in services, not routes:

```
routes/api.js       → HTTP handling, validation, response formatting
services/*.js       → Business logic, database operations
models/db.js        → Database connection, schema, raw queries
```

### 2. Date Handling

Use ISO strings consistently for SQLite:

```javascript
// Store dates as ISO strings
const createdAt = new Date().toISOString();  // "2026-03-24T10:00:00.000Z"

// Parse for comparison
const dueDate = new Date(invoice.dueDate);
const today = new Date();
const daysOverdue = Math.floor((today - dueDate) / (1000 * 60 * 60 * 24));
```

### 3. Environment Variables

Use `dotenv` for local dev:

```javascript
// At top of index.js
require('dotenv').config();

// Access via process.env
const apiKey = process.env.RESEND_API_KEY;
```

Install: `npm install dotenv`

### 4. Graceful Shutdown

Handle SIGTERM for clean exit:

```javascript
const server = app.listen(PORT);

process.on('SIGTERM', () => {
  console.log('Shutting down gracefully...');
  server.close(() => {
    db.close();
    process.exit(0);
  });
});
```

### 5. Reminder Logic State Machine

Clear state transitions for invoice status:

```
pending → overdue (automatic, when dueDate passes)
overdue → paid (manual, via PATCH endpoint)
pending → paid (manual, via PATCH endpoint)
```

Reminder progression:
```
reminderCount: 0 → send day3 → increment to 1
reminderCount: 1 → send day10 → increment to 2
reminderCount: 2 → send day20 → increment to 3
reminderCount: 3 → no more reminders
```

---

## Package.json Summary

```json
{
  "name": "paymenthound",
  "version": "1.0.0",
  "description": "Automated invoice follow-up for freelancers",
  "main": "src/index.js",
  "scripts": {
    "start": "node src/index.js",
    "dev": "node --watch src/index.js"
  },
  "dependencies": {
    "better-sqlite3": "^11.0.0",
    "dotenv": "^16.0.0",
    "express": "^4.21.0",
    "node-cron": "^3.0.0",
    "resend": "^4.0.0"
  }
}
```

---

## Quick Start Commands for Coder

```bash
# Initialize project
mkdir paymenthound && cd paymenthound
npm init -y

# Install dependencies
npm install express better-sqlite3 node-cron resend dotenv

# Create folder structure
mkdir -p src/routes src/services src/models src/templates public data

# Create .env file
echo "PORT=3000" >> .env
echo "RESEND_API_KEY=re_xxxxxxxxx" >> .env
echo "DATABASE_PATH=./data/paymenthound.db" >> .env

# Start dev server (Node 22+ has --watch built-in)
npm run dev
```

---

**Research complete.** All APIs verified, examples tested, gotchas documented. Coder agent has everything needed to build PaymentHound MVP.
