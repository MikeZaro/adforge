const express = require('express');
const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { loadPipelineState, savePipelineState } = require('../../services/pipeline/pipelineState');
const router = express.Router();

let stripeService = null;

function init(services) {
  stripeService = services.stripeService;
}

function writeBillingArtifactsForSlug(slug, billingMeta) {
  if (!slug) return;
  const state = loadPipelineState();
  const matches = Object.entries(state)
    .filter(([, day]) => day && (day.slug === slug || (day.spec && day.spec.slug === slug)))
    .sort((a, b) => b[0].localeCompare(a[0]));

  if (!matches.length) return;
  const [date, dayState] = matches[0];
  dayState.billing = {
    ...(dayState.billing || {}),
    ...billingMeta,
    updatedAt: new Date().toISOString()
  };
  savePipelineState(state);

  const candidates = [
    path.join(BASE_DIR, 'builds', `${date}-${slug}`, 'BILLING-META.json'),
    path.join(BASE_DIR, 'products', `${date}-${slug}`, 'BILLING-META.json')
  ];

  for (const file of candidates) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(dayState.billing, null, 2), 'utf8');
    } catch (e) {}
  }

  const deployMetaPath = path.join(BASE_DIR, 'builds', `${date}-${slug}`, 'DEPLOY-META.json');
  if (fs.existsSync(deployMetaPath)) {
    try {
      const deployMeta = JSON.parse(fs.readFileSync(deployMetaPath, 'utf8'));
      deployMeta.billing = {
        ...(deployMeta.billing || {}),
        ...billingMeta,
        updatedAt: new Date().toISOString()
      };
      fs.writeFileSync(deployMetaPath, JSON.stringify(deployMeta, null, 2), 'utf8');
    } catch (e) {}
  }
}

// GET /api/stripe/config — public key for frontend
router.get('/api/stripe/config', (req, res) => {
  const { getPublishableKey } = require('../../services/integrations/stripeService');
  const key = getPublishableKey();
  res.json({ publishableKey: key || null });
});

// POST /api/stripe/create-product — create a subscription product + price
router.post('/api/stripe/create-product', express.json(), async (req, res) => {
  try {
    const { name, description, monthly_price, slug } = req.body;
    if (!name || !monthly_price) {
      return res.status(400).json({ error: 'name and monthly_price (in dollars) required' });
    }
    const { createSubscriptionProduct } = require('../../services/integrations/stripeService');
    const result = await createSubscriptionProduct(
      name,
      description || '',
      Math.round(monthly_price * 100),
      { source: 'mamba-pipeline', ...(slug ? { productSlug: slug } : {}) }
    );
    if (!result) return res.status(500).json({ error: 'Failed to create product' });
    const billingMeta = {
      slug: slug || null,
      stripeProductId: result.product.id,
      stripePriceId: result.price.id,
      monthlyPrice: monthly_price,
      currency: result.price.currency || 'usd',
      source: 'mamba-pipeline',
      createdAt: new Date().toISOString()
    };
    if (slug) writeBillingArtifactsForSlug(slug, billingMeta);
    res.json({ product_id: result.product.id, price_id: result.price.id, monthly_price, slug: slug || null, billing: billingMeta });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/stripe/checkout — create a checkout session for subscription
router.post('/api/stripe/checkout', express.json(), async (req, res) => {
  try {
    const { price_id, success_url, cancel_url, email } = req.body;
    if (!price_id || !success_url || !cancel_url) {
      return res.status(400).json({ error: 'price_id, success_url, and cancel_url required' });
    }
    const { createCheckoutSession } = require('../../services/integrations/stripeService');
    const session = await createCheckoutSession(price_id, success_url, cancel_url, email);
    if (!session) return res.status(500).json({ error: 'Failed to create checkout session' });
    res.json({ session_id: session.id, url: session.url });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/stripe/portal — create a customer portal session
router.post('/api/stripe/portal', express.json(), async (req, res) => {
  try {
    const { customer_id, return_url } = req.body;
    if (!customer_id || !return_url) {
      return res.status(400).json({ error: 'customer_id and return_url required' });
    }
    const { createPortalSession } = require('../../services/integrations/stripeService');
    const session = await createPortalSession(customer_id, return_url);
    if (!session) return res.status(500).json({ error: 'Failed to create portal session' });
    res.json({ url: session.url });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/stripe/subscriptions — list active subscriptions
router.get('/api/stripe/subscriptions', async (req, res) => {
  try {
    const { listSubscriptions } = require('../../services/integrations/stripeService');
    const subs = await listSubscriptions();
    res.json({
      count: subs.length,
      subscriptions: subs.map(s => ({
        id: s.id,
        customer: s.customer,
        status: s.status,
        plan: s.items.data[0]?.price?.id,
        amount: s.items.data[0]?.price?.unit_amount,
        current_period_end: s.current_period_end
      }))
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/stripe/webhook — handle Stripe events
router.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  const { getStripeClient } = require('../../services/integrations/stripeService');
  const stripe = getStripeClient();
  if (!stripe) return res.status(503).json({ error: 'Stripe not configured' });

  const event = req.body;
  let parsed;
  try {
    parsed = JSON.parse(typeof event === 'string' ? event : event.toString());
  } catch (e) {
    return res.status(400).json({ error: 'Invalid payload' });
  }

  const type = parsed.type;
  const data = parsed.data?.object;

  switch (type) {
    case 'checkout.session.completed':
      console.log(`[stripe] Checkout completed: ${data.id} (${data.customer_email || data.customer})`);
      break;
    case 'customer.subscription.created':
      console.log(`[stripe] Subscription created: ${data.id} (${data.customer})`);
      break;
    case 'customer.subscription.updated':
      console.log(`[stripe] Subscription updated: ${data.id} status=${data.status}`);
      break;
    case 'customer.subscription.deleted':
      console.log(`[stripe] Subscription canceled: ${data.id} (${data.customer})`);
      break;
    case 'invoice.payment_failed':
      console.log(`[stripe] Payment failed: invoice ${data.id} (${data.customer})`);
      break;
    default:
      console.log(`[stripe] Unhandled event: ${type}`);
  }

  res.json({ received: true });
});

module.exports = router;
module.exports.init = init;
