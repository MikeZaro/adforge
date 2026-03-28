require('dotenv').config();
const express = require('express');
const cors = require('cors');
const OpenAI = require('openai');
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const { validateProxySecurityConfig, reportSecurityConfig } = require('../../shared/securityConfig');

const { initAuth, register, login, getUser, updateUser, decrementFreeCalls, authMiddleware } = require('./auth');
const { initUsage, recordUsage, getUserUsage, getRecentCalls } = require('./usage');
const { initBilling, createCustomer, createCheckoutSession, recordUsageToStripe, verifyWebhookEvent } = require('./billing');
const { estimateCost, isAllowedModel } = require('./models');

const app = express();

function parseAllowedOrigins() {
  const configured = String(process.env.PROXY_ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  const defaults = [
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:4000',
    'http://127.0.0.1:4000'
  ];

  return Array.from(new Set([...defaults, ...configured]));
}

const allowedOrigins = parseAllowedOrigins();
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Origin not allowed by proxy CORS policy'));
  }
}));
app.use((req, res, next) => {
  if (req.path === '/v1/billing/webhook') return next();
  return express.json({ limit: '1mb' })(req, res, next);
});

const PORT = process.env.PORT || 4000;
const MARKUP = parseFloat(process.env.MARKUP_MULTIPLIER || 5);
const DB_PATH = path.join(__dirname, 'data', 'proxy.db');

let openai = null;
let db = null;

// --- Database setup ---
async function initDB() {
  const SQL = await initSqlJs();
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  if (fs.existsSync(DB_PATH)) {
    const buf = fs.readFileSync(DB_PATH);
    db = new SQL.Database(buf);
  } else {
    db = new SQL.Database();
  }

  initAuth(db);
  initUsage(db);

  // Save DB periodically
  setInterval(() => {
    try {
      const data = db.export();
      fs.writeFileSync(DB_PATH, Buffer.from(data));
    } catch (e) { console.error('[db] Save failed:', e.message); }
  }, 30000);
}

function saveDB() {
  try {
    const data = db.export();
    fs.writeFileSync(DB_PATH, Buffer.from(data));
  } catch (e) {}
}

// --- OpenAI client ---
function initOpenAI() {
  const key = process.env.OPENAI_API_KEY;
  if (!key || key.includes('your-')) {
    console.warn('[proxy] No OpenAI API key — running in mock mode');
    return;
  }
  openai = new OpenAI({ apiKey: key });
  console.log('[proxy] OpenAI client initialized');
}

// --- Auth routes ---
app.post('/v1/auth/register', async (req, res) => {
  try {
    const { email, password } = req.body;
    const result = await register(email, password);

    // Create Stripe customer
    const stripeId = await createCustomer(email, result.userId);
    if (stripeId) {
      updateUser(result.userId, { stripeCustomerId: stripeId });
    }
    saveDB();

    res.json(result);
  } catch (e) {
    res.status(400).json({ error: { message: e.message, type: 'auth_error' } });
  }
});

app.post('/v1/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const result = await login(email, password);
    saveDB();
    res.json(result);
  } catch (e) {
    res.status(401).json({ error: { message: e.message, type: 'auth_error' } });
  }
});

app.get('/v1/auth/me', authMiddleware, (req, res) => {
  const usage = getUserUsage(req.user.id, 30);
  res.json({ user: req.user, usage });
});

// --- Billing routes ---
app.get('/v1/billing/checkout', authMiddleware, async (req, res) => {
  const { userId, priceId, productSlug } = req.query;
  const resolvedUserId = userId || req.user.id;
  if (resolvedUserId !== req.user.id) {
    return res.status(403).json({ error: 'Cannot create checkout for another user' });
  }

  const user = getUser(resolvedUserId);
  if (!user || !user.stripeCustomerId) return res.status(404).json({ error: 'User not found' });

  const returnUrl = req.headers.referer || req.headers.origin || 'http://localhost:3000';
  const url = await createCheckoutSession(user.stripeCustomerId, resolvedUserId, returnUrl, {
    priceId: priceId || null,
    productSlug: productSlug || 'unknown'
  });
  if (url) {
    res.redirect(url);
  } else {
    res.status(500).json({ error: 'Could not create checkout session. Stripe may not be configured.' });
  }
});

