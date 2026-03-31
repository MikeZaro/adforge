const assert = require('node:assert/strict');

const { checkForTimeouts } = require('../services/pipeline/timeouts');

function isoMinutesAgo(minutes) {
  return new Date(Date.now() - (minutes * 60 * 1000)).toISOString();
}

function runPipelineTimeoutsAcrossDatesTest() {
  const state = {
    '2099-01-13': {
      marketingPlan: {
        status: 'running',
        startTime: isoMinutesAgo(40),
        retries: 0
      },
      optimization: { status: 'scheduled' }
    },
    '2099-01-14': {
      spec: {
        status: 'running',
        startTime: isoMinutesAgo(40),
        retries: 2
      },
      optimization: { status: 'scheduled' }
    }
  };

  checkForTimeouts('2099-01-14', state);

  assert.equal(state['2099-01-13'].marketingPlan.status, 'pending');
  assert.equal(state['2099-01-13'].marketingPlan.retries, 1);
  assert.match(state['2099-01-13'].marketingPlan.recoveryNote || '', /timed out/i);
  assert.equal(state['2099-01-14'].spec.status, 'failed');
  assert.match(state['2099-01-14'].spec.error || '', /timed out/i);
}

module.exports = {
  runPipelineTimeoutsAcrossDatesTest
};
