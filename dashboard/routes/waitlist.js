const express = require('express');
const fs = require('fs');
const path = require('path');
const { loadPipelineState, savePipelineState } = require('../../services/pipeline/pipelineState');
const { classifySource } = require('../../services/pipeline/demandScoring');
const {
  normalizeWaitlistData,
  normalizeWaitlistEntry,
  summarizeWaitlist
} = require('../../services/integrations/waitlistService');
const {
  isValidSlug,
  normalizeEmail,
  isValidEmail,
  sanitizeText,
  createMemoryRateLimiter
} = require('../../shared/publicRouteSecurity');

const BASE_DIR = path.join(__dirname, '..', '..');
const WAITLIST_DIR = path.join(BASE_DIR, 'products', 'waitlists');

const router = express.Router();

// These will be injected via init
let sendConfirmationEmail = null;
let appendToSheet = null;
const waitlistRateLimit = createMemoryRateLimiter({ windowMs: 60 * 1000, maxHits: 20 });
const pageviewRateLimit = createMemoryRateLimiter({ windowMs: 60 * 1000, maxHits: 120 });

function updateMonitorFromWaitlist(dayState, waitlist) {
  if (!dayState.monitor) dayState.monitor = { status: 'pending', signups: 0, threshold: 50 };
  const summary = summarizeWaitlist(waitlist);
  dayState.monitor.signups = waitlist.length;
  dayState.monitor.qualifiedLeads = summary.qualified;
}

function derivePageviewSessionId(req) {
  return (
    (req.body && req.body.sessionId) ||
    req.headers['x-mamba-session'] ||
    `${req.ip || 'unknown'}|${req.headers['user-agent'] || 'unknown'}`
  );
}

function init(services) {
  sendConfirmationEmail = services.sendConfirmationEmail;
  appendToSheet = services.appendToSheet;
}

