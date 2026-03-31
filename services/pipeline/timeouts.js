const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');

function checkForTimeouts(today, state) {
  const timeouts = {
    research: 1200000,     // 20 min
    spec: 1200000,         // 20 min
    techResearch: 900000,  // 15 min
    build: 2400000,        // 40 min
    debug: 1800000,        // 30 min
    marketingPlan: 900000,  // 15 min
    landingPage: 900000,   // 15 min
    content: 900000,       // 15 min
    deploy: 1200000,       // 20 min
    iterate: 1800000       // 30 min
  };
  const maxRetries = 2;

  const artifactChecks = {
    marketingPlan(date, dayState) {
      const slug = dayState.slug;
      if (!slug) return false;
      const file = path.join(BASE_DIR, 'products', `${date}-${slug}`, 'MARKETING-PLAN.md');
      return fs.existsSync(file);
    },
    landingPage(date, dayState) {
      const slug = dayState.slug;
      if (!slug) return false;
      return fs.existsSync(path.join(BASE_DIR, 'products', `${date}-${slug}`, 'landing', 'index.html'));
    },
    content(date, dayState) {
      const slug = dayState.slug;
      if (!slug) return false;
      return fs.existsSync(path.join(BASE_DIR, 'products', `${date}-${slug}`, 'content', 'CONTENT-PLAN.md'));
    },
    spec(date) {
      return fs.existsSync(path.join(BASE_DIR, 'mvp', `${date}-spec.md`));
    },
    build(date, dayState) {
      const slug = dayState.spec && dayState.spec.slug || dayState.slug;
      if (!slug) return false;
      return fs.existsSync(path.join(BASE_DIR, 'builds', `${date}-${slug}`));
    },
    deploy(date, dayState) {
      const slug = dayState.slug;
      if (!slug) return false;
      return fs.existsSync(path.join(BASE_DIR, 'builds', `${date}-${slug}`, 'DEPLOY-REPORT.md'));
    }
  };

  for (const [date, dayState] of Object.entries(state || {})) {
    if (!dayState || typeof dayState !== 'object') continue;

    for (const [step, config] of Object.entries(dayState)) {
      if (!config || typeof config !== 'object' || !config.status) continue;
      if (config.status !== 'running' || !config.startTime) continue;

      const elapsed = Date.now() - new Date(config.startTime).getTime();
      const timedOut = elapsed > (timeouts[step] || 1800000);
      if (!timedOut) continue;

      const artifactExists = artifactChecks[step] ? artifactChecks[step](date, dayState) : false;
      if (artifactExists) {
        config.status = 'pending';
        config.recoveryNote = `Artifact found after timeout; pipeline will reconcile ${step} on next pass.`;
        continue;
      }

      config.retries = (config.retries || 0) + 1;
      if (config.retries > maxRetries) {
        config.status = 'failed';
        config.error = config.error || `${step} timed out without producing its expected artifact`;
        console.error(`[pipeline] ${step} FAILED after ${maxRetries} retries on ${date}`);
      } else {
        config.status = 'pending';
        config.recoveryNote = `${step} timed out without producing its expected artifact`;
        console.warn(`[pipeline] ${step} timed out on ${date}, retry ${config.retries}/${maxRetries}`);
      }
      if (date === today && step === 'iterate' && dayState.optimization) {
        dayState.optimization.status = 'pending';
      }
    }
  }
}

module.exports = { checkForTimeouts };
