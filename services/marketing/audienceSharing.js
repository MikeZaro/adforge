/**
 * Cross-Product Audience Sharing — Promotes related products to existing waitlists.
 * Guards against spam: max 1 cross-promo per user per week, minimum relevance threshold.
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');

const WAITLIST_DIR = path.join(BASE_DIR, 'products', 'waitlists');

function loadWaitlist(slug) {
  const file = path.join(WAITLIST_DIR, `${slug}.json`);
  if (!fs.existsSync(file)) return [];
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return []; }
}

function saveWaitlist(slug, entries) {
  fs.writeFileSync(path.join(WAITLIST_DIR, `${slug}.json`), JSON.stringify(entries, null, 2), 'utf8');
}

/**
 * Extract keywords from a product brief or marketing plan.
 */
function extractKeywords(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const content = fs.readFileSync(filePath, 'utf8').toLowerCase();
  // Extract words that appear in headings and bold text
  const matches = content.match(/(?:##\s+|(?:\*\*))([^*\n]+)/g) || [];
  const words = new Set();
  for (const match of matches) {
    const cleaned = match.replace(/[#*]/g, '').trim();
    for (const word of cleaned.split(/\s+/)) {
      if (word.length > 4 && !['about', 'their', 'these', 'which', 'would', 'should', 'could'].includes(word)) {
        words.add(word);
      }
    }
  }
  return [...words];
}

/**
 * Compute keyword similarity between two products (0-1).
 */
function computeSimilarity(keywords1, keywords2) {
  if (keywords1.length === 0 || keywords2.length === 0) return 0;
  const set1 = new Set(keywords1);
  const overlap = keywords2.filter(w => set1.has(w)).length;
  return overlap / Math.max(keywords1.length, keywords2.length);
}

/**
 * Find products related to a given slug based on keyword overlap.
 */
function findRelatedProducts(slug) {
  const { loadPipelineState } = require('../pipeline/pipelineState');
  const state = loadPipelineState();

  // Get source product keywords
  let sourceDate = null;
  for (const [date, ds] of Object.entries(state)) {
    if (ds && ds.slug === slug) { sourceDate = date; break; }
  }
  if (!sourceDate) return [];

  const sourceKeywords = extractKeywords(path.join(BASE_DIR, 'products', `${sourceDate}-${slug}`, 'PRODUCT-BRIEF.md'))
    .concat(extractKeywords(path.join(BASE_DIR, 'products', `${sourceDate}-${slug}`, 'MARKETING-PLAN.md')));

  if (sourceKeywords.length === 0) return [];

  // Compare with all other products
  const related = [];
  for (const [date, ds] of Object.entries(state)) {
    if (!ds || !ds.slug || ds.slug === slug) continue;
    if (ds.funnelStage === 'graveyard' || ds.funnelStage === 'research') continue;

    const targetKeywords = extractKeywords(path.join(BASE_DIR, 'products', `${date}-${ds.slug}`, 'PRODUCT-BRIEF.md'))
      .concat(extractKeywords(path.join(BASE_DIR, 'products', `${date}-${ds.slug}`, 'MARKETING-PLAN.md')));

    const similarity = computeSimilarity(sourceKeywords, targetKeywords);
    if (similarity >= 0.15) {
      related.push({ slug: ds.slug, date, name: ds.topProduct || ds.slug, similarity, landingUrl: ds.landingPage && ds.landingPage.liveUrl || '' });
    }
  }

  return related.sort((a, b) => b.similarity - a.similarity);
}

/**
 * Get audience overlap between two products.
 */
function getAudienceOverlap(slug1, slug2) {
  const w1 = loadWaitlist(slug1);
  const w2 = loadWaitlist(slug2);
  const emails1 = new Set(w1.map(e => e.email));
  const overlap = w2.filter(e => emails1.has(e.email));
  return { overlap: overlap.length, product1: w1.length, product2: w2.length };
}

/**
 * Send cross-promotion emails from source product's audience to target product.
 */
async function crossPromoteToAudience(sourceSlug, targetSlug, targetName, targetLandingUrl) {
  let emailService;
  try {
    emailService = require('../integrations/emailService');
    if (!emailService.canSendEmail()) return 0;
  } catch (e) { return 0; }

  const sourceWaitlist = loadWaitlist(sourceSlug);
  if (sourceWaitlist.length === 0) return 0;

  const targetEmails = new Set(loadWaitlist(targetSlug).map(e => e.email));
  const now = new Date();
  let sent = 0;

  for (const entry of sourceWaitlist) {
    // Skip if already on target waitlist
    if (targetEmails.has(entry.email)) continue;

    // Guard: max 1 cross-promo per user per week
    if (!entry.crossPromo) entry.crossPromo = {};
    const lastPromo = entry.crossPromo.lastSentAt;
    if (lastPromo && (now.getTime() - new Date(lastPromo).getTime()) < 7 * 24 * 60 * 60 * 1000) continue;

    try {
      await emailService.sendLifecycleEmail({
        to: entry.email,
        subject: `You might also like: ${targetName}`,
        body: `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:40px;background:#1a1a2e;color:#e0e0e0;border-radius:12px;">
          <p style="color:#888;font-size:14px;">Based on your interest in related products</p>
          <h1 style="margin:16px 0;">${targetName}</h1>
          <p style="color:#aaa;font-size:16px;line-height:1.6;">We thought you might be interested in this — it solves a related problem in your space.</p>
          <div style="text-align:center;margin:24px 0;">
            <a href="${targetLandingUrl}" style="display:inline-block;background:#6366f1;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;">Check it out</a>
          </div>
          <p style="color:#555;font-size:12px;">You're receiving this because you signed up for a related product. We won't send more than one of these per week.</p>
        </div>`,
        productName: targetName
      });

      entry.crossPromo.lastSentAt = now.toISOString();
      entry.crossPromo.lastTargetSlug = targetSlug;
      sent++;
    } catch (e) {
      console.error(`[cross-promo] Failed to send to ${entry.email}:`, e.message);
    }

    // Rate limit: max 20 per batch
    if (sent >= 20) break;
  }

  if (sent > 0) {
    saveWaitlist(sourceSlug, sourceWaitlist);
    console.log(`[cross-promo] Sent ${sent} emails: ${sourceSlug} audience → ${targetSlug}`);
  }

  return sent;
}

/**
 * Weekly cross-promotion sweep across all products.
 */
async function runCrossPromotionSweep() {
  const { loadPipelineState } = require('../pipeline/pipelineState');
  const state = loadPipelineState();
  let totalSent = 0;

  // For each product in validate or later, find related products and cross-promote
  for (const [date, ds] of Object.entries(state)) {
    if (!ds || !ds.slug) continue;
    if (!['validate', 'build', 'deploy', 'iterate'].includes(ds.funnelStage)) continue;

    const related = findRelatedProducts(ds.slug);
    for (const rel of related.slice(0, 2)) {
      const { overlap } = getAudienceOverlap(rel.slug, ds.slug);
      // Skip if high overlap (most people already know about both)
      if (overlap > 0.5 * loadWaitlist(rel.slug).length) continue;

      totalSent += await crossPromoteToAudience(rel.slug, ds.slug, ds.topProduct || ds.slug, ds.landingPage && ds.landingPage.liveUrl || '');
    }
  }

  if (totalSent > 0) console.log(`[cross-promo] Weekly sweep: ${totalSent} emails sent`);
  return totalSent;
}

module.exports = { findRelatedProducts, getAudienceOverlap, crossPromoteToAudience, runCrossPromotionSweep };
