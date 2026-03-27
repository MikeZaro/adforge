(function() {
  'use strict';

  var config = window.__MAMBA_FEEDBACK || {};
  var slug = config.slug;
  var dashboardUrl = (config.dashboardUrl || '').replace(/\/$/, '');
  if (!slug || !dashboardUrl) return;

  // --- State ---
  var isOpen = false;
  var errorQueue = [];

  // --- Styles ---
  var css = document.createElement('style');
  css.textContent = [
    '#mamba-fb-btn{position:fixed;bottom:20px;right:20px;z-index:99999;width:48px;height:48px;border-radius:50%;',
    'background:#6366f1;color:#fff;border:none;cursor:pointer;font-size:20px;box-shadow:0 4px 12px rgba(0,0,0,.3);',
    'display:flex;align-items:center;justify-content:center;transition:transform .2s}',
    '#mamba-fb-btn:hover{transform:scale(1.1)}',
    '#mamba-fb-panel{position:fixed;bottom:80px;right:20px;z-index:99999;width:340px;max-height:440px;',
    'background:#1a1a2e;border:1px solid #333;border-radius:12px;box-shadow:0 8px 32px rgba(0,0,0,.5);',
    'font-family:-apple-system,BlinkMacSystemFont,sans-serif;color:#e0e0e0;display:none;flex-direction:column}',
    '#mamba-fb-panel.open{display:flex}',
    '#mamba-fb-panel h3{margin:0;padding:14px 16px;font-size:14px;border-bottom:1px solid #333;color:#fff}',
    '#mamba-fb-form{padding:12px 16px;display:flex;flex-direction:column;gap:10px;overflow-y:auto}',
    '#mamba-fb-form select,#mamba-fb-form textarea,#mamba-fb-form input{background:#0d0d1a;border:1px solid #444;',
    'color:#e0e0e0;border-radius:6px;padding:8px 10px;font-size:13px;font-family:inherit}',
    '#mamba-fb-form textarea{resize:vertical;min-height:80px}',
    '#mamba-fb-form select:focus,#mamba-fb-form textarea:focus,#mamba-fb-form input:focus{outline:none;border-color:#6366f1}',
    '.mamba-fb-stars{display:flex;gap:4px}.mamba-fb-star{cursor:pointer;font-size:20px;color:#444;transition:color .15s}',
    '.mamba-fb-star.active{color:#f59e0b}',
    '#mamba-fb-submit{background:#6366f1;color:#fff;border:none;border-radius:6px;padding:10px;cursor:pointer;',
    'font-size:13px;font-weight:600;transition:background .2s}',
    '#mamba-fb-submit:hover{background:#4f46e5}#mamba-fb-submit:disabled{opacity:.5;cursor:not-allowed}',
    '#mamba-fb-toast{position:fixed;bottom:80px;right:20px;z-index:100000;background:#1a1a2e;border:1px solid #6366f1;',
    'border-radius:8px;padding:12px 16px;color:#e0e0e0;font-size:13px;font-family:-apple-system,sans-serif;',
    'box-shadow:0 4px 16px rgba(0,0,0,.4);display:none;max-width:300px}',
    '#mamba-fb-toast a{color:#6366f1;cursor:pointer;text-decoration:underline;margin-left:6px}'
  ].join('\n');
  document.head.appendChild(css);

  // --- Floating button ---
  var btn = document.createElement('button');
  btn.id = 'mamba-fb-btn';
  btn.innerHTML = '&#9993;';
  btn.title = 'Send feedback';
  btn.onclick = function() { togglePanel(); };
  document.body.appendChild(btn);

  // --- Panel ---
  var panel = document.createElement('div');
  panel.id = 'mamba-fb-panel';
  panel.innerHTML = [
    '<h3>Send Feedback</h3>',
    '<form id="mamba-fb-form">',
    '  <select id="mamba-fb-cat">',
    '    <option value="bug">Bug Report</option>',
    '    <option value="feature_request">Feature Request</option>',
    '    <option value="ux_issue">UX Issue</option>',
    '    <option value="general" selected>General Feedback</option>',
    '    <option value="praise">Praise</option>',
    '  </select>',
    '  <textarea id="mamba-fb-msg" placeholder="Tell us what you think..." maxlength="5000"></textarea>',
    '  <input id="mamba-fb-email" type="email" placeholder="Email (optional)">',
    '  <div class="mamba-fb-stars" id="mamba-fb-stars"></div>',
    '  <button type="submit" id="mamba-fb-submit">Send Feedback</button>',
    '</form>'
  ].join('');
  document.body.appendChild(panel);

  // Stars
  var starsEl = document.getElementById('mamba-fb-stars');
  var rating = 0;
  for (var i = 1; i <= 5; i++) {
    var star = document.createElement('span');
    star.className = 'mamba-fb-star';
    star.textContent = '\u2605';
    star.dataset.val = i;
    star.onclick = function() {
      rating = parseInt(this.dataset.val);
      updateStars();
    };
    starsEl.appendChild(star);
  }

  function updateStars() {
    var stars = starsEl.querySelectorAll('.mamba-fb-star');
    for (var j = 0; j < stars.length; j++) {
      stars[j].classList.toggle('active', j < rating);
    }
  }

  function togglePanel() {
    isOpen = !isOpen;
    panel.classList.toggle('open', isOpen);
  }

  // --- Submit ---
  document.getElementById('mamba-fb-form').onsubmit = function(e) {
    e.preventDefault();
    var submitBtn = document.getElementById('mamba-fb-submit');
    var msg = document.getElementById('mamba-fb-msg').value.trim();
    if (!msg) return;

    submitBtn.disabled = true;
    submitBtn.textContent = 'Sending...';

    var payload = {
      type: 'form',
      category: document.getElementById('mamba-fb-cat').value,
      message: msg,
      rating: rating || null,
      email: document.getElementById('mamba-fb-email').value || null,
      page: window.location.pathname
    };

    fetch(dashboardUrl + '/api/feedback/' + slug, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function(r) { return r.json(); }).then(function() {
      document.getElementById('mamba-fb-msg').value = '';
      rating = 0;
      updateStars();
      submitBtn.textContent = 'Sent! Thanks';
      setTimeout(function() {
        submitBtn.textContent = 'Send Feedback';
        submitBtn.disabled = false;
        togglePanel();
      }, 1500);
    }).catch(function() {
      submitBtn.textContent = 'Failed — retry?';
      submitBtn.disabled = false;
    });
  };

  // --- Auto bug capture (window.onerror) ---
  var toast = document.createElement('div');
  toast.id = 'mamba-fb-toast';
  document.body.appendChild(toast);

  window.addEventListener('error', function(evt) {
    var errMsg = evt.message || 'Unknown error';
    var stack = (evt.error && evt.error.stack) ? evt.error.stack.slice(0, 2000) : '';

    // Send auto bug report
    fetch(dashboardUrl + '/api/feedback/' + slug + '/bug', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        error: errMsg,
        stack: stack,
        page: window.location.pathname,
        userAgent: navigator.userAgent
      })
    }).catch(function() {});

    // Show toast (max 1 per 30s)
    if (errorQueue.length === 0 || Date.now() - errorQueue[errorQueue.length - 1] > 30000) {
      errorQueue.push(Date.now());
      toast.innerHTML = 'Something went wrong. <a onclick="document.getElementById(\'mamba-fb-panel\').classList.add(\'open\')">Help us fix it?</a>';
      toast.style.display = 'block';
      setTimeout(function() { toast.style.display = 'none'; }, 8000);
    }
  });
})();
