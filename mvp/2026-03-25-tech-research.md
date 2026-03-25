# Tech Research: LeadScout — AI-Powered Cold Outreach Research & Personalization

**Researched:** 2026-03-25
**For:** Coder Agent
**Status:** ✅ Complete

---

## Library 1: Express

- **Docs:** https://expressjs.com/en/4x/api.html
- **Install:** `npm install express`
- **Latest Version:** 5.2.1 (but stick with 4.x for stability: `npm install express@4`)
- **Example:**
```javascript
const express = require('express');
const app = express();

// Built-in JSON parser (available since Express 4.16.0)
app.use(express.json());

app.get('/api/stats', (req, res) => {
  res.json({ today: 0, allTime: 0 });
});

app.post('/api/generate', (req, res) => {
  const { name, headline, company } = req.body;
  // Process and return
  res.json({ id: 'gen_123', lines: [] });
});

app.listen(3000, () => {
  console.log('LeadScout API running on http://localhost:3000');
});
```
- **Gotchas:**
  - Express 5.x is now released but may have breaking changes; use 4.x for stability
  - `express.json()` has 100kb default limit — sufficient for profile data
  - No built-in CORS — need `cors` middleware (see below)
  - Error handling requires explicit middleware at the end of the chain

---

## Library 2: CORS Middleware

- **Docs:** https://expressjs.com/en/resources/middleware/cors.html
- **GitHub:** https://github.com/expressjs/cors
- **Install:** `npm install cors`
- **Example:**
```javascript
const express = require('express');
const cors = require('cors');
const app = express();

// Allow all origins (fine for local dev)
app.use(cors());

// Or restrict to Chrome extension origin
app.use(cors({
  origin: 'chrome-extension://YOUR_EXTENSION_ID'
}));
```
- **Gotchas:**
  - Chrome extensions have unique origins: `chrome-extension://<extension-id>`
  - For MVP, `cors()` with no options allows all origins — simplest approach
  - Production: whitelist specific origins

---

## Library 3: better-sqlite3

- **Docs:** https://github.com/WiseLibs/better-sqlite3/blob/master/docs/api.md
- **Install:** `npm install better-sqlite3`
- **Latest Version:** 12.8.0
- **Example:**
```javascript
const Database = require('better-sqlite3');
const db = new Database('leadscout.db');

// Enable WAL mode for performance (CRITICAL)
db.pragma('journal_mode = WAL');

// Create table
db.exec(`
  CREATE TABLE IF NOT EXISTS generations (
    id TEXT PRIMARY KEY,
    prospect_name TEXT NOT NULL,
    prospect_headline TEXT,
    prospect_company TEXT,
    prospect_location TEXT,
    prospect_about TEXT,
    prospect_role TEXT,
    prospect_posts TEXT,
    lines_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);

// Insert (synchronous!)
const insert = db.prepare(`
  INSERT INTO generations (id, prospect_name, lines_json, created_at)
  VALUES (?, ?, ?, ?)
`);
insert.run('gen_abc123', 'John Smith', JSON.stringify(lines), new Date().toISOString());

// Query
const row = db.prepare('SELECT * FROM generations WHERE id = ?').get('gen_abc123');
const rows = db.prepare('SELECT * FROM generations ORDER BY created_at DESC LIMIT ?').all(10);
```
- **Gotchas:**
  - **MUST set WAL mode** — `db.pragma('journal_mode = WAL')` — huge performance boost
  - Synchronous API (not async) — this is intentional and actually faster
  - Requires native compilation — may need build tools on some systems
  - On Windows: may need `npm install --global windows-build-tools` if compilation fails
  - Store JSON as TEXT and use `JSON.stringify()`/`JSON.parse()`

---

## Library 4: OpenAI Node.js SDK

- **Docs:** https://platform.openai.com/docs/api-reference
- **GitHub:** https://github.com/openai/openai-node
- **Install:** `npm install openai`
- **Example:**
```javascript
const OpenAI = require('openai');

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY  // Reads from env by default
});

