function isValidSlug(slug) {
  return typeof slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isValidEmail(email) {
  const normalized = normalizeEmail(email);
  return normalized.length > 3 && normalized.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized);
}

function sanitizeText(value, maxLength) {
  const normalized = String(value || '').replace(/\0/g, '').trim();
  return normalized.slice(0, maxLength);
}

function createMemoryRateLimiter({ windowMs, maxHits }) {
  const hitsByKey = new Map();

  return function rateLimit(req, res, next) {
    const ip = String(req.ip || req.headers['x-forwarded-for'] || req.connection?.remoteAddress || 'unknown');
    const key = `${ip}|${req.path}`;
    const now = Date.now();
    const hits = (hitsByKey.get(key) || []).filter((timestamp) => timestamp > now - windowMs);
    hits.push(now);
    hitsByKey.set(key, hits);

    if (hits.length > maxHits) {
      return res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
    }

    next();
  };
}

function buildPublicCors(allowedOriginsEnvKey) {
  const configured = String(process.env[allowedOriginsEnvKey] || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  return function publicCors(req, res, next) {
    const origin = req.headers.origin || '';
    const allowAny = configured.length === 0;
    const allowed = allowAny || !origin || configured.includes(origin);

    if (allowed) {
      res.set('Access-Control-Allow-Origin', allowAny ? '*' : origin || configured[0]);
      res.set('Vary', 'Origin');
    }

    res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(204).end();
    return next();
  };
}

module.exports = {
  isValidSlug,
  normalizeEmail,
  isValidEmail,
  sanitizeText,
  createMemoryRateLimiter,
  buildPublicCors
};
