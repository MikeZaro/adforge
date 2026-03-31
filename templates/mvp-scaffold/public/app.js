// Frontend logic — form handling, API calls, workflow queue display
// Uses window._afAuth.authFetch() for protected product endpoints

// === FOUNDATION: Analytics + Waitlist (do not remove) ===

function afTrack(event, properties = {}) {
  fetch('/api/analytics/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event, properties })
  }).catch(() => {});
}

const AF_PRODUCT_ANALYTICS = {
  features: {
    core: '__AF_CORE_FEATURE__',
    secondary: '__AF_SECONDARY_FEATURE__',
    auth: '__AF_AUTH_FEATURE__',
    billing: '__AF_BILLING_FEATURE__'
  },
  workflows: {
    primary: '__AF_PRIMARY_FLOW__',
    onboarding: '__AF_ONBOARDING_FLOW__',
    monetization: '__AF_MONETIZATION_FLOW__'
  }
};

function getAfFeature(name = 'core') {
  return AF_PRODUCT_ANALYTICS.features[name] || AF_PRODUCT_ANALYTICS.features.core;
}

function getAfWorkflow(name = 'primary') {
  return AF_PRODUCT_ANALYTICS.workflows[name] || AF_PRODUCT_ANALYTICS.workflows.primary;
}

function trackFactoryStage(event, properties = {}) {
  afTrack(event, {
    stage: 'product',
    path: window.location.pathname,
    feature: properties.feature || getAfFeature(),
    workflow: properties.workflow || getAfWorkflow(),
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
  const stateNoteEl = document.getElementById('billing-state-note');
  const nudgeEl = document.getElementById('upgrade-nudge');
  const nudgeTitleEl = document.getElementById('upgrade-nudge-title');
  const nudgeCopyEl = document.getElementById('upgrade-nudge-copy');
  const nudgeCtaEl = document.getElementById('upgrade-nudge-cta');
  if (!priceEl || !copyEl || !titleEl || !ctaEl) return;

  const auth = window._afAuth;
  const billing = auth && auth.billing ? auth.billing : null;
  const user = auth && auth.user ? auth.user : null;
  const state = auth && typeof auth.getBillingState === 'function'
    ? auth.getBillingState()
    : { key: user ? 'free' : 'guest', label: user ? 'Free Plan' : 'Guest' };
  const priceText = billing && billing.monthlyPrice
    ? `$${billing.monthlyPrice}/${(billing.currency || 'usd').toLowerCase() === 'usd' ? 'mo' : billing.currency}`
    : 'Custom pricing';

  priceEl.textContent = priceText;

  if (state.key === 'paid') {
    titleEl.textContent = 'You have active access';
    copyEl.textContent = 'Your subscription is active for this product. Keep using the product and manage billing only when needed.';
    ctaEl.textContent = 'Manage Billing';
    if (stateNoteEl) stateNoteEl.textContent = user && user.subscriptionStatus
      ? `Current lifecycle state: ${user.subscriptionStatus}`
      : 'Current lifecycle state: active';
  } else if (state.key === 'past_due') {
    titleEl.textContent = 'Payment issue detected';
    copyEl.textContent = 'Your access is at risk. Update billing now to restore uninterrupted product usage.';
    ctaEl.textContent = 'Fix Billing';
    if (stateNoteEl) stateNoteEl.textContent = 'Current lifecycle state: payment recovery needed';
  } else if (state.key === 'canceled') {
    titleEl.textContent = 'Reactivate full access';
    copyEl.textContent = 'Your subscription is inactive. Reactivate the plan to restore unlimited usage and support.';
    ctaEl.textContent = 'Reactivate';
    if (stateNoteEl) stateNoteEl.textContent = 'Current lifecycle state: canceled';
  } else if (user) {
    titleEl.textContent = 'Upgrade to unlimited usage';
    copyEl.textContent = 'You are signed in. Upgrade this account to the paid plan for uninterrupted access to this product.';
    ctaEl.textContent = 'Upgrade Now';
    if (stateNoteEl) stateNoteEl.textContent = user.hasPaymentMethod
      ? 'Current lifecycle state: card on file, no active subscription'
      : 'Current lifecycle state: free plan';
  } else {
    titleEl.textContent = 'Unlock the full product';
    copyEl.textContent = 'Create an account to start free, then upgrade to this paid plan when you are ready for unlimited usage.';
    ctaEl.textContent = 'Sign Up To Upgrade';
    if (stateNoteEl) stateNoteEl.textContent = 'Current lifecycle state: guest';
  }

  if (nudgeEl && nudgeTitleEl && nudgeCopyEl && nudgeCtaEl) {
    if (state.key === 'paid') {
      nudgeEl.style.display = 'none';
    } else {
      nudgeEl.style.display = 'flex';
      if (state.key === 'past_due') {
        nudgeTitleEl.textContent = 'Recover your access';
        nudgeCopyEl.textContent = 'A billing issue is blocking healthy subscription status. Fix billing to protect access and keep your workflow moving.';
        nudgeCtaEl.textContent = 'Fix Billing';
      } else if (state.key === 'canceled') {
        nudgeTitleEl.textContent = 'Reactivate your subscription';
        nudgeCopyEl.textContent = 'Your subscription is inactive. Reactivate to restore full access and continue without limits.';
        nudgeCtaEl.textContent = 'Reactivate';
      } else if (user) {
        nudgeTitleEl.textContent = 'Upgrade before you hit limits';
        nudgeCopyEl.textContent = 'You are already signed in. Upgrade now to move from free usage into a durable paid workflow for this product.';
        nudgeCtaEl.textContent = 'Upgrade';
      } else {
        nudgeTitleEl.textContent = 'Start free, then upgrade';
        nudgeCopyEl.textContent = 'Create an account, try the product, and move into the paid plan when you are ready for unlimited usage.';
        nudgeCtaEl.textContent = 'Create Account';
      }
    }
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
    if (typeof auth.handleUpgradeIntent === 'function') {
      auth.handleUpgradeIntent('billing_banner');
    } else if (!auth.user) {
      trackFactoryStage('auth_prompt_opened', { source: 'billing_banner' });
      auth.showModal();
    } else {
      trackFactoryStage('checkout_started', { source: 'billing_banner' });
      auth._startCheckout();
    }
  });
  const nudgeCtaEl = document.getElementById('upgrade-nudge-cta');
  if (nudgeCtaEl && !nudgeCtaEl.dataset.bound) {
    nudgeCtaEl.dataset.bound = '1';
    nudgeCtaEl.addEventListener('click', () => {
      const auth = window._afAuth;
      if (!auth) return;
      trackFactoryStage('upgrade_cta_clicked', { location: 'upgrade_nudge', hasUser: !!auth.user });
      if (typeof auth.handleUpgradeIntent === 'function') {
        auth.handleUpgradeIntent('upgrade_nudge');
      } else if (!auth.user) {
        auth.showModal();
      } else {
        auth._startCheckout();
      }
    });
  }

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
const emptyStateEl = document.getElementById('empty-state');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  showLoading();

  const input = document.getElementById('input-field').value.trim();
  const title = document.getElementById('workflow-title').value.trim();
  const priority = document.getElementById('workflow-priority').value;
  if (!input || !title) {
    showError('Please enter a title and workflow details.');
    return;
  }

  try {
    trackFactoryStage('activation_started', {
      inputLength: input.length,
      feature: getAfFeature('core'),
      workflow: getAfWorkflow('primary')
    });
    trackFactoryStage('core_action_submitted', {
      inputLength: input.length,
      feature: getAfFeature('core'),
      workflow: getAfWorkflow('primary')
    });
    const res = await window._afAuth.authFetch('/api/intake', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        description: input,
        priority,
        source: 'manual'
      })
    });

    const data = await res.json();
    if (!data.success) throw new Error(data.error || 'Request failed');

    displayResults(data.data);
    form.reset();
    document.getElementById('workflow-priority').value = 'normal';
  } catch (err) {
    trackFactoryStage('core_action_failed', {
      message: err.message || 'Request failed',
      feature: getAfFeature('core'),
      workflow: getAfWorkflow('primary'),
      status: 'error'
    });
    showError(err.message);
  }
});

