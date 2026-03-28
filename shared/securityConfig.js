const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('./config');

const AUDIT_LOG_PATH = path.join(BASE_DIR, 'dashboard', 'security-audit.log');

function appendAuditLine(event) {
  try {
    const line = JSON.stringify({
      at: new Date().toISOString(),
      ...event
    });
    fs.appendFileSync(AUDIT_LOG_PATH, `${line}\n`, 'utf8');
  } catch (error) {
    // Never let audit logging break startup or request handling.
  }
}

function validateDashboardSecurityConfig() {
  const errors = [];
  const warnings = [];

  const adminSecret = process.env.DASHBOARD_ADMIN_SECRET || process.env.ADMIN_SECRET || '';
  if (!adminSecret) {
    errors.push('DASHBOARD_ADMIN_SECRET (or ADMIN_SECRET) is required for protected dashboard mutation routes');
  } else if (adminSecret.length < 16) {
    errors.push('DASHBOARD_ADMIN_SECRET must be at least 16 characters long');
  }

  const allowedOrigins = String(process.env.DASHBOARD_ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (!allowedOrigins.length) {
    warnings.push('DASHBOARD_ALLOWED_ORIGINS is not set; dashboard admin routes will rely on secret-only protection');
  }

  return { errors, warnings };
}

function validateProxySecurityConfig() {
  const errors = [];
  const warnings = [];

  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
    errors.push('JWT_SECRET must be configured and at least 16 characters long');
  }

  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    warnings.push('STRIPE_WEBHOOK_SECRET is not configured; Stripe webhooks will fail closed');
  }

  const proxyOrigins = String(process.env.PROXY_ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (!proxyOrigins.length) {
    warnings.push('PROXY_ALLOWED_ORIGINS is not set; proxy CORS will allow only built-in localhost defaults');
  }

  return { errors, warnings };
}

function reportSecurityConfig(label, result, logger = console) {
  (result.warnings || []).forEach((warning) => {
    logger.warn(`[security:${label}] ${warning}`);
  });
  if ((result.errors || []).length) {
    const message = result.errors.map((entry) => `[security:${label}] ${entry}`).join('\n');
    throw new Error(message);
  }
}

module.exports = {
  appendAuditLine,
  validateDashboardSecurityConfig,
  validateProxySecurityConfig,
  reportSecurityConfig
};
