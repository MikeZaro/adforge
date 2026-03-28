const ADMIN_SECRET = process.env.DASHBOARD_ADMIN_SECRET || process.env.ADMIN_SECRET || '';
const ALLOWED_ADMIN_ORIGINS = String(process.env.DASHBOARD_ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const { appendAuditLine } = require('../../shared/securityConfig');

const authAttempts = new Map();
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 30;

function extractBearerToken(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return '';
  return header.slice(7).trim();
}

function getRequestIdentity(req) {
  return String(
    req.ip
    || req.headers['x-forwarded-for']
    || req.connection?.remoteAddress
    || 'unknown'
  );
}

function isRateLimited(req) {
  const key = `${getRequestIdentity(req)}|${req.path}`;
  const now = Date.now();
  const attempts = (authAttempts.get(key) || []).filter((timestamp) => timestamp > now - RATE_LIMIT_WINDOW_MS);
  attempts.push(now);
  authAttempts.set(key, attempts);
  return attempts.length > RATE_LIMIT_MAX_ATTEMPTS;
}

function isAllowedAdminOrigin(req) {
  if (!ALLOWED_ADMIN_ORIGINS.length) return true;
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  const originCandidate = origin || (referer ? (() => {
    try { return new URL(referer).origin; } catch (e) { return ''; }
  })() : '');

  return !originCandidate || ALLOWED_ADMIN_ORIGINS.includes(originCandidate);
}

function requireDashboardAdmin(req, res, next) {
  if (isRateLimited(req)) {
    appendAuditLine({
      type: 'dashboard_admin_rate_limited',
      path: req.path,
      method: req.method,
      ip: getRequestIdentity(req)
    });
    return res.status(429).json({
      error: 'Too many admin requests. Please slow down.'
    });
  }

  if (!ADMIN_SECRET) {
    appendAuditLine({
      type: 'dashboard_admin_missing_secret',
      path: req.path,
      method: req.method,
      ip: getRequestIdentity(req)
    });
    return res.status(503).json({
      error: 'Dashboard admin secret is not configured'
    });
  }

  const providedSecret =
    (req.headers['x-admin-secret'] && String(req.headers['x-admin-secret']).trim())
    || extractBearerToken(req);

  if (!providedSecret || providedSecret !== ADMIN_SECRET) {
    appendAuditLine({
      type: 'dashboard_admin_auth_failed',
      path: req.path,
      method: req.method,
      ip: getRequestIdentity(req)
    });
    return res.status(403).json({
      error: 'Dashboard admin authorization required'
    });
  }

  if (!isAllowedAdminOrigin(req)) {
    appendAuditLine({
      type: 'dashboard_admin_origin_blocked',
      path: req.path,
      method: req.method,
      ip: getRequestIdentity(req),
      origin: req.headers.origin || null,
      referer: req.headers.referer || null
    });
    return res.status(403).json({
      error: 'Dashboard admin origin not allowed'
    });
  }

  appendAuditLine({
    type: 'dashboard_admin_authorized',
    path: req.path,
    method: req.method,
    ip: getRequestIdentity(req)
  });

  next();
}

module.exports = {
  requireDashboardAdmin
};
