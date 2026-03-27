const fs = require('fs');
const path = require('path');
const { WAITLIST_DIR } = require('../../shared/paths');
const { ensureDir, readJsonSafe, writeJson } = require('../../shared/fsUtils');

function getWaitlistPath(slug) {
  ensureDir(WAITLIST_DIR);
  return path.join(WAITLIST_DIR, `${slug}.json`);
}

function addSignup(slug, email, source) {
  const filePath = getWaitlistPath(slug);
  const data = readJsonSafe(filePath, { emails: [], count: 0 });

  if (data.emails.some(e => e.email === email)) {
    return { duplicate: true, count: data.count };
  }

  data.emails.push({ email, source: source || 'landing', timestamp: new Date().toISOString() });
  data.count = data.emails.length;
  writeJson(filePath, data);

  return { duplicate: false, count: data.count };
}

function getSignups(slug) {
  const filePath = getWaitlistPath(slug);
  return readJsonSafe(filePath, { emails: [], count: 0 });
}

module.exports = { addSignup, getSignups };