app.post('/v1/billing/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const signature = req.headers['stripe-signature'];
    const event = verifyWebhookEvent(req.body, signature);
    const type = event.type;
    const object = event.data && event.data.object ? event.data.object : {};
    const customerId = object.customer || null;

    let userId = null;
    if (customerId) {
      const result = db.exec(`SELECT id FROM users WHERE stripe_customer_id = '${String(customerId).replace(/'/g, "''")}'`);
      if (result.length > 0 && result[0].values.length > 0) {
        userId = result[0].values[0][0];
      }
    }

    if (type === 'setup_intent.succeeded' && userId) {
      updateUser(userId, { hasPaymentMethod: 1 });
      saveDB();
      console.log(`[billing] Payment method added for user ${userId}`);
    }

    if (type === 'checkout.session.completed' && userId) {
      const metadata = object.metadata || {};
      updateUser(userId, {
        hasPaymentMethod: 1,
        subscriptionStatus: object.mode === 'subscription' ? 'checkout_completed' : 'payment_method_added',
        subscriptionProductSlug: metadata.productSlug || null
      });
      saveDB();
    }

    if ((type === 'customer.subscription.created' || type === 'customer.subscription.updated') && userId) {
      const metadata = object.metadata || {};
      updateUser(userId, {
        hasPaymentMethod: 1,
        subscriptionStatus: object.status || 'active',
        subscriptionProductSlug: metadata.productSlug || null,
        subscriptionId: object.id || null,
        subscriptionCurrentPeriodEnd: object.current_period_end ? new Date(object.current_period_end * 1000).toISOString() : null
      });
      saveDB();
    }

    if (type === 'customer.subscription.deleted' && userId) {
      updateUser(userId, {
        subscriptionStatus: 'canceled',
        subscriptionId: object.id || null,
        subscriptionCurrentPeriodEnd: null
      });
      saveDB();
    }

    if (type === 'invoice.payment_failed' && userId) {
      updateUser(userId, {
        subscriptionStatus: 'past_due',
        lastPaymentFailedAt: new Date().toISOString()
      });
      saveDB();
    }
    res.json({ received: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// --- OpenAI proxy routes ---
app.post('/v1/chat/completions', authMiddleware, async (req, res) => {
  const { model, messages, ...params } = req.body;

  if (!isAllowedModel(model)) {
    return res.status(400).json({ error: { message: `Model ${model} not supported`, type: 'invalid_request_error' } });
  }

  // Mock mode if no OpenAI key
  if (!openai) {
    const mockResponse = {
      id: 'chatcmpl-mock-' + Date.now(),
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [{
        index: 0,
        message: { role: 'assistant', content: 'This is a demo response. The AI proxy is running in mock mode. Configure OPENAI_API_KEY to enable real AI responses.' },
        finish_reason: 'stop'
      }],
      usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 }
    };
    // Still track usage and decrement free calls in mock mode
    const cost = estimateCost(model, 10, 20, MARKUP);
    recordUsage(req.user.id, req.headers['x-product'] || 'unknown', model, 10, 20, cost, '/v1/chat/completions');
    if (req.user.freeCallsRemaining > 0) decrementFreeCalls(req.user.id);
    saveDB();
    return res.json(mockResponse);
  }

  try {
    const response = await openai.chat.completions.create({ model, messages, ...params });

    // Track usage
    const inputTokens = response.usage?.prompt_tokens || 0;
    const outputTokens = response.usage?.completion_tokens || 0;
    const cost = estimateCost(model, inputTokens, outputTokens, MARKUP);
    const product = req.headers['x-product'] || 'unknown';

    recordUsage(req.user.id, product, model, inputTokens, outputTokens, cost, '/v1/chat/completions');

    // Decrement free calls or bill Stripe
    if (req.user.freeCallsRemaining > 0) {
      decrementFreeCalls(req.user.id);
    } else if (req.user.stripeCustomerId) {
      await recordUsageToStripe(req.user.stripeCustomerId, cost, `${model} chat completion`);
    }

    saveDB();
    res.json(response);
  } catch (e) {
    console.error('[proxy] Chat completion error:', e.message);
    res.status(500).json({ error: { message: e.message, type: 'proxy_error' } });
  }
});

app.post('/v1/embeddings', authMiddleware, async (req, res) => {
  const { model, input } = req.body;

  if (!isAllowedModel(model)) {
    return res.status(400).json({ error: { message: `Model ${model} not supported`, type: 'invalid_request_error' } });
  }

  if (!openai) {
    // Mock embeddings
    const dim = 1536;
    const mockData = Array.isArray(input) ? input.map((_, i) => ({
      object: 'embedding', index: i,
      embedding: Array.from({ length: dim }, () => Math.random() * 2 - 1)
    })) : [{
      object: 'embedding', index: 0,
      embedding: Array.from({ length: dim }, () => Math.random() * 2 - 1)
    }];

    const cost = estimateCost(model, 10, 0, MARKUP);
    recordUsage(req.user.id, req.headers['x-product'] || 'unknown', model, 10, 0, cost, '/v1/embeddings');
    if (req.user.freeCallsRemaining > 0) decrementFreeCalls(req.user.id);
    saveDB();
    return res.json({
      object: 'list', data: mockData, model,
      usage: { prompt_tokens: 10, total_tokens: 10 }
    });
  }

  try {
    const response = await openai.embeddings.create({ model, input });

    const inputTokens = response.usage?.prompt_tokens || 0;
    const cost = estimateCost(model, inputTokens, 0, MARKUP);
    const product = req.headers['x-product'] || 'unknown';

    recordUsage(req.user.id, product, model, inputTokens, 0, cost, '/v1/embeddings');

    if (req.user.freeCallsRemaining > 0) {
      decrementFreeCalls(req.user.id);
    } else if (req.user.stripeCustomerId) {
      await recordUsageToStripe(req.user.stripeCustomerId, cost, `${model} embedding`);
    }

    saveDB();
    res.json(response);
  } catch (e) {
    console.error('[proxy] Embedding error:', e.message);
    res.status(500).json({ error: { message: e.message, type: 'proxy_error' } });
  }
});

// --- Usage routes ---
app.get('/v1/usage', authMiddleware, (req, res) => {
  const days = parseInt(req.query.days) || 30;
  const usage = getUserUsage(req.user.id, days);
  const recent = getRecentCalls(req.user.id, 10);
  res.json({ usage, recentCalls: recent, user: { freeCallsRemaining: req.user.freeCallsRemaining, hasPaymentMethod: req.user.hasPaymentMethod } });
});

// --- Health ---
app.get('/health', (req, res) => {
  res.json({ status: 'ok', openai: !!openai, stripe: !!process.env.STRIPE_SECRET_KEY, timestamp: new Date().toISOString() });
});

// --- Start ---
async function start() {
  reportSecurityConfig('proxy', validateProxySecurityConfig(), console);
  await initDB();
  initOpenAI();
  initBilling();

  app.listen(PORT, () => {
    console.log(`\n=== ADFORGE AI PROXY ===`);
    console.log(`  http://localhost:${PORT}`);
    console.log(`  OpenAI: ${openai ? 'LIVE' : 'MOCK MODE'}`);
    console.log(`  Stripe: ${process.env.STRIPE_SECRET_KEY ? 'configured' : 'disabled'}`);
    console.log(`  Free calls per user: ${process.env.FREE_CALLS || 5}`);
    console.log(`  Markup: ${MARKUP}x`);
    console.log(`  Endpoints:`);
    console.log(`    POST /v1/chat/completions`);
    console.log(`    POST /v1/embeddings`);
    console.log(`    POST /v1/auth/register`);
    console.log(`    POST /v1/auth/login`);
    console.log(`    GET  /v1/usage`);
    console.log(`    GET  /health`);
    console.log();
  });
}

start().catch(err => { console.error('Proxy start failed:', err); process.exit(1); });
