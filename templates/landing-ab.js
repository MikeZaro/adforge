(function() {
  'use strict';

  var config = window.__MAMBA_LANDING || {};
  var slug = config.slug;
  var dashboardUrl = (config.dashboardUrl || '').replace(/\/$/, '');
  if (!slug || !dashboardUrl) return;

  // Check for cached assignment
  var cacheKey = 'ab_' + slug;
  var cached = sessionStorage.getItem(cacheKey);
  var assignment = cached ? JSON.parse(cached) : null;

  function applyVariants(variants) {
    if (!variants || typeof variants !== 'object') return;
    for (var key in variants) {
      var els = document.querySelectorAll('[data-ab="' + key + '"]');
      for (var i = 0; i < els.length; i++) {
        els[i].textContent = variants[key];
      }
    }
  }

  function fetchAndApply() {
    fetch(dashboardUrl + '/api/abtest/' + slug + '/assign')
      .then(function(r) { return r.json(); })
      .then(function(data) {
        if (data.variants) {
          assignment = data;
          sessionStorage.setItem(cacheKey, JSON.stringify(data));
          applyVariants(data.variants);
        }
      })
      .catch(function() {});
  }

  if (assignment) {
    applyVariants(assignment.variants);
  } else {
    fetchAndApply();
  }

  // Track conversion on form submit
  var forms = document.querySelectorAll('form[action*="waitlist"]');
  for (var i = 0; i < forms.length; i++) {
    forms[i].addEventListener('submit', function() {
      if (!assignment) return;
      navigator.sendBeacon(
        dashboardUrl + '/api/abtest/' + slug + '/convert',
        new Blob([JSON.stringify({ assignment: assignment })], { type: 'application/json' })
      );
    });
  }
})();
