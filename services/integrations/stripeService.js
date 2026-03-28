const fs = require('fs');
const path = require('path');
let Stripe;
try { Stripe = require('stripe'); } catch (e) { Stripe = null; }
const { CONFIG_DIR } = require('../../shared/config');
const { getEmailConfig } = require('./emailService');

let stripeClient = null;

function slugifyProductKey(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function initStripe() {
  if (!Stripe) { console.log('[stripe] stripe package not installed — Stripe disabled'); return; }
  const emailConfig = getEmailConfig();
  if (!emailConfig || !emailConfig.stripe_secret_key || emailConfig.stripe_secret_key.includes('YOUR_')) {
    console.log('[stripe] No stripe_secret_key configured — Stripe disabled');
    return;
  }
  try {
    stripeClient = new Stripe(emailConfig.stripe_secret_key);
    console.log('[stripe] Stripe configured');
  } catch (e) {
    console.log('[stripe] Failed to init Stripe:', e.message);
  }
}

function getStripeClient() {
  return stripeClient;
}

function getPublishableKey() {
  const emailConfig = getEmailConfig();
  return emailConfig && emailConfig.stripe_publishable_key || null;
}

/**
 * Create a Stripe product + price for a subscription plan
 */
async function createSubscriptionProduct(name, description, monthlyPriceCents, metadata = {}) {
  if (!stripeClient) { console.log('[stripe] Not initialized'); return null; }
  try {
    const product = await stripeClient.products.create({
      name,
      description,
      metadata
    });

    const price = await stripeClient.prices.create({
      product: product.id,
      unit_amount: monthlyPriceCents,
      currency: 'usd',
      recurring: { interval: 'month' }
    });

    console.log(`[stripe] Created product "${name}" (${product.id}) with price $${monthlyPriceCents / 100}/mo (${price.id})`);
    return { product, price };
  } catch (e) {
    console.error('[stripe] Failed to create product:', e.message);
    return null;
  }
}

/**
 * Create a Stripe Checkout session for a subscription
 */
async function createCheckoutSession(priceId, successUrl, cancelUrl, customerEmail = null) {
  if (!stripeClient) { console.log('[stripe] Not initialized'); return null; }
  try {
    const params = {
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: successUrl,
      cancel_url: cancelUrl
    };
    if (customerEmail) params.customer_email = customerEmail;

    const session = await stripeClient.checkout.sessions.create(params);
    console.log(`[stripe] Checkout session created: ${session.id}`);
    return session;
  } catch (e) {
    console.error('[stripe] Failed to create checkout session:', e.message);
    return null;
  }
}

/**
 * Create a customer portal session for managing subscriptions
 */
async function createPortalSession(customerId, returnUrl) {
  if (!stripeClient) { console.log('[stripe] Not initialized'); return null; }
  try {
    const session = await stripeClient.billingPortal.sessions.create({
      customer: customerId,
      return_url: returnUrl
    });
    return session;
  } catch (e) {
    console.error('[stripe] Failed to create portal session:', e.message);
    return null;
  }
}

/**
 * List all active subscriptions
 */
async function listSubscriptions(limit = 100) {
  if (!stripeClient) return [];
  try {
    const subs = await stripeClient.subscriptions.list({
      limit,
      status: 'active',
      expand: [
        'data.items.data.price.product',
        'data.latest_invoice.charge.balance_transaction',
        'data.latest_invoice.payment_intent.latest_charge.balance_transaction'
      ]
    });
    return subs.data;
  } catch (e) {
    console.error('[stripe] Failed to list subscriptions:', e.message);
    return [];
  }
}

function summarizeSubscriptionsByProduct(subscriptions = []) {
  const bySlug = {};

  for (const sub of subscriptions) {
    const items = sub.items && sub.items.data ? sub.items.data : [];
    for (const item of items) {
      const price = item.price || {};
      const product = price.product && typeof price.product === 'object' ? price.product : null;
      const metadata = product && product.metadata ? product.metadata : {};
      const slug =
        metadata.productSlug ||
        metadata.slug ||
        metadata.product_slug ||
        slugifyProductKey(product && product.name);

      if (!slug) continue;
      if (!bySlug[slug]) {
        bySlug[slug] = {
          slug,
          count: 0,
          mrr: 0,
          subscriptionIds: [],
          latestGross: 0,
          latestFees: 0,
          latestNet: 0,
          invoicesWithFees: 0
        };
      }

      bySlug[slug].count += 1;
      bySlug[slug].mrr += (price.unit_amount || 0) / 100;
      if (sub.id) bySlug[slug].subscriptionIds.push(sub.id);

      const latestInvoice = sub.latest_invoice && typeof sub.latest_invoice === 'object'
        ? sub.latest_invoice
        : null;
      const charge =
        (latestInvoice && latestInvoice.charge && typeof latestInvoice.charge === 'object' && latestInvoice.charge)
        || (latestInvoice && latestInvoice.payment_intent && typeof latestInvoice.payment_intent === 'object'
          && latestInvoice.payment_intent.latest_charge
          && typeof latestInvoice.payment_intent.latest_charge === 'object'
          && latestInvoice.payment_intent.latest_charge)
        || null;
      const balanceTransaction = charge && charge.balance_transaction && typeof charge.balance_transaction === 'object'
        ? charge.balance_transaction
        : null;

      if (balanceTransaction) {
        bySlug[slug].latestGross += (Number(balanceTransaction.amount || 0) / 100);
        bySlug[slug].latestFees += (Number(balanceTransaction.fee || 0) / 100);
        bySlug[slug].latestNet += (Number(balanceTransaction.net || 0) / 100);
        bySlug[slug].invoicesWithFees += 1;
      }
    }
  }

  Object.values(bySlug).forEach((entry) => {
    entry.mrr = Math.round(entry.mrr * 100) / 100;
    entry.latestGross = Math.round(entry.latestGross * 100) / 100;
    entry.latestFees = Math.round(entry.latestFees * 100) / 100;
    entry.latestNet = Math.round(entry.latestNet * 100) / 100;
  });

  return bySlug;
}

/**
 * Health check — verifies API connectivity
 */
async function checkStripeHealth() {
  const result = { configured: false, authenticated: false, mode: null, error: null };

  if (!stripeClient) { result.error = 'Stripe client not initialized'; return result; }
  result.configured = true;

  try {
    const balance = await stripeClient.balance.retrieve();
    result.authenticated = true;
    result.mode = balance.livemode ? 'live' : 'test';
    result.currency = balance.available[0]?.currency || 'usd';
    result.available = balance.available[0]?.amount || 0;
  } catch (e) {
    result.error = e.message;
  }

  return result;
}

module.exports = {
  initStripe,
  getStripeClient,
  getPublishableKey,
  createSubscriptionProduct,
  createCheckoutSession,
  createPortalSession,
  listSubscriptions,
  summarizeSubscriptionsByProduct,
  checkStripeHealth
};