// POST /api/waitlist/:slug
router.post('/api/waitlist/:slug', express.json({ limit: '25kb' }), express.urlencoded({ extended: true, limit: '25kb' }), waitlistRateLimit, async (req, res) => {
  try {
    const slug = req.params.slug;
    if (!isValidSlug(slug)) {
      return res.status(400).json({ error: 'Invalid product slug' });
    }

    const email = normalizeEmail(req.body.email);
    const source = req.headers.referer || 'direct';

    // Extract UTM params and referral code from referer URL or query string
    let utmSource = null, utmCampaign = null, utmContent = null, utmMedium = null;
    let referralCode = null;
    try {
      const refUrl = new URL(source, 'http://localhost');
      utmSource = refUrl.searchParams.get('utm_source') || req.query.utm_source || null;
      utmMedium = refUrl.searchParams.get('utm_medium') || req.query.utm_medium || null;
      utmCampaign = refUrl.searchParams.get('utm_campaign') || req.query.utm_campaign || null;
      utmContent = refUrl.searchParams.get('utm_content') || req.query.utm_content || null;
      referralCode = refUrl.searchParams.get('ref') || req.query.ref || req.body.ref || null;
    } catch (e) { /* ignore parse errors */ }

    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Valid email required' });
    }

    // 1. Save to JSON file (always — this is the backup)
    if (!fs.existsSync(WAITLIST_DIR)) fs.mkdirSync(WAITLIST_DIR, { recursive: true });
    const waitlistFile = path.join(WAITLIST_DIR, `${slug}.json`);

    let waitlist = [];
    if (fs.existsSync(waitlistFile)) {
      waitlist = normalizeWaitlistData(JSON.parse(fs.readFileSync(waitlistFile, 'utf8'))).emails;
    }

    const sourceType = classifySource(source);

    // Dedup
    const existing = waitlist.find(w => w.email === email);
    if (existing) {
      existing.lastTouchSource = source;
      existing.lastTouchSourceType = sourceType;
      existing.source = source;
      existing.sourceType = sourceType;
      existing.utmSource = utmSource || existing.utmSource || null;
      existing.utmMedium = utmMedium || existing.utmMedium || null;
      existing.utmCampaign = utmCampaign || existing.utmCampaign || null;
      existing.utmContent = utmContent || existing.utmContent || null;
      const normalized = waitlist.map(normalizeWaitlistEntry);
      fs.writeFileSync(waitlistFile, JSON.stringify(normalized, null, 2), 'utf8');
      const referer = req.headers.referer || '';
      const thankYou = referer.replace('index.html', 'thank-you.html').replace(/\/$/, '/thank-you.html');
      return res.redirect(thankYou || '/waitlist-thanks.html');
    }

    // Generate unique referral code for this signup
    const crypto = require('crypto');
    const refCode = 'ref_' + crypto.createHash('md5').update(email + slug).digest('hex').substring(0, 8);

    waitlist.push(normalizeWaitlistEntry({
      email,
      date: new Date().toISOString(),
      source,
      sourceType,
      firstTouchSource: sanitizeText(source, 1000),
      firstTouchSourceType: sourceType,
      lastTouchSource: sanitizeText(source, 1000),
      lastTouchSourceType: sourceType,
      utmSource: sanitizeText(utmSource, 120) || null,
      utmMedium: sanitizeText(utmMedium, 120) || null,
      utmCampaign: sanitizeText(utmCampaign, 160) || null,
      utmContent: sanitizeText(utmContent, 160) || null,
      replied: false,
      clicked: false,
      pilotInterest: false,
      bookedCall: false,
      referralCode: refCode,
      referredBy: referralCode || null,
      referralCount: 0
    }));

    // Credit the referrer if this signup came via a referral link
    if (referralCode) {
      const referrer = waitlist.find(w => w.referralCode === referralCode);
      if (referrer) {
        referrer.referralCount = (referrer.referralCount || 0) + 1;
        referrer.leadScore = Math.min(10, (referrer.leadScore || 0) + 2);
        if (referrer.leadScore >= 7) referrer.leadTier = 'hot';
        else if (referrer.leadScore >= 4) referrer.leadTier = 'warm';
        console.log(`[referral] ${referrer.email} credited for referring ${email} (${referrer.referralCount} total)`);
      }
    }

    fs.writeFileSync(waitlistFile, JSON.stringify(waitlist, null, 2), 'utf8');

    // 2. Save to Google Sheet (if configured)
    const productName = slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    if (appendToSheet) {
      appendToSheet(email, productName, source).catch(() => {});
    }

    // 3. Send confirmation email (if configured)
    if (sendConfirmationEmail) {
      sendConfirmationEmail(email, productName).catch(() => {});
    }

    // 3.5. Initialize drip email sequence for this signup
    try {
      const { initDripState } = require('../../services/marketing/dripEngine');
      const entry = waitlist[waitlist.length - 1]; // the one we just added
      initDripState(entry);
      fs.writeFileSync(waitlistFile, JSON.stringify(waitlist, null, 2), 'utf8');
    } catch (e) { /* drip engine not critical */ }

    // 4. Update pipeline monitor signup count
    const state = loadPipelineState();
    for (const [date, dayState] of Object.entries(state)) {
      if (dayState.slug && slug.includes(dayState.slug)) {
        updateMonitorFromWaitlist(dayState, waitlist);
        console.log(`[waitlist] ${slug}: ${waitlist.length} signups (${email})`);
      }
    }
    savePipelineState(state);

    // 5. Redirect to thank you page
    const referer = req.headers.referer || '';
    const thankYou = referer.replace('index.html', 'thank-you.html').replace(/\/$/, '/thank-you.html');
    res.redirect(thankYou || '/waitlist-thanks.html');
  } catch (error) {
    console.error('Waitlist error:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET /api/waitlist/:slug
router.get('/api/waitlist/:slug', (req, res) => {
  try {
    if (!isValidSlug(req.params.slug)) {
      return res.status(400).json({ error: 'Invalid product slug' });
    }
    const waitlistFile = path.join(WAITLIST_DIR, `${req.params.slug}.json`);
    if (!fs.existsSync(waitlistFile)) {
      return res.json({ emails: [], count: 0 });
    }
    const waitlist = normalizeWaitlistData(JSON.parse(fs.readFileSync(waitlistFile, 'utf8'))).emails;
    res.json({ emails: waitlist, count: waitlist.length });
  } catch (error) {
    res.json({ error: error.message, count: 0 });
  }
});

// GET /api/waitlist/:slug/referrals — referral leaderboard
router.get('/api/waitlist/:slug/referrals', (req, res) => {
  try {
    const slug = req.params.slug;
    const waitlistFile = path.join(WAITLIST_DIR, `${slug}.json`);
    if (!fs.existsSync(waitlistFile)) return res.json({ referrers: [] });

    const waitlist = normalizeWaitlistData(JSON.parse(fs.readFileSync(waitlistFile, 'utf8'))).emails;
    const referrers = waitlist
      .filter(w => (w.referralCount || 0) > 0)
      .sort((a, b) => (b.referralCount || 0) - (a.referralCount || 0))
      .map(w => ({ email: w.email, referralCode: w.referralCode, referralCount: w.referralCount, leadScore: w.leadScore, leadTier: w.leadTier }));

    const totalReferrals = referrers.reduce((sum, r) => sum + r.referralCount, 0);
    res.json({ referrers, totalReferrals, topReferrer: referrers[0] || null });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/waitlist/:slug/count — lightweight signup count for social proof
router.get('/api/waitlist/:slug/count', (req, res) => {
  try {
    if (!isValidSlug(req.params.slug)) {
      return res.status(400).json({ count: 0, error: 'Invalid product slug' });
    }
    const waitlistFile = path.join(WAITLIST_DIR, `${req.params.slug}.json`);
    if (!fs.existsSync(waitlistFile)) {
      return res.json({ count: 0 });
    }
    const waitlist = normalizeWaitlistData(JSON.parse(fs.readFileSync(waitlistFile, 'utf8'))).emails;
    res.json({ count: waitlist.length });
  } catch (error) {
    res.json({ count: 0 });
  }
});

// GET /waitlist-thanks.html
router.get('/waitlist-thanks.html', (req, res) => {
  res.send(`<!DOCTYPE html><html><head><title>Thanks!</title><style>body{font-family:sans-serif;background:#0a0a1a;color:#e0e0e0;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;}div{text-align:center;}h1{color:#00ff88;}</style></head><body><div><h1>You're on the list!</h1><p>We'll notify you when we launch.</p></div></body></html>`);
});

// POST /api/waitlist/:slug/pageview — slug-based pageview tracking
router.post('/api/waitlist/:slug/pageview', express.json({ limit: '10kb' }), pageviewRateLimit, (req, res) => {
  try {
    const slug = req.params.slug;
    if (!isValidSlug(slug)) {
      return res.status(400).json({ error: 'Invalid product slug' });
    }
    const count = (req.body && req.body.count) || 1;
    const sessionId = derivePageviewSessionId(req);
    const state = loadPipelineState();

    for (const [date, dayState] of Object.entries(state)) {
      if (dayState.slug && slug.includes(dayState.slug)) {
        if (!dayState.monitor) dayState.monitor = { status: 'pending', signups: 0, threshold: 50 };
        dayState.monitor.pageViews = (dayState.monitor.pageViews || 0) + count;
        if (!dayState.monitor.pageviewSessions) dayState.monitor.pageviewSessions = {};
        if (!dayState.monitor.pageviewSessions[sessionId]) {
          dayState.monitor.pageviewSessions[sessionId] = new Date().toISOString();
          dayState.monitor.uniquePageViews = (dayState.monitor.uniquePageViews || 0) + 1;
        }
      }
    }
    savePipelineState(state);
    res.json({ tracked: true, slug, sessionId });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
module.exports.init = init;
