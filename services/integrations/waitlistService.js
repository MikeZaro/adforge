const fs = require('fs');
const path = require('path');
const { WAITLIST_DIR } = require('../../shared/paths');
const { ensureDir, readJsonSafe, writeJson } = require('../../shared/fsUtils');

function getWaitlistPath(slug) {
  ensureDir(WAITLIST_DIR);
  return path.join(WAITLIST_DIR, `${slug}.json`);
}

function normalizeWaitlistData(raw) {
  const entries = Array.isArray(raw)
    ? raw
    : (raw && Array.isArray(raw.emails) ? raw.emails : []);

  const emails = entries.map(normalizeWaitlistEntry);
  return { emails, count: emails.length };
}

function normalizeWaitlistEntry(entry) {
  const normalized = { ...(entry || {}) };
  const source = normalized.source || 'direct';
  const sourceType = normalized.sourceType || normalized.firstTouchSourceType || normalized.lastTouchSourceType || 'unknown';
  const firstTouchSource = normalized.firstTouchSource || source;
  const firstTouchSourceType = normalized.firstTouchSourceType || sourceType;
  const lastTouchSource = normalized.lastTouchSource || source;
  const lastTouchSourceType = normalized.lastTouchSourceType || sourceType;

  normalized.source = source;
  normalized.sourceType = sourceType;
  normalized.firstTouchSource = firstTouchSource;
  normalized.firstTouchSourceType = firstTouchSourceType;
  normalized.lastTouchSource = lastTouchSource;
  normalized.lastTouchSourceType = lastTouchSourceType;
  normalized.replied = !!normalized.replied;
  normalized.clicked = !!normalized.clicked;
  normalized.pilotInterest = !!normalized.pilotInterest;
  normalized.bookedCall = !!normalized.bookedCall;
  normalized.leadScore = computeLeadScore(normalized);
  normalized.leadTier = classifyLeadTier(normalized.leadScore);
  normalized.qualifiedLead = normalized.leadTier !== 'cold';
  return normalized;
}

function computeLeadScore(entry) {
  let score = 0;

  const sourceType = entry.firstTouchSourceType || entry.sourceType || 'unknown';
  if (sourceType === 'organic' || sourceType === 'referral' || sourceType === 'email') score += 2;
  else if (sourceType === 'direct') score += 1;

  if (entry.replied) score += 2;
  if (entry.clicked) score += 1;
  if (entry.pilotInterest) score += 3;
  if (entry.bookedCall) score += 4;

  return score;
}

function classifyLeadTier(score) {
  if (score >= 7) return 'hot';
  if (score >= 4) return 'warm';
  return 'cold';
}

function summarizeWaitlist(entries) {
  const summary = {
    total: entries.length,
    qualified: 0,
    hot: 0,
    warm: 0,
    cold: 0
  };

  for (const entry of entries) {
    if (entry.qualifiedLead) summary.qualified += 1;
    if (entry.leadTier === 'hot') summary.hot += 1;
    else if (entry.leadTier === 'warm') summary.warm += 1;
    else summary.cold += 1;
  }

  return summary;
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

module.exports = {
  addSignup,
  getSignups,
  normalizeWaitlistData,
  normalizeWaitlistEntry,
  computeLeadScore,
  classifyLeadTier,
  summarizeWaitlist
};
