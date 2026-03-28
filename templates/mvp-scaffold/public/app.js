// Frontend logic — form handling, API calls, result display
// Uses window._afAuth.authFetch() for AI-powered endpoints

// === FOUNDATION: Analytics + Waitlist (do not remove) ===

function afTrack(event, properties = {}) {
  fetch('/api/analytics/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event, properties })
  }).catch(() => {});
}

function trackFactoryStage(event, properties = {}) {
  afTrack(event, {
    stage: 'product',
    path: window.location.pathname,
    ...properties
  });
}

// Track pageview
afTrack('pageview', { path: window.location.pathname, referrer: document.referrer });
trackFactoryStage('factory_pageview', { referrer: document.referrer });

function renderBillingBanner() {
  const priceEl = document.getElementById('billing-price');
  const copyEl = document.getElementById('billing-copy');
  const titleEl = document.getElementById('billing-title');
  const ctaEl = document.getElementById('billing-cta');
  if (!priceEl || !copyEl || !titleEl || !ctaEl) return;

  const auth = window._afAuth;
  const billing = auth && auth.billing ? auth.billing : null;
  const user = auth && auth.user ? auth.user : null;
  const priceText = billing && billing.monthlyPrice
    ? `$${billing.monthlyPrice}/${(billing.currency || 'usd').toLowerCase() === 'usd' ? 'mo' : billing.currency}`
    : 'Custom pricing';

  priceEl.textContent = priceText;

  if (user && user.hasPaymentMethod) {
    titleEl.textContent = 'You have paid access';
    copyEl.textContent = 'Your account already has a payment method. Keep using the product and upgrade flows will use this product plan.';
    ctaEl.textContent = 'Manage Access';
  } else if (user) {
    titleEl.textContent = 'Upgrade to unlimited usage';
    copyEl.textContent = 'You are signed in. Upgrade this account to the paid plan for uninterrupted access to this product.';
    ctaEl.textContent = 'Upgrade Now';
  } else {
    titleEl.textContent = 'Unlock the full product';
    copyEl.textContent = 'Create an account to start free, then upgrade to this paid plan when you are ready for unlimited usage.';
    ctaEl.textContent = 'Sign Up To Upgrade';
  }
}

function initBillingBanner() {
  const ctaEl = document.getElementById('billing-cta');
  if (!ctaEl) return;
  renderBillingBanner();
  ctaEl.addEventListener('click', () => {
    const auth = window._afAuth;
    if (!auth) return;
    trackFactoryStage('upgrade_cta_clicked', { location: 'billing_banner', hasUser: !!auth.user });
    if (!auth.user) {
      trackFactoryStage('auth_prompt_opened', { source: 'billing_banner' });
      auth.showModal();
      return;
    }
    trackFactoryStage('checkout_started', { source: 'billing_banner' });
    auth._startCheckout();
  });

  const sync = () => renderBillingBanner();
  if (window._afAuth) {
    const prev = window._afAuth.onAuthChange;
    window._afAuth.onAuthChange = (user) => {
      if (typeof prev === 'function') prev(user);
      sync();
    };
  }
  setTimeout(sync, 400);
}

// Waitlist logic
(async function initWaitlist() {
  const banner = document.getElementById('waitlist-banner');
  const countEl = document.getElementById('waitlist-count');
  const wlForm = document.getElementById('waitlist-form');
  const wlMsg = document.getElementById('waitlist-msg');
  if (!banner) return;

  try {
    const res = await fetch('/api/waitlist/count');
    const data = await res.json();
    if (data.success) countEl.textContent = data.count;
  } catch (_) {}

  // Show banner if user not logged in
  const checkBanner = () => {
    if (window._afAuth && window._afAuth.user) {
      banner.style.display = 'none';
    } else {
      banner.style.display = 'block';
    }
  };
  checkBanner();
  if (window._afAuth) window._afAuth.onAuthChange = () => checkBanner();

  if (wlForm) {
    wlForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = document.getElementById('waitlist-email').value.trim();
      if (!email) return;
      try {
        const res = await fetch('/api/waitlist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email })
        });
        const data = await res.json();
        if (data.success) {
          wlMsg.className = 'waitlist-msg success';
          wlMsg.textContent = data.message;
          countEl.textContent = data.count;
          afTrack('waitlist_signup_frontend', { email: email.replace(/(.{2}).*(@.*)/, '$1***$2') });
          trackFactoryStage('waitlist_signup', { source: 'product_waitlist' });
        } else {
          wlMsg.className = 'waitlist-msg error';
          wlMsg.textContent = data.error || 'Something went wrong';
        }
      } catch (err) {
        wlMsg.className = 'waitlist-msg error';
        wlMsg.textContent = 'Network error. Please try again.';
      }
    });
  }
})();

initBillingBanner();

// === PRODUCT-SPECIFIC LOGIC ===

const form = document.getElementById('main-form');
const loading = document.getElementById('loading');
const results = document.getElementById('results');
const resultsContent = document.getElementById('results-content');
const errorEl = document.getElementById('error');

// CUSTOMIZE: Update this handler for your product's core action
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  showLoading();

  const input = document.getElementById('input-field').value.trim();
  if (!input) {
    showError('Please enter some text.');
    return;
  }

  try {
    trackFactoryStage('activation_started', { inputLength: input.length });
    trackFactoryStage('core_action_submitted', { inputLength: input.length });
    // Use authFetch for AI-powered endpoints, plain fetch for basic CRUD
    const res = await window._afAuth.authFetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input })
    });

    const data = await res.json();
    if (!data.success) throw new Error(data.error || 'Request failed');

    displayResults(data.data);
  } catch (err) {
    trackFactoryStage('core_action_failed', { message: err.message || 'Request failed' });
    showError(err.message);
  }
});

function showLoading() {
  loading.style.display = 'block';
  results.style.display = 'none';
  errorEl.style.display = 'none';
}

function displayResults(data) {
  loading.style.display = 'none';
  results.style.display = 'block';
  // CUSTOMIZE: Format your results here
  resultsContent.innerHTML = `<pre>${typeof data === 'string' ? data : JSON.stringify(data, null, 2)}</pre>`;
  trackFactoryStage('core_action_completed', {
    resultType: typeof data === 'string' ? 'text' : 'object',
    resultSize: typeof data === 'string' ? data.length : JSON.stringify(data).length
  });

  const completedCount = Number(window.__afCompletedCount || 0) + 1;
  window.__afCompletedCount = completedCount;
  if (completedCount > 1) {
    trackFactoryStage('repeat_usage', { completedCount });
    trackFactoryStage('core_action_completed_repeat', { completedCount });
  }
}

function showError(message) {
  loading.style.display = 'none';
  errorEl.style.display = 'block';
  errorEl.textContent = message;
}

function copyResults() {
  const text = resultsContent.innerText;
  navigator.clipboard.writeText(text).then(() => {
    const btn = results.querySelector('.btn-secondary');
    const orig = btn.textContent;
    btn.textContent = 'Copied!';
    setTimeout(() => { btn.textContent = orig; }, 1500);
  });
  trackFactoryStage('result_copied', { length: text.length });
}