async function generateLines(profile) {
  const completion = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      {
        role: 'system',
        content: `You are an expert B2B sales copywriter specializing in cold email personalization...`
      },
      {
        role: 'user',
        content: `Generate 3 personalized cold email opening lines for:
Name: ${profile.name}
Headline: ${profile.headline}
Company: ${profile.company}
...`
      }
    ],
    response_format: { type: 'json_object' }  // Force JSON output
  });
  
  return JSON.parse(completion.choices[0].message.content);
}
```
- **Gotchas:**
  - **`response_format: { type: 'json_object' }`** — Forces valid JSON output, prevents parsing errors
  - API key auto-reads from `OPENAI_API_KEY` env var
  - Error handling: catch `OpenAI.APIError` for specific error types
  - Rate limits: Tier 1 = 500 RPM, 200K TPM for gpt-4o-mini
  - Model name: `gpt-4o-mini` (not `gpt-4-mini` or `gpt4o-mini`)

### GPT-4o-mini Specs
- **Pricing:** $0.15/1M input tokens, $0.60/1M output tokens
- **Context window:** 128,000 tokens
- **Max output:** 16,384 tokens
- **Speed:** Fast (ideal for interactive use)
- **Features:** Structured outputs, function calling, streaming supported

---

## Library 5: dotenv

- **Docs:** https://github.com/motdotla/dotenv
- **Install:** `npm install dotenv`
- **Example:**
```javascript
// At the VERY TOP of your entry point (index.js)
require('dotenv').config();

// Now process.env.OPENAI_API_KEY is available
console.log(process.env.OPENAI_API_KEY);
```
- **Gotchas:**
  - Must be called BEFORE accessing env vars
  - `.env` file should be in project root
  - Add `.env` to `.gitignore` — never commit secrets
  - Provide `.env.example` with placeholder values

---

## Library 6: nanoid (for ID generation)

- **Docs:** https://github.com/ai/nanoid
- **Install:** `npm install nanoid`
- **Example:**
```javascript
// nanoid is ESM-only in v4+, use dynamic import in CommonJS:
let nanoid;
(async () => {
  ({ nanoid } = await import('nanoid'));
})();

// Or use v3 for CommonJS compatibility:
// npm install nanoid@3
const { nanoid } = require('nanoid');

const id = nanoid();  // => "V1StGXR8_Z5jdHi6B-myT" (21 chars)

// Custom prefix for generations
const genId = `gen_${nanoid(12)}`;  // => "gen_Uakgb_J5m9g"
```
- **Gotchas:**
  - v4+ is ESM-only — use `nanoid@3` for CommonJS (`require()`)
  - Default 21 chars, URL-safe
  - Cryptographically secure random

---

## Chrome Extension (Manifest V3)

- **Docs:** https://developer.chrome.com/docs/extensions/reference/manifest/content-scripts
- **No npm install** — just files in `extension/` folder

### manifest.json Template
```json
{
  "manifest_version": 3,
  "name": "LeadScout",
  "version": "1.0.0",
  "description": "Generate personalized cold email lines from any LinkedIn profile",
  "permissions": ["activeTab", "scripting", "storage"],
  "host_permissions": ["https://www.linkedin.com/*"],
  "action": {
    "default_popup": "popup/popup.html",
    "default_icon": {
      "16": "icons/icon16.png",
      "48": "icons/icon48.png",
      "128": "icons/icon128.png"
    }
  },
  "content_scripts": [
    {
      "matches": ["https://www.linkedin.com/in/*"],
      "js": ["content/scraper.js"]
    }
  ],
  "background": {
    "service_worker": "background/service-worker.js"
  }
}
```

### Key Concepts
- **content_scripts:** Auto-injected into matching pages (LinkedIn profiles)
- **popup:** UI when user clicks extension icon
- **service_worker:** Background script (replaces persistent background page from MV2)
- **host_permissions:** Required for LinkedIn access

### Communication Pattern
```javascript
// content/scraper.js - Scrape and store data
chrome.runtime.sendMessage({ type: 'PROFILE_DATA', data: profileData });

// popup/popup.js - Request data from content script
chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  chrome.tabs.sendMessage(tabs[0].id, { type: 'GET_PROFILE' }, (response) => {
    // Handle profile data
  });
});