function showLoading() {
  loading.style.display = 'block';
  results.style.display = 'none';
  errorEl.style.display = 'none';
  if (emptyStateEl) emptyStateEl.style.display = 'none';
}

function formatWorkflowItem(data) {
  const payload = typeof data.input_payload === 'string' ? data.input_payload : JSON.stringify(data.input_payload || {}, null, 2);
  const resultPayload = data.result_payload
    ? (typeof data.result_payload === 'string' ? data.result_payload : JSON.stringify(data.result_payload, null, 2))
    : 'No review result yet. This item is waiting in the queue.';
  return `
    <div class="workflow-result">
      <p><strong>Status:</strong> ${data.status || 'queued'}</p>
      <p><strong>Priority:</strong> ${data.priority || 'normal'}</p>
      <p><strong>Source:</strong> ${data.source || 'manual'}</p>
      <p><strong>Title:</strong> ${data.title || 'Untitled work item'}</p>
      <p><strong>Description:</strong> ${data.description || ''}</p>
      <details>
        <summary>Input Payload</summary>
        <pre>${payload}</pre>
      </details>
      <details open>
        <summary>Result / Queue State</summary>
        <pre>${resultPayload}</pre>
      </details>
    </div>
  `;
}

function displayResults(data) {
  loading.style.display = 'none';
  results.style.display = 'block';
  errorEl.style.display = 'none';
  if (emptyStateEl) emptyStateEl.style.display = 'none';
  resultsContent.innerHTML = formatWorkflowItem(typeof data === 'string' ? { result_payload: data } : data);
  trackFactoryStage('core_action_completed', {
    resultType: typeof data === 'string' ? 'text' : 'object',
    resultSize: typeof data === 'string' ? data.length : JSON.stringify(data).length,
    feature: getAfFeature('core'),
    workflow: getAfWorkflow('primary'),
    status: 'success'
  });

  const completedCount = Number(window.__afCompletedCount || 0) + 1;
  window.__afCompletedCount = completedCount;
  if (completedCount > 1) {
    trackFactoryStage('repeat_usage', {
      completedCount,
      feature: getAfFeature('core'),
      workflow: getAfWorkflow('primary')
    });
    trackFactoryStage('core_action_completed_repeat', {
      completedCount,
      feature: getAfFeature('core'),
      workflow: getAfWorkflow('primary')
    });
  }
}

function showError(message) {
  loading.style.display = 'none';
  results.style.display = 'none';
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
  trackFactoryStage('result_copied', {
    length: text.length,
    feature: getAfFeature('core'),
    workflow: getAfWorkflow('primary')
  });
}

window.__AF_ANALYTICS = {
  trackFactoryStage,
  afTrack,
  getFeature: getAfFeature,
  getWorkflow: getAfWorkflow,
  config: AF_PRODUCT_ANALYTICS
};
