const fs = require('fs');

function checkForTimeouts(today, state) {
  const dayState = state[today];
  if (!dayState) return;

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

  for (const [step, config] of Object.entries(dayState)) {
    if (!config || typeof config !== 'object' || !config.status) continue;
    if (config.status === 'running' && config.startTime) {
      const elapsed = Date.now() - new Date(config.startTime).getTime();
      if (elapsed > (timeouts[step] || 1800000)) {
        config.retries = (config.retries || 0) + 1;
        if (config.retries > maxRetries) {
          config.status = 'failed';
          console.error(`[pipeline] ${step} FAILED after ${maxRetries} retries on ${today}`);
        } else {
          config.status = 'pending';
          console.warn(`[pipeline] ${step} timed out on ${today}, retry ${config.retries}/${maxRetries}`);
        }
      }
    }
  }
}

module.exports = { checkForTimeouts };
