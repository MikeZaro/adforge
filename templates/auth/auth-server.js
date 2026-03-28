// AdForge Auth Server — Mount on product Express app
// Proxies auth requests to the AI proxy and provides local session management

const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();

const PROXY_URL = process.env.OPENAI_BASE_URL || process.env.ADFORGE_PROXY_URL || 'http://localhost:4000';
const BILLING_META_PATH = path.join(__dirname, '..', 'BILLING-META.json');

function readBillingMeta() {
  try {
    if (fs.existsSync(BILLING_META_PATH)) {
      return JSON.parse(fs.readFileSync(BILLING_META_PATH, 'utf8'));
    }
  } catch (e) {}
  return {};
}

// Proxy auth routes to AI proxy
router.post('/auth/register', express.json(), async (req, res) => {
  try {
    const response = await fetch(`${PROXY_URL}/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body)
    });
    const data = await response.json();
    res.status(response.status).json(data);
  } catch (e) {
    res.status(500).json({ error: { message: 'Auth service unavailable', type: 'proxy_error' } });
  }
});

router.post('/auth/login', express.json(), async (req, res) => {
  try {
    const response = await fetch(`${PROXY_URL}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body)
    });
    const data = await response.json();
    res.status(response.status).json(data);
  } catch (e) {
    res.status(500).json({ error: { message: 'Auth service unavailable', type: 'proxy_error' } });
  }
});

router.get('/auth/me', async (req, res) => {
  try {
    const response = await fetch(`${PROXY_URL}/v1/auth/me`, {
      headers: { 'Authorization': req.headers.authorization || '' }
    });
    const data = await response.json();
    res.status(response.status).json(data);
  } catch (e) {
    res.status(500).json({ error: { message: 'Auth service unavailable', type: 'proxy_error' } });
  }
});

router.get('/billing/config', (req, res) => {
  const billing = readBillingMeta();
  res.json({
    success: true,
    billing: {
      stripeProductId: billing.stripeProductId || null,
      stripePriceId: billing.stripePriceId || null,
      monthlyPrice: billing.monthlyPrice || null,
      currency: billing.currency || 'usd',
      slug: billing.slug || null
    }
  });
});

router.get('/billing/checkout', async (req, res) => {
  try {
    const billing = readBillingMeta();
    const params = new URLSearchParams({
      userId: req.query.userId || '',
      productSlug: billing.slug || req.query.productSlug || ''
    });
    if (billing.stripePriceId) params.set('priceId', billing.stripePriceId);

    const response = await fetch(`${PROXY_URL}/v1/billing/checkout?${params.toString()}`, {
      headers: { 'Referer': `${req.protocol}://${req.get('host')}` }
    });
    if (response.redirected) {
      res.redirect(response.url);
    } else {
      const data = await response.json();
      res.status(response.status).json(data);
    }
  } catch (e) {
    res.status(500).json({ error: { message: 'Billing service unavailable' } });
  }
});

module.exports = router;
