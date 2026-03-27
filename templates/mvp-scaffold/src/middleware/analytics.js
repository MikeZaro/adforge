// Analytics middleware — auto-tracks API requests + provides track() helper
// No external dependencies — stores in SQLite analytics_events table

const db = require('../models/db');

/**
 * Express middleware: auto-tracks every request to /api/* routes.
 * Records: endpoint, method, userId (from auth), status code, response time.
 */
function analyticsMiddleware(req, res, next) {
  // Only track API routes (skip static files, admin, health checks)
  if (!req.path.startsWith('/api') || req.path === '/api/analytics/track') {
    return next();
  }

  const start = Date.now();

  // Hook into response finish to capture status code
  res.on('finish', () => {
    try {
      const duration = Date.now() - start;
      const userId = req.user?.id || req.headers['x-user-id'] || null;
      db.trackEvent(userId, 'api_request', {
        endpoint: req.path,
        method: req.method,
        status: res.statusCode,
        duration
      });
    } catch (_) {
      // Never let analytics break the app
    }
  });

  next();
}

/**
 * Track a custom event from a route handler.
 * Usage: track(req, 'form_submit', { formId: 'main' })
 */
function track(req, event, properties = {}) {
  try {
    const userId = req.user?.id || req.headers['x-user-id'] || null;
    db.trackEvent(userId, event, properties);
  } catch (_) {
    // Silent fail — analytics should never break business logic
  }
}

module.exports = { analyticsMiddleware, track };
