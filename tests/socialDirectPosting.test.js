const assert = require('node:assert/strict');

const { buildDraftRecord } = require('../services/pipeline/social');

function runSocialDirectPostingDraftShapeTest() {
  const draft = buildDraftRecord({
    section: 'day1-twitter-thread-1',
    platform: 'twitter',
    type: 'thread',
    date: '2099-01-01',
    time: '09:00',
    _content: '1. First tweet\n\n2. Second tweet\n\n3. Third tweet'
  }, 'Demo Product', 'demo-product', 'https://example.test', new Date('2099-01-01T09:00:00Z'), process.cwd());

  assert.equal(draft.platform, 'twitter');
  assert.equal(draft.type, 'thread');
  assert.equal(Array.isArray(draft.content), true);
  assert.equal(draft.content.length >= 1, true);
  assert.equal(draft.status, 'pending');
}

module.exports = {
  runSocialDirectPostingDraftShapeTest
};
