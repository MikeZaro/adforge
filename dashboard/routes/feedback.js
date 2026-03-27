const express = require('express');
const { appendFeedback, getFeedbackEntries, getFeedbackSummary } = require('../../services/feedback/feedbackStore');

const router = express.Router();

// --- CORS middleware for all feedback routes (deployed products call cross-origin) ---
function cors(req, res, next) {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
}
router.use('/api/feedback', cors);

// --- Simple rate limiter (10 req/min per IP, in-memory) ---
const rateLimits = new Map();
function rateLimit(req, res, next) {
  const ip = req.ip || req.connection.remoteAddress || 'unknown';
  const now = Date.now();
  const window = 60 * 1000;

  if (!rateLimits.has(ip)) rateLimits.set(ip, []);
  const hits = rateLimits.get(ip).filter(t => t > now - window);
  hits.push(now);
  rateLimits.set(ip, hits);

  if (hits.length > 10) {
    return res.status(429).json({ error: 'Too many requests. Try again in a minute.' });
  }
  next();
}

// Clean rate limit map every 5 minutes
setInterval(() => {
  const cutoff = Date.now() - 60 * 1000;
  for (const [ip, hits] of rateLimits) {
    const valid = hits.filter(t => t > cutoff);
    if (valid.length === 0) rateLimits.delete(ip);
    else rateLimits.set(ip, valid);
  }
}, 5 * 60 * 1000);

// ============================================================================
// POST /api/feedback/:slug — Form / general feedback submission
// ============================================================================
router.post('/api/feedback/:slug', express.json(), rateLimit, (req, res) => {
  try {
    const { slug } = req.params;
    const { type, category, message, rating, email, page, userAgent } = req.body;

    if (!message || typeof message !== 'string' || message.trim().length === 0) {
      return res.status(400).json({ error: 'Message is required' });
    }

    const entry = appendFeedback(slug, {
      type: type || 'form',
      category: category || 'general',
      content: {
        message: message.trim().slice(0, 5000),
        rating: rating ? Math.max(1, Math.min(5, parseInt(rating))) : null
      },
      source: {
        page: page || req.headers.referer || null,
        email: email || null,
        userAgent: userAgent || req.headers['user-agent'] || null
      }
    });

    console.log(`[feedback] ${slug}: ${type || 'form'} — "${message.trim().slice(0, 80)}"`);
    res.json({ saved: true, id: entry.id });
  } catch (error) {
    console.error('[feedback] Save failed:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================================
// POST /api/feedback/:slug/telemetry — Batched usage events
// ============================================================================
router.post('/api/feedback/:slug/telemetry', express.json({ limit: '100kb' }), (req, res) => {
  try {
    const { slug } = req.params;
    const { sessionId, events } = req.body;

    if (!Array.isArray(events) || events.length === 0) {
      return res.status(400).json({ error: 'Events array required' });
    }

    // Cap at 100 events per batch
    const batch = events.slice(0, 100);
    let saved = 0;

    for (const evt of batch) {
      appendFeedback(slug, {
        type: 'telemetry',
        category: evt.event === 'error' ? 'error' : 'usage',
        content: {
          event: evt.event,
          details: evt.message || evt.target || evt.feature || null,
          page: evt.page || null,
          stack: evt.stack || null,
          duration: evt.duration || null
        },
        source: { sessionId: sessionId || null },
        metadata: { processed: false }
      });
      saved++;
    }

    res.json({ saved: true, count: saved });
  } catch (error) {
    console.error('[feedback] Telemetry save failed:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================================
// POST /api/feedback/:slug/bug — Structured bug report
// ============================================================================
router.post('/api/feedback/:slug/bug', express.json(), rateLimit, (req, res) => {
  try {
    const { slug } = req.params;
    const { error: errorMsg, stack, page, userAgent, userDescription, steps } = req.body;

    if (!errorMsg) {
      return res.status(400).json({ error: 'Error message required' });
    }

    const entry = appendFeedback(slug, {
      type: 'bug_report',
      category: 'bug',
      content: {
        message: userDescription || errorMsg,
        error: errorMsg,
        stack: stack ? stack.slice(0, 3000) : null,
        steps: steps || null
      },
      source: {
        page: page || null,
        userAgent: userAgent || req.headers['user-agent'] || null
      }
    });

    console.log(`[feedback] ${slug}: bug — "${errorMsg.slice(0, 80)}"`);
    res.json({ saved: true, id: entry.id });
  } catch (error) {
    console.error('[feedback] Bug report save failed:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================================
// GET /api/feedback/:slug — Summary for dashboard
// ============================================================================
router.get('/api/feedback/:slug', (req, res) => {
  try {
    const summary = getFeedbackSummary(req.params.slug);
    res.json(summary);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================================================
// GET /api/feedback/:slug/raw — Paginated raw entries
// ============================================================================
router.get('/api/feedback/:slug/raw', (req, res) => {
  try {
    const { type, category, limit, offset } = req.query;
    const entries = getFeedbackEntries(req.params.slug, {
      type: type || undefined,
      category: category || undefined,
      limit: parseInt(limit) || 50,
      offset: parseInt(offset) || 0
    });
    res.json({ entries, count: entries.length });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================================================
// GET /api/feedback — List all products with feedback
// ============================================================================
router.get('/api/feedback', (req, res) => {
  try {
    const { listFeedbackSlugs, getFeedbackSummary } = require('../../services/feedback/feedbackStore');
    const slugs = listFeedbackSlugs();
    const summaries = slugs.map(slug => getFeedbackSummary(slug));
    res.json({ products: summaries });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