// Or use chrome.scripting.executeScript from popup
chrome.scripting.executeScript({
  target: { tabId: tab.id },
  func: scrapeProfile
}).then((results) => {
  const profileData = results[0].result;
});
```

- **Gotchas:**
  - **MV3 service workers are not persistent** — they can be terminated. Don't store state there.
  - Use `chrome.storage.local` for persisting data between popup opens
  - Content scripts run in isolated world — can't access page's JS variables
  - LinkedIn's DOM changes frequently — selectors may need updates
  - `activeTab` permission only grants access when user clicks the extension

---

## LinkedIn DOM Scraping (Current Selectors)

**WARNING:** These selectors may break as LinkedIn updates their UI.

```javascript
const SELECTORS = {
  // Profile header
  name: 'h1.text-heading-xlarge',
  headline: 'div.text-body-medium.break-words',
  location: 'span.text-body-small.inline',
  
  // About section
  about: 'section#about div.display-flex.full-width div.inline-show-more-text span[aria-hidden="true"]',
  
  // Experience section (current role)
  company: 'li.artdeco-list__item div[data-view-name="profile-component-entity"] span.t-bold span[aria-hidden="true"]',
  currentRole: 'li.artdeco-list__item div[data-view-name="profile-component-entity"] div.t-bold span[aria-hidden="true"]',
  
  // Recent activity (posts) - if visible
  recentPosts: 'div.feed-shared-update-v2 span.break-words span[aria-hidden="true"]'
};

function scrapeProfile() {
  const getText = (selector) => {
    const el = document.querySelector(selector);
    return el ? el.textContent.trim() : '';
  };
  
  const getAllText = (selector) => {
    return Array.from(document.querySelectorAll(selector))
      .map(el => el.textContent.trim())
      .filter(Boolean)
      .slice(0, 3);  // Limit to 3 posts
  };
  
  return {
    name: getText(SELECTORS.name),
    headline: getText(SELECTORS.headline),
    location: getText(SELECTORS.location),
    about: getText(SELECTORS.about),
    company: getText(SELECTORS.company),
    currentRole: getText(SELECTORS.currentRole),
    recentPosts: getAllText(SELECTORS.recentPosts)
  };
}
```

- **Gotchas:**
  - LinkedIn loads content dynamically — may need to wait for elements
  - Sales Navigator has different DOM structure (out of MVP scope)
  - Some profiles have limited visibility — check if elements exist
  - Use `aria-hidden="true"` spans to get clean text (avoids screen reader duplicates)

---

## Recommended Patterns

### 1. Project Structure
```
leadscout/
├── server/
│   ├── index.js              # Entry point: dotenv, express, routes
│   ├── routes/api.js         # All API route handlers
│   ├── services/
│   │   ├── openai.js         # OpenAI client + generateLines()
│   │   └── prompts.js        # System/user prompt templates
│   ├── models/db.js          # Database setup + query functions
│   └── views/dashboard.html  # Server-rendered dashboard
├── extension/                # Chrome extension (separate from server)
├── package.json
├── .env                      # Secrets (gitignored)
└── .env.example              # Template for .env
```

### 2. Error Handling Pattern
```javascript
// Async route handler wrapper
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

app.post('/api/generate', asyncHandler(async (req, res) => {
  const { name } = req.body;
  if (!name) {
    return res.status(400).json({ error: 'Missing required field: name' });
  }
  
  const lines = await generateLines(req.body);
  res.json(lines);
}));

// Global error handler (at the end)
app.use((err, req, res, next) => {
  console.error(err);
  if (err instanceof OpenAI.APIError) {
    return res.status(500).json({ error: 'OpenAI API error', details: err.message });
  }
  res.status(500).json({ error: 'Internal server error' });
});
```

### 3. Environment Check on Startup
```javascript
require('dotenv').config();

if (!process.env.OPENAI_API_KEY) {
  console.error('ERROR: OPENAI_API_KEY not set. Copy .env.example to .env and add your key.');
  process.exit(1);
}
```

### 4. Clipboard API (Extension Popup)
```javascript
async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast('Copied!');
  } catch (err) {
    // Fallback for older browsers
    const textarea = document.createElement('textarea');
    textarea.value = text;
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
    showToast('Copied!');
  }
}
```

---

## Quick Install Commands

```bash
# Initialize project
cd leadscout/server
npm init -y

# Install all dependencies
npm install express cors better-sqlite3 openai dotenv nanoid@3

# Dev dependency (optional)
npm install --save-dev nodemon
```

### package.json scripts
```json
{
  "scripts": {
    "start": "node index.js",
    "dev": "nodemon index.js"
  }
}
```

---

## Confidence: HIGH

All libraries are well-documented, actively maintained, and widely used. The patterns above are production-tested.

**Key risks:**
1. LinkedIn DOM selectors — may need updates if LinkedIn changes their UI
2. OpenAI rate limits — unlikely to hit on MVP scale

---

*Research complete. Coder agent: you're clear to build.*
