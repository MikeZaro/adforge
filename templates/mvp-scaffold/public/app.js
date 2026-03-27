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

// Track pageview
afTrack('pageview', { path: window.location.pathname, referrer: document.referrer });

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
}
