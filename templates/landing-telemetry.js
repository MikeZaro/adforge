(function() {
  'use strict';

  var config = window.__MAMBA_LANDING || {};
  var slug = config.slug;
  var dashboardUrl = (config.dashboardUrl || '').replace(/\/$/, '');
  if (!slug || !dashboardUrl) return;

  // --- Session ID (persistent per tab) ---
  var sessionId = sessionStorage.getItem('mamba_session');
  if (!sessionId) {
    sessionId = 'lp_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    sessionStorage.setItem('mamba_session', sessionId);
  }

  var buffer = [];
  var pageStart = Date.now();
  var sectionTimers = {};
  var maxScrollDepth = 0;
  var formFocused = false;

  // --- 1. Pageview ping ---
  var utmParams = {};
  try {
    var sp = new URLSearchParams(location.search);
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'].forEach(function(k) {
      if (sp.get(k)) utmParams[k] = sp.get(k);
    });
  } catch (e) {}

  fetch(dashboardUrl + '/api/waitlist/' + slug + '/pageview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId: sessionId,
      referrer: document.referrer || null,
      utmSource: utmParams.utm_source || null,
      utmMedium: utmParams.utm_medium || null,
      screenWidth: window.innerWidth
    })
  }).catch(function() {});

  buffer.push({ event: 'pageview', page: location.pathname, ts: Date.now() });

  // --- 2. Scroll depth tracking via IntersectionObserver ---
  var sections = ['.hero', '.problem', '.features', '.social-proof', '.waitlist', 'footer'];
  var sectionsSeen = {};

  if (window.IntersectionObserver) {
    var observer = new IntersectionObserver(function(entries) {
      entries.forEach(function(entry) {
        var name = entry.target.className || entry.target.tagName.toLowerCase();
        if (entry.isIntersecting) {
          if (!sectionsSeen[name]) {
            sectionsSeen[name] = true;
            buffer.push({ event: 'section_view', section: name, page: location.pathname, ts: Date.now() });
          }
          sectionTimers[name] = Date.now();

          // Calculate scroll depth percentage
          var rect = entry.target.getBoundingClientRect();
          var pageHeight = document.documentElement.scrollHeight - window.innerHeight;
          var depth = pageHeight > 0 ? Math.round((window.scrollY / pageHeight) * 100) : 100;
          if (depth > maxScrollDepth) {
            maxScrollDepth = depth;
            // Fire at thresholds
            [25, 50, 75, 100].forEach(function(threshold) {
              if (depth >= threshold && !sectionsSeen['depth_' + threshold]) {
                sectionsSeen['depth_' + threshold] = true;
                buffer.push({ event: 'scroll_depth', depth: threshold, page: location.pathname, ts: Date.now() });
              }
            });
          }
        } else if (sectionTimers[name]) {
          // Section left viewport — record dwell time
          var dwell = Date.now() - sectionTimers[name];
          if (dwell > 500) { // Only track meaningful dwell (>0.5s)
            buffer.push({ event: 'section_dwell', section: name, dwell: dwell, page: location.pathname, ts: Date.now() });
          }
          delete sectionTimers[name];
        }
      });
    }, { threshold: [0.3] });

    sections.forEach(function(sel) {
      var el = document.querySelector(sel);
      if (el) observer.observe(el);
    });
  }

  // --- 3. CTA click tracking ---
  document.addEventListener('click', function(e) {
    var el = e.target.closest('[data-ab], .cta-btn, .cta-button, button[type="submit"], nav a, a[href="#waitlist"]');
    if (!el) return;

    var label = el.textContent ? el.textContent.trim().slice(0, 80) : '';
    var id = el.getAttribute('data-ab') || el.id || el.className.split(' ')[0] || el.tagName;

    buffer.push({
      event: 'cta_click',
      element: id,
      label: label,
      page: location.pathname,
      ts: Date.now()
    });
    // Fire retargeting pixel CTA event if available
    if (typeof window.__mambaTrackCTA === 'function') window.__mambaTrackCTA(label || id);
  }, true);

  // --- 4. Form interaction tracking ---
  var emailInputs = document.querySelectorAll('input[name="email"], input[type="email"]');
  emailInputs.forEach(function(input) {
    input.addEventListener('focus', function() {
      if (!formFocused) {
        formFocused = true;
        buffer.push({
          event: 'form_focus',
          timeToFocus: Date.now() - pageStart,
          page: location.pathname,
          ts: Date.now()
        });
      }
    });
  });

  // Track form submission
  var forms = document.querySelectorAll('form[action*="waitlist"]');
  forms.forEach(function(form) {
    form.addEventListener('submit', function() {
      buffer.push({
        event: 'form_submit',
        timeToSubmit: Date.now() - pageStart,
        maxScrollDepth: maxScrollDepth,
        sectionsViewed: Object.keys(sectionsSeen).filter(function(k) { return !k.startsWith('depth_'); }).length,
        page: location.pathname,
        ts: Date.now()
      });
      // Fire retargeting pixel conversion events if available
      if (typeof window.__mambaTrackConversion === 'function') window.__mambaTrackConversion('waitlist_signup');
      // Flush immediately on submit
      flush();
    });
  });

  // --- 5. Flush buffer ---
  function flush() {
    if (buffer.length === 0) return;

    var events = buffer.splice(0, 100);
    var payload = JSON.stringify({ sessionId: sessionId, events: events });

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
  setInterval(flush, 30000);

  // Flush on page unload + send final metrics
  window.addEventListener('beforeunload', function() {
    // Record remaining section dwell times
    for (var name in sectionTimers) {
      var dwell = Date.now() - sectionTimers[name];
      if (dwell > 500) {
        buffer.push({ event: 'section_dwell', section: name, dwell: dwell, page: location.pathname, ts: Date.now() });
      }
    }

    buffer.push({
      event: 'session_end',
      duration: Date.now() - pageStart,
      maxScrollDepth: maxScrollDepth,
      sectionsViewed: Object.keys(sectionsSeen).filter(function(k) { return !k.startsWith('depth_'); }).length,
      formFocused: formFocused,
      page: location.pathname,
      ts: Date.now()
    });
    flush();
  });
})();
