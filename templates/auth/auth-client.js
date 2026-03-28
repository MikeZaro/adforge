// AdForge Auth Client — Drop into any product's public/ folder
// Handles signup, login, token management, and payment prompts

const AUTH_BASE = window.ADFORGE_PROXY_URL || '';

class AdForgeAuth {
  constructor() {
    this.token = localStorage.getItem('adforge_token');
    this.user = null;
    this.onAuthChange = null;
    this.billing = null;
    this.anonymousLeadId = this._getAnonymousLeadId();

    // Inject auth modal into page
    this._injectModal();
    this._injectUsageBadge();
    this._bindLeadCapture();
    this.loadBillingConfig();

    // If we have a token, validate it
    if (this.token) this.checkAuth();
  }

  _track(event, properties = {}) {
    fetch('/api/analytics/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event,
        properties: {
          stage: 'auth',
          path: window.location.pathname,
          anonymousLeadId: this.anonymousLeadId,
          ...properties
        }
      })
    }).catch(() => {});
  }

  _getAnonymousLeadId() {
    const existing = localStorage.getItem('adforge_anonymous_lead_id');
    if (existing) return existing;
    const next = `lead_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    localStorage.setItem('adforge_anonymous_lead_id', next);
    return next;
  }

  _captureLead(data = {}) {
    fetch('/api/leads/capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        anonymousLeadId: this.anonymousLeadId,
        source: 'auth_modal',
        ...data
      })
    }).catch(() => {});
  }

  _bindLeadCapture() {
    const bindEmailField = (id, stage) => {
      const el = document.getElementById(id);
      if (!el || el.dataset.leadBound === '1') return;
      el.dataset.leadBound = '1';
      const pushLead = () => {
        const email = String(el.value || '').trim().toLowerCase();
        if (!email || !email.includes('@')) return;
        this._captureLead({ email, stage });
      };
      el.addEventListener('blur', pushLead);
      el.addEventListener('change', pushLead);
    };

    bindEmailField('af-signup-email', 'email_entered_signup');
    bindEmailField('af-login-email', 'email_entered_login');
  }

  async loadBillingConfig() {
    try {
      const res = await fetch('/billing/config');
      const data = await res.json();
      if (res.ok && data && data.billing) this.billing = data.billing;
    } catch (e) {}
  }

  async checkAuth() {
    try {
      const res = await fetch(`${AUTH_BASE}/v1/auth/me`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (res.ok) {
        const data = await res.json();
        this.user = data.user;
        this._track('auth_session_restored', { hasPaymentMethod: !!(data.user && data.user.hasPaymentMethod) });
        this._updateUI();
        if (this.onAuthChange) this.onAuthChange(this.user);
        return true;
      } else {
        this.logout();
        return false;
      }
    } catch (e) {
      return false;
    }
  }

  async register(email, password) {
    const res = await fetch(`${AUTH_BASE}/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || 'Registration failed');

    this.token = data.token;
    this.user = { id: data.userId, email: data.email, freeCallsRemaining: data.freeCallsRemaining };
    localStorage.setItem('adforge_token', this.token);
    this._captureLead({ email: data.email, stage: 'signed_up', converted: true, convertedAt: new Date().toISOString() });
    this._track('auth_signed_up', { hasPaymentMethod: false });
    this._updateUI();
    if (this.onAuthChange) this.onAuthChange(this.user);
    return data;
  }

  async login(email, password) {
    const res = await fetch(`${AUTH_BASE}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || 'Login failed');

    this.token = data.token;
    this.user = { id: data.userId, email: data.email, freeCallsRemaining: data.freeCallsRemaining, hasPaymentMethod: data.hasPaymentMethod };
    localStorage.setItem('adforge_token', this.token);
    this._captureLead({ email: data.email, stage: 'logged_in' });
    this._track('auth_logged_in', { hasPaymentMethod: !!data.hasPaymentMethod });
    this._updateUI();
    if (this.onAuthChange) this.onAuthChange(this.user);
    return data;
  }

  logout() {
    this.token = null;
    this.user = null;
    localStorage.removeItem('adforge_token');
    this._updateUI();
    if (this.onAuthChange) this.onAuthChange(null);
  }

  // Wrap fetch to inject auth header and handle 402
  async authFetch(url, options = {}) {
    if (!this.token) {
      this._track('auth_required_prompted');
      this.showModal();
      throw new Error('Please sign up or log in to use this feature.');
    }

    options.headers = {
      ...options.headers,
      'Authorization': `Bearer ${this.token}`
    };

    const res = await fetch(url, options);

    if (res.status === 402) {
      const data = await res.json();
      this._track('billing_required_prompted', { hasPaymentMethod: !!(this.user && this.user.hasPaymentMethod) });
      this._showPaymentPrompt(data.error?.addPaymentUrl);
      throw new Error('Free calls exhausted. Please add a payment method.');
    }

    if (res.status === 401) {
      this.logout();
      this.showModal();
      throw new Error('Session expired. Please log in again.');
    }

    return res;
  }

  showModal(tab) {
    const modal = document.getElementById('adforge-auth-modal');
    if (modal) {
      modal.style.display = 'flex';
      this._captureLead({ stage: 'prompted', promptedAt: new Date().toISOString() });
      this._track('auth_modal_opened', { tab: tab === 'login' ? 'login' : 'signup' });
      if (tab === 'login') this._switchTab('login');
      else this._switchTab('signup');
    }
  }

  hideModal() {
    const modal = document.getElementById('adforge-auth-modal');
    if (modal) modal.style.display = 'none';
  }

  _switchTab(tab) {
    document.querySelectorAll('.af-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.af-form').forEach(f => f.style.display = 'none');
    document.querySelector(`.af-tab[data-tab="${tab}"]`)?.classList.add('active');
    document.getElementById(`af-${tab}-form`)?.style.setAttribute('style', 'display:block');
  }

  _injectModal() {
    if (document.getElementById('adforge-auth-modal')) return;

    const modal = document.createElement('div');
    modal.id = 'adforge-auth-modal';
    modal.className = 'af-modal-overlay';
    modal.style.display = 'none';
    modal.innerHTML = `
      <div class="af-modal">
        <div class="af-modal-header">
          <div class="af-tabs">
            <button class="af-tab active" data-tab="signup" onclick="window._afAuth._switchTab('signup')">Sign Up</button>
            <button class="af-tab" data-tab="login" onclick="window._afAuth._switchTab('login')">Log In</button>
          </div>
          <button class="af-close" onclick="window._afAuth.hideModal()">&times;</button>
        </div>
        <div id="af-signup-form" class="af-form">
          <p class="af-subtitle">Create your free account — first 5 AI calls on us</p>
          <input type="email" id="af-signup-email" placeholder="Email" class="af-input" />
          <input type="password" id="af-signup-pass" placeholder="Password (6+ chars)" class="af-input" />
          <button class="af-btn" onclick="window._afAuth._handleSignup()">Create Account</button>
          <div id="af-signup-error" class="af-error"></div>
        </div>
        <div id="af-login-form" class="af-form" style="display:none">
          <p class="af-subtitle">Welcome back</p>
          <input type="email" id="af-login-email" placeholder="Email" class="af-input" />
          <input type="password" id="af-login-pass" placeholder="Password" class="af-input" />
          <button class="af-btn" onclick="window._afAuth._handleLogin()">Log In</button>
          <div id="af-login-error" class="af-error"></div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    this._bindLeadCapture();
  }

  async _handleSignup() {
    const email = document.getElementById('af-signup-email').value;
    const pass = document.getElementById('af-signup-pass').value;
    const errEl = document.getElementById('af-signup-error');
    try {
      errEl.textContent = '';
      await this.register(email, pass);
      this.hideModal();
    } catch (e) {
      errEl.textContent = e.message;
    }
  }

  async _handleLogin() {
    const email = document.getElementById('af-login-email').value;
    const pass = document.getElementById('af-login-pass').value;
    const errEl = document.getElementById('af-login-error');
    try {
      errEl.textContent = '';
      await this.login(email, pass);
      this.hideModal();
    } catch (e) {
      errEl.textContent = e.message;
    }
  }

  _showPaymentPrompt(checkoutUrl) {
    const existing = document.getElementById('af-payment-prompt');
    if (existing) existing.remove();
    const pricingText = this.billing && this.billing.monthlyPrice
      ? `Start a subscription for $${this.billing.monthlyPrice}/${(this.billing.currency || 'usd').toLowerCase() === 'usd' ? 'mo' : this.billing.currency}.`
      : 'Add a card to keep using AI features.';
    const subText = this.billing && this.billing.stripePriceId
      ? 'This checkout is linked to this product plan.'
      : 'You will first add a payment method so billing can be enabled.';

    const prompt = document.createElement('div');
    prompt.id = 'af-payment-prompt';
    prompt.className = 'af-modal-overlay';
    prompt.style.display = 'flex';
    prompt.innerHTML = `
      <div class="af-modal">
        <div class="af-modal-header">
          <span style="font-weight:600">Add Payment Method</span>
          <button class="af-close" onclick="this.closest('.af-modal-overlay').remove()">&times;</button>
        </div>
        <div style="padding:20px">
          <p style="margin-bottom:12px">You've used your free calls. Add a card to keep using AI features.</p>
          <p style="margin-bottom:16px;color:#888;font-size:0.85em">You'll only be charged for what you use — about $0.005 per AI generation.</p>
          <a href="${checkoutUrl || '#'}" class="af-btn" style="display:block;text-align:center;text-decoration:none">Add Payment Method</a>
        </div>
      </div>
    `;
    document.body.appendChild(prompt);
    this._track('billing_prompt_opened', { hasProductPrice: !!(this.billing && this.billing.stripePriceId) });
  }

  _injectUsageBadge() {
    if (document.getElementById('af-usage-badge')) return;
    const badge = document.createElement('span');
    badge.id = 'af-usage-badge';
    badge.className = 'af-usage-badge';
    badge.style.display = 'none';
    // Insert after first auth button if found
    const authBtn = document.querySelector('[data-auth-action]');
    if (authBtn && authBtn.parentNode) {
      authBtn.parentNode.insertBefore(badge, authBtn.nextSibling);
    }
  }

  _updateUsageBadge() {
    const badge = document.getElementById('af-usage-badge');
    if (!badge) return;

    if (!this.user) {
      badge.style.display = 'none';
      return;
    }

    badge.style.display = 'inline-block';

    if (this.user.hasPaymentMethod) {
      badge.textContent = 'Pro';
      badge.className = 'af-usage-badge af-badge-pro';
    } else if (this.user.freeCallsRemaining != null) {
      const remaining = this.user.freeCallsRemaining;
      badge.textContent = `${remaining} free`;
      badge.className = 'af-usage-badge' + (remaining <= 1 ? ' af-badge-low' : '');

      // Show gentle upgrade nudge when running low
      if (remaining <= 1) {
        this._showUpgradeNudge();
      }
    }
  }

  _showUpgradeNudge() {
    if (document.getElementById('af-upgrade-nudge')) return;
    const nudge = document.createElement('div');
    nudge.id = 'af-upgrade-nudge';
    nudge.className = 'af-upgrade-nudge';
    nudge.innerHTML = `
      <span>Running low on free calls — <a href="#" onclick="window._afAuth._startCheckout(); return false;">add a payment method</a> to keep using AI features.</span>
      <button onclick="this.parentElement.remove()" style="background:none;border:none;color:#888;cursor:pointer;font-size:1.2em">&times;</button>
    `;
    document.body.prepend(nudge);
  }

  _startCheckout() {
    if (this.user?.id) {
      const params = new URLSearchParams({ userId: this.user.id });
      if (this.billing && this.billing.slug) params.set('productSlug', this.billing.slug);
      this._track('checkout_started', {
        source: 'auth_client',
        hasProductPrice: !!(this.billing && this.billing.stripePriceId),
        productSlug: this.billing && this.billing.slug ? this.billing.slug : null
      });
      window.location.href = `/billing/checkout?${params.toString()}`;
    }
  }

  _updateUI() {
    // Update any auth-aware elements on the page
    const authBtns = document.querySelectorAll('[data-auth-action]');
    authBtns.forEach(btn => {
      if (this.user) {
        btn.textContent = this.user.email;
        btn.onclick = () => this.logout();
      } else {
        btn.textContent = 'Sign Up / Log In';
        btn.onclick = () => this.showModal();
      }
    });

    // Update usage badge
    this._updateUsageBadge();
  }
}

// Auto-initialize
window._afAuth = new AdForgeAuth();
