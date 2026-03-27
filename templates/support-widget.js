(function() {
  'use strict';

  var config = window.__MAMBA_SUPPORT || {};
  var slug = config.slug;
  var dashboardUrl = (config.dashboardUrl || '').replace(/\/$/, '');
  var productName = config.productName || 'this product';
  var accent = config.accent || '#00c2ff';
  var title = config.title || ('Questions about ' + productName + '?');
  var subtitle = config.subtitle || 'Ask anything and we will reply with product-aware help.';

  if (!slug || !dashboardUrl) return;

  var state = { open: false, requestId: null, polling: null };

  var css = document.createElement('style');
  css.textContent = [
    '#mamba-support-btn{position:fixed;right:24px;bottom:24px;z-index:99999;border:none;border-radius:999px;padding:12px 16px;',
    'background:' + accent + ';color:#04131a;font:600 14px/1.1 -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;cursor:pointer;',
    'box-shadow:0 16px 40px rgba(0,0,0,.28);display:flex;align-items:center;gap:8px}',
    '#mamba-support-panel{position:fixed;right:24px;bottom:84px;z-index:99999;width:min(380px,calc(100vw - 24px));max-height:min(560px,calc(100vh - 120px));',
    'display:none;flex-direction:column;background:#08111a;color:#e7f4fb;border:1px solid rgba(255,255,255,.08);border-radius:18px;',
    'box-shadow:0 24px 60px rgba(0,0,0,.42);overflow:hidden;font:14px/1.45 -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif}',
    '#mamba-support-panel.open{display:flex}',
    '.mamba-support-head{padding:16px 18px;background:linear-gradient(135deg, rgba(255,255,255,.06), rgba(255,255,255,.02));border-bottom:1px solid rgba(255,255,255,.08)}',
    '.mamba-support-title{font-size:15px;font-weight:700;color:#fff}',
    '.mamba-support-subtitle{margin-top:4px;font-size:12px;color:#9dc4d6}',
    '.mamba-support-body{padding:16px 18px;display:flex;flex-direction:column;gap:10px;overflow:auto}',
    '.mamba-support-body input,.mamba-support-body textarea{width:100%;box-sizing:border-box;border-radius:12px;border:1px solid rgba(255,255,255,.12);',
    'background:#0c1823;color:#eef7fb;padding:11px 12px;font:inherit}',
    '.mamba-support-body textarea{min-height:110px;resize:vertical}',
    '.mamba-support-body input:focus,.mamba-support-body textarea:focus{outline:none;border-color:' + accent + '}',
    '.mamba-support-actions{display:flex;gap:10px;align-items:center}',
    '.mamba-support-send{border:none;border-radius:12px;padding:11px 14px;background:' + accent + ';color:#04131a;font:700 13px/1 -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;cursor:pointer}',
    '.mamba-support-status{font-size:12px;color:#9dc4d6;min-height:18px}',
    '.mamba-support-answer{margin-top:4px;padding:12px;border-radius:14px;background:#0c1823;border:1px solid rgba(255,255,255,.08);white-space:pre-wrap}',
    '.mamba-support-note{font-size:11px;color:#7da4b5}',
    '@media (max-width:640px){#mamba-support-btn{right:16px;bottom:16px}#mamba-support-panel{right:16px;bottom:72px;width:calc(100vw - 32px)}}'
  ].join('\n');
  document.head.appendChild(css);

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (typeof text === 'string') node.textContent = text;
    return node;
  }

  var btn = el('button', null, '');
  btn.id = 'mamba-support-btn';
  btn.innerHTML = '<span>?</span><span>Ask</span>';
  btn.onclick = function() {
    state.open = !state.open;
    panel.classList.toggle('open', state.open);
  };
  document.body.appendChild(btn);

  var panel = el('div');
  panel.id = 'mamba-support-panel';
  panel.innerHTML = [
    '<div class="mamba-support-head">',
    '<div class="mamba-support-title"></div>',
    '<div class="mamba-support-subtitle"></div>',
    '</div>',
    '<div class="mamba-support-body">',
    '<input id="mamba-support-name" type="text" placeholder="Your name (optional)">',
    '<input id="mamba-support-email" type="email" placeholder="Your email (optional)">',
    '<textarea id="mamba-support-question" placeholder="Ask about pricing, features, setup, roadmap, launch timing, or anything else."></textarea>',
    '<div class="mamba-support-actions"><button id="mamba-support-send" class="mamba-support-send">Ask Support</button></div>',
    '<div id="mamba-support-status" class="mamba-support-status"></div>',
    '<div id="mamba-support-answer" class="mamba-support-answer" style="display:none"></div>',
    '<div class="mamba-support-note">Answers are generated with product-specific context.</div>',
    '</div>'
  ].join('');
  document.body.appendChild(panel);

  panel.querySelector('.mamba-support-title').textContent = title;
  panel.querySelector('.mamba-support-subtitle').textContent = subtitle;

  var questionEl = document.getElementById('mamba-support-question');
  var emailEl = document.getElementById('mamba-support-email');
  var nameEl = document.getElementById('mamba-support-name');
  var statusEl = document.getElementById('mamba-support-status');
  var answerEl = document.getElementById('mamba-support-answer');
  var sendEl = document.getElementById('mamba-support-send');

  function setStatus(text) {
    statusEl.textContent = text || '';
  }

  function showAnswer(text) {
    answerEl.style.display = text ? 'block' : 'none';
    answerEl.textContent = text || '';
  }

  function stopPolling() {
    if (state.polling) {
      clearInterval(state.polling);
      state.polling = null;
    }
  }

  function pollAnswer(id) {
    stopPolling();
    state.polling = setInterval(function() {
      fetch(dashboardUrl + '/api/support/' + id)
        .then(function(r) { return r.json(); })
        .then(function(data) {
          if (data.answer) {
            stopPolling();
            setStatus('Answer ready.');
            showAnswer(data.answer);
            sendEl.disabled = false;
            sendEl.textContent = 'Ask Support';
          } else if (data.status === 'failed') {
            stopPolling();
            setStatus('Support could not answer right now. Please try again.');
            sendEl.disabled = false;
            sendEl.textContent = 'Ask Support';
          } else {
            setStatus('Thinking...');
          }
        })
        .catch(function() {});
    }, 2500);
  }

  sendEl.onclick = function() {
    var question = questionEl.value.trim();
    if (!question) {
      setStatus('Enter a question first.');
      return;
    }

    sendEl.disabled = true;
    sendEl.textContent = 'Sending...';
    showAnswer('');
    setStatus('Sending your question...');

    fetch(dashboardUrl + '/api/support/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: slug,
        productName: productName,
        customerName: nameEl.value.trim() || null,
        customerEmail: emailEl.value.trim() || null,
        question: question,
        page: window.location.pathname
      })
    })
      .then(function(r) { return r.json(); })
      .then(function(data) {
        if (!data || !data.id) throw new Error(data && data.error ? data.error : 'Support request failed');
        state.requestId = data.id;
        sendEl.textContent = 'Waiting...';
        setStatus('Support is preparing an answer...');
        pollAnswer(data.id);
      })
      .catch(function(err) {
        sendEl.disabled = false;
        sendEl.textContent = 'Ask Support';
        setStatus(err.message || 'Support request failed.');
      });
  };
})();
