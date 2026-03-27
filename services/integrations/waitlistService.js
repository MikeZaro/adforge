const fs = require('fs');
const path = require('path');
const { WAITLIST_DIR } = require('../../shared/paths');
const { ensureDir, readJsonSafe, writeJson } = require('../../shared/fsUtils');

function getWaitlistPath(slug) {
  ensureDir(WAITLIST_DIR);
  return path.join(WAITLIST_DIR, `${slug}.json`);
}

function normalizeWaitlistData(raw) {
  if (Array.isArray(raw)) {
    return { emails: raw, count: raw.length };
  }

  if (raw && Array.isArray(raw.emails)) {
    return { emails: raw.emails, count: raw.count || raw.emails.length };
  }

  return { emails: [], count: 0 };
}

function addSignup(slug, email, source) {
  const filePath = getWaitlistPath(slug);
  const data = normalizeWaitlistData(readJsonSafe(filePath, { emails: [], count: 0 }));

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
  return normalizeWaitlistData(readJsonSafe(filePath, { emails: [], count: 0 }));
}

module.exports = { addSignup, getSignups, normalizeWaitlistData };
