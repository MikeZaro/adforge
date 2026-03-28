const express = require('express');
const { appendFeedback, getFeedbackEntries, getFeedbackSummary } = require('../../services/feedback/feedbackStore');
const {
  isValidSlug,
  isValidEmail,
  sanitizeText,
  createMemoryRateLimiter,
  buildPublicCors
} = require('../../shared/publicRouteSecurity');

const router = express.Router();

// --- CORS middleware for all feedback routes (deployed products call cross-origin) ---
const cors = buildPublicCors('MAMBA_PUBLIC_FEEDBACK_ORIGINS');
router.use('/api/feedback', cors);

// --- Simple rate limiter (10 req/min per IP, in-memory) ---
const rateLimit = createMemoryRateLimiter({ windowMs: 60 * 1000, maxHits: 10 });
const telemetryRateLimit = createMemoryRateLimiter({ windowMs: 60 * 1000, maxHits: 20 });

// ============================================================================
// POST /api/feedback/:slug — Form / general feedback submission
// ============================================================================
router.post('/api/feedback/:slug', express.json({ limit: '25kb' }), rateLimit, (req, res) => {
  try {
    const { slug } = req.params;
    if (!isValidSlug(slug)) {
      return res.status(400).json({ error: 'Invalid product slug' });
    }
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
        page: sanitizeText(page || req.headers.referer || '', 500) || null,
        email: email && isValidEmail(email) ? sanitizeText(email, 254) : null,
        userAgent: sanitizeText(userAgent || req.headers['user-agent'] || '', 500) || null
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
router.post('/api/feedback/:slug/telemetry', express.json({ limit: '50kb' }), telemetryRateLimit, (req, res) => {
  try {
    const { slug } = req.params;
    if (!isValidSlug(slug)) {
      return res.status(400).json({ error: 'Invalid product slug' });
    }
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
          details: sanitizeText(evt.message || evt.target || evt.feature || '', 1000) || null,
          page: sanitizeText(evt.page || '', 500) || null,
          stack: sanitizeText(evt.stack || '', 3000) || null,
          duration: evt.duration || null
        },
        source: { sessionId: sanitizeText(sessionId || '', 120) || null },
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
router.post('/api/feedback/:slug/bug', express.json({ limit: '25kb' }), rateLimit, (req, res) => {
  try {
    const { slug } = req.params;
    if (!isValidSlug(slug)) {
      return res.status(400).json({ error: 'Invalid product slug' });
    }
    const { error: errorMsg, stack, page, userAgent, userDescription, steps } = req.body;

    if (!errorMsg) {
      return res.status(400).json({ error: 'Error message required' });
    }

    const entry = appendFeedback(slug, {
      type: 'bug_report',
      category: 'bug',
      content: {
        message: userDescription || errorMsg,
        error: sanitizeText(errorMsg, 1000),
        stack: stack ? sanitizeText(stack, 3000) : null,
        steps: steps ? sanitizeText(steps, 2000) : null
      },
      source: {
        page: sanitizeText(page || '', 500) || null,
        userAgent: sanitizeText(userAgent || req.headers['user-agent'] || '', 500) || null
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
    if (!isValidSlug(req.params.slug)) {
      return res.status(400).json({ error: 'Invalid product slug' });
    }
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
    if (!isValidSlug(req.params.slug)) {
      return res.status(400).json({ error: 'Invalid product slug' });
    }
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
