let stripe = null;

function initBilling() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || key.includes('your-stripe')) {
    console.log('[billing] Stripe not configured — billing disabled');
    return;
  }
  stripe = require('stripe')(key);
  console.log('[billing] Stripe initialized');
}

async function createCustomer(email, userId) {
  if (!stripe) return null;
  try {
    const customer = await stripe.customers.create({
      email,
      metadata: { userId, source: 'adforge-proxy' }
    });
    return customer.id;
  } catch (e) {
    console.error('[billing] Create customer failed:', e.message);
    return null;
  }
}

async function createCheckoutSession(customerId, userId, returnUrl, options = {}) {
  if (!stripe) return null;
  try {
    const priceId = options.priceId || null;
    const productSlug = options.productSlug || 'unknown';
    const baseMetadata = { userId, productSlug };
    const session = priceId
      ? await stripe.checkout.sessions.create({
          customer: customerId,
          mode: 'subscription',
          payment_method_types: ['card'],
          line_items: [{ price: priceId, quantity: 1 }],
          success_url: `${returnUrl}?checkout=success`,
          cancel_url: `${returnUrl}?checkout=cancelled`,
          metadata: baseMetadata,
          subscription_data: {
            metadata: baseMetadata
          }
        })
      : await stripe.checkout.sessions.create({
          customer: customerId,
          mode: 'setup',
          payment_method_types: ['card'],
          success_url: `${returnUrl}?setup=success`,
          cancel_url: `${returnUrl}?setup=cancelled`,
          metadata: baseMetadata
        });
    return session.url;
  } catch (e) {
    console.error('[billing] Checkout session failed:', e.message);
    return null;
  }
}

async function recordUsageToStripe(customerId, amount, description) {
  if (!stripe || !process.env.STRIPE_PRICE_ID) return null;
  try {
    // Find or create subscription for metered billing
    const subs = await stripe.subscriptions.list({ customer: customerId, status: 'active', limit: 1 });
    let subId;

    if (subs.data.length > 0) {
      subId = subs.data[0].id;
    } else {
      // Create subscription with metered price
      const sub = await stripe.subscriptions.create({
        customer: customerId,
        items: [{ price: process.env.STRIPE_PRICE_ID }],
        payment_behavior: 'default_incomplete'
      });
      subId = sub.id;
    }

    // Record metered usage
    const subItem = (await stripe.subscriptionItems.list({ subscription: subId })).data[0];
    await stripe.subscriptionItems.createUsageRecord(subItem.id, {
      quantity: Math.ceil(amount * 10000), // Convert to usage units (0.0001 = 1 unit)
      timestamp: Math.floor(Date.now() / 1000),
      action: 'increment'
    });

    return true;
  } catch (e) {
    console.error('[billing] Usage record failed:', e.message);
    return false;
  }
}

async function hasPaymentMethod(customerId) {
  if (!stripe) return false;
  try {
    const methods = await stripe.paymentMethods.list({ customer: customerId, type: 'card', limit: 1 });
    return methods.data.length > 0;
  } catch (e) { return false; }
}

function verifyWebhookEvent(payload, signature) {
  if (!stripe) throw new Error('Stripe not configured');
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) throw new Error('STRIPE_WEBHOOK_SECRET is not configured');
  if (!signature) throw new Error('Missing Stripe signature');
  return stripe.webhooks.constructEvent(payload, signature, webhookSecret);
}

function getStripeClient() {
  return stripe;
}

module.exports = {
  initBilling,
  createCustomer,
  createCheckoutSession,
  recordUsageToStripe,
  hasPaymentMethod,
  verifyWebhookEvent,
  getStripeClient
};
