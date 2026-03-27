(function() {
  'use strict';

  var config = window.__MAMBA_FEEDBACK || {};
  var slug = config.slug;
  var dashboardUrl = (config.dashboardUrl || '').replace(/\/$/, '');
  if (!slug || !dashboardUrl) return;

  var sessionId = 'sess_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  var buffer = [];
  var flushInterval = 30000; // 30 seconds
  var pageStart = Date.now();

  // --- Track pageview ---
  buffer.push({ event: 'pageview', page: location.pathname, ts: Date.now() });

  // --- Track clicks on interactive elements ---
  document.addEventListener('click', function(e) {
    var el = e.target.closest('button, a, [role="button"], input[type="submit"]');
    if (!el) return;

    buffer.push({
      event: 'click',
      target: (el.id ? '#' + el.id : '') + (el.className ? '.' + el.className.split(' ')[0] : '') || el.tagName.toLowerCase(),
      page: location.pathname,
      ts: Date.now()
    });
  }, true);

  // --- Track JS errors ---
  window.addEventListener('error', function(evt) {
    buffer.push({
      event: 'error',
      message: (evt.message || 'Unknown error').slice(0, 500),
      stack: (evt.error && evt.error.stack) ? evt.error.stack.slice(0, 1000) : null,
      page: location.pathname,
      ts: Date.now()
    });
  });

  window.addEventListener('unhandledrejection', function(evt) {
    var msg = evt.reason ? (evt.reason.message || String(evt.reason)).slice(0, 500) : 'Unhandled rejection';
    buffer.push({
      event: 'error',
      message: msg,
      page: location.pathname,
      ts: Date.now()
    });
  });

  // --- Public API: track feature usage ---
  window.__mamba = window.__mamba || {};
  window.__mamba.trackFeature = function(name, duration) {
    buffer.push({
      event: 'feature_use',
      feature: name,
      duration: duration || null,
      page: location.pathname,
      ts: Date.now()
    });
  };

  // --- Flush buffer ---
  function flush() {
    if (buffer.length === 0) return;

    var events = buffer.splice(0, 100);
    var payload = JSON.stringify({ sessionId: sessionId, events: events });

    // Use sendBeacon if available (reliable on page unload), else fetch
    if (navigator.sendBeacon) {
      navigator.sendBeacon(
        dashboardUrl + '/api/feedback/' + slug + '/telemetry',
        new Blob([payload], { type: 'application/json' })
      );
    } else {
      fetch(dashboardUrl + '/api/feedback/' + slug + '/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true
      }).catch(function() {});
    }
  }

  // Periodic flush
  setInterval(flush, flushInterval);

  // Flush on page unload + send session duration
  window.addEventListener('beforeunload', function() {
    buffer.push({
      event: 'session_end',
      duration: Date.now() - pageStart,
      page: location.pathname,
      ts: Date.now()
    });
    flush();
  });
})();
