const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');

const JWT_SECRET = process.env.JWT_SECRET;
const TOKEN_EXPIRY = '30d';

if (!JWT_SECRET || JWT_SECRET.length < 16) {
  throw new Error('JWT_SECRET must be configured and at least 16 characters long');
}

let db = null;

function initAuth(database) {
  db = database;
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    stripe_customer_id TEXT,
    has_payment_method INTEGER DEFAULT 0,
    free_calls_remaining INTEGER DEFAULT ${process.env.FREE_CALLS || 5},
    created_at TEXT DEFAULT (datetime('now')),
    last_login TEXT
  )`);
  const safeAlter = (sql) => {
    try { db.run(sql); } catch (e) {}
  };
  safeAlter(`ALTER TABLE users ADD COLUMN subscription_status TEXT`);
  safeAlter(`ALTER TABLE users ADD COLUMN subscription_product_slug TEXT`);
  safeAlter(`ALTER TABLE users ADD COLUMN subscription_id TEXT`);
  safeAlter(`ALTER TABLE users ADD COLUMN subscription_current_period_end TEXT`);
  safeAlter(`ALTER TABLE users ADD COLUMN last_payment_failed_at TEXT`);
}

async function register(email, password) {
  if (!email || !password) throw new Error('Email and password required');
  if (password.length < 6) throw new Error('Password must be at least 6 characters');

  const existing = db.exec(`SELECT id FROM users WHERE email = '${email.replace(/'/g, "''")}'`);
  if (existing.length > 0 && existing[0].values.length > 0) {
    throw new Error('Email already registered');
  }

  const id = uuidv4();
  const hash = await bcrypt.hash(password, 10);

  db.run(`INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)`, [id, email, hash]);

  const token = jwt.sign({ userId: id, email }, JWT_SECRET, { expiresIn: TOKEN_EXPIRY });
  return { userId: id, email, token, freeCallsRemaining: parseInt(process.env.FREE_CALLS || 5) };
}

async function login(email, password) {
  if (!email || !password) throw new Error('Email and password required');

  const result = db.exec(`SELECT id, email, password_hash, free_calls_remaining, has_payment_method, subscription_status, subscription_product_slug FROM users WHERE email = '${email.replace(/'/g, "''")}'`);
  if (result.length === 0 || result[0].values.length === 0) {
    throw new Error('Invalid email or password');
  }

  const [id, userEmail, hash, freeCalls, hasPayment, subscriptionStatus, subscriptionProductSlug] = result[0].values[0];
  const valid = await bcrypt.compare(password, hash);
  if (!valid) throw new Error('Invalid email or password');

  db.run(`UPDATE users SET last_login = datetime('now') WHERE id = ?`, [id]);

  const token = jwt.sign({ userId: id, email: userEmail }, JWT_SECRET, { expiresIn: TOKEN_EXPIRY });
  return {
    userId: id,
    email: userEmail,
    token,
    freeCallsRemaining: freeCalls,
    hasPaymentMethod: !!hasPayment,
    subscriptionStatus: subscriptionStatus || null,
    subscriptionProductSlug: subscriptionProductSlug || null
  };
}

function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch (e) {
    return null;
  }
}

function getUser(userId) {
  const result = db.exec(`SELECT id, email, free_calls_remaining, has_payment_method, stripe_customer_id, created_at, subscription_status, subscription_product_slug, subscription_id, subscription_current_period_end, last_payment_failed_at FROM users WHERE id = '${userId}'`);
  if (result.length === 0 || result[0].values.length === 0) return null;
  const [id, email, freeCalls, hasPayment, stripeId, createdAt, subscriptionStatus, subscriptionProductSlug, subscriptionId, subscriptionCurrentPeriodEnd, lastPaymentFailedAt] = result[0].values[0];
  return {
    id,
    email,
    freeCallsRemaining: freeCalls,
    hasPaymentMethod: !!hasPayment,
    stripeCustomerId: stripeId,
    createdAt,
    subscriptionStatus: subscriptionStatus || null,
    subscriptionProductSlug: subscriptionProductSlug || null,
    subscriptionId: subscriptionId || null,
    subscriptionCurrentPeriodEnd: subscriptionCurrentPeriodEnd || null,
    lastPaymentFailedAt: lastPaymentFailedAt || null
  };
}

function updateUser(userId, data) {
  const sets = Object.entries(data).map(([k, v]) => {
    const col = k.replace(/([A-Z])/g, '_$1').toLowerCase();
    return `${col} = ${typeof v === 'string' ? `'${v.replace(/'/g, "''")}'` : v}`;
  }).join(', ');
  db.run(`UPDATE users SET ${sets} WHERE id = ?`, [userId]);
}

function decrementFreeCalls(userId) {
  try {
    db.run(`UPDATE users SET free_calls_remaining = MAX(0, free_calls_remaining - 1) WHERE id = ?`, [userId]);
    console.log(`[auth] Decremented free calls for ${userId.slice(0, 8)}`);
  } catch (e) {
    console.error('[auth] decrementFreeCalls failed:', e.message);
  }
}

// Middleware: authenticate request
function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: { message: 'Missing authorization token. Sign up at the product to get started.', type: 'auth_error' } });
  }

  const token = authHeader.slice(7);
  const decoded = verifyToken(token);
  if (!decoded) {
    return res.status(401).json({ error: { message: 'Invalid or expired token. Please log in again.', type: 'auth_error' } });
  }

  const user = getUser(decoded.userId);
  if (!user) {
    return res.status(401).json({ error: { message: 'User not found.', type: 'auth_error' } });
  }

  // Check if user can make calls
  if (user.freeCallsRemaining <= 0 && !user.hasPaymentMethod) {
    return res.status(402).json({
      error: {
        message: 'Free calls exhausted. Please add a payment method to continue.',
        type: 'payment_required',
        addPaymentUrl: '/v1/billing/checkout'
      }
    });
  }

  req.user = user;
  next();
}

module.exports = { initAuth, register, login, verifyToken, getUser, updateUser, decrementFreeCalls, authMiddleware };
