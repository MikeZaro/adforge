const express = require('express');
const router = express.Router();
const { requireDashboardAdmin } = require('../middleware/adminAuth');
const { loadChannelScores, scoreChannels } = require('../../services/pipeline/channelScoring');
const { loadMessageBank, extractWinningMessages } = require('../../services/pipeline/messageBank');
const { collectAllEngagement, loadEngagementData, computeAttributionData } = require('../../services/pipeline/engagementTracker');
const { loadPipelineState } = require('../../services/pipeline/pipelineState');

// GET /api/distribution — full distribution analytics
router.get('/api/distribution', (req, res) => {
  try {
    const channelScores = loadChannelScores();
    const messageBank = loadMessageBank();
    const state = loadPipelineState();

    // Collect per-product engagement summaries
    const products = [];
    for (const [date, dayState] of Object.entries(state)) {
      if (!dayState.slug) continue;
      if (!dayState.socialPost || !['active', 'complete'].includes(dayState.socialPost.status)) continue;

      const engagement = loadEngagementData(dayState.slug, date);
      const totalEng = engagement.reduce((sum, e) =>
        sum + (e.metrics.likes || 0) + (e.metrics.retweets || 0) + (e.metrics.replies || 0), 0);
      const totalImpressions = engagement.reduce((sum, e) => sum + (e.metrics.impressions || 0), 0);
      const totalConversions = engagement.reduce((sum, e) => sum + (e.conversions || 0), 0);

      products.push({
        date,
        slug: dayState.slug,
        name: dayState.topProduct || dayState.slug,
        postCount: engagement.length,
        totalImpressions,
        totalEngagement: totalEng,
        totalConversions,
        engagementRate: totalImpressions > 0 ? Math.round(totalEng / totalImpressions * 10000) / 100 : 0,
        posts: engagement
      });
    }

    res.json({
      channels: channelScores.channels || [],
      channelsUpdatedAt: channelScores.updatedAt,
      hooks: (messageBank.hooks || []).slice(0, 10),
      angles: messageBank.angles || [],
      messagesUpdatedAt: messageBank.updatedAt,
      products
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/distribution/refresh — manually trigger engagement collection + scoring
router.post('/api/distribution/refresh', requireDashboardAdmin, async (req, res) => {
  try {
    await collectAllEngagement();
    const channels = scoreChannels();
    const messages = extractWinningMessages();
    res.json({
      channelCount: channels.channels.length,
      hookCount: messages.hooks.length,
      angleCount: messages.angles.length
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/distribution/attribution — Per-post signup attribution
router.get('/api/distribution/attribution', (req, res) => {
  try {
    const state = loadPipelineState();
    const allAttribution = [];

    for (const [date, ds] of Object.entries(state)) {
      if (!ds || !ds.slug) continue;
      const attribution = computeAttributionData(ds.slug, date);
      if (attribution.length > 0) {
        allAttribution.push({ date, slug: ds.slug, name: ds.topProduct || ds.slug, posts: attribution });
      }
    }

    res.json({ products: allAttribution });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/distribution/calendar — Content calendar events across all products
router.get('/api/distribution/calendar', (req, res) => {
  try {
    const fs = require('fs');
    const path = require('path');
    const { BASE_DIR } = require('../../shared/config');
    const state = loadPipelineState();
    const events = [];

    for (const [date, ds] of Object.entries(state)) {
      if (!ds || !ds.slug) continue;
      const contentDir = path.join(BASE_DIR, 'products', `${date}-${ds.slug}`, 'content');

      // Parse CONTENT-PLAN.md schedule
      const planFile = path.join(contentDir, 'CONTENT-PLAN.md');
      if (!fs.existsSync(planFile)) continue;
      const planContent = fs.readFileSync(planFile, 'utf8');

      // Parse table rows
      const lines = planContent.split('\n');
      let inTable = false;
      for (const line of lines) {
        if (line.includes('| Day') && line.includes('Platform')) { inTable = true; continue; }
        if (inTable && line.startsWith('|---')) continue;
        if (inTable && line.startsWith('|')) {
          const cells = line.split('|').map(c => c.trim()).filter(c => c);
          if (cells.length >= 7) {
            events.push({
              productDate: date,
              slug: ds.slug,
              productName: ds.topProduct || ds.slug,
              day: parseInt(cells[0]) || 1,
              date: cells[1],
              time: cells[2],
              platform: cells[3].toLowerCase(),
              type: cells[4].toLowerCase(),
              file: cells[5],
              section: cells[6],
              status: 'scheduled'
            });
          }
        } else if (inTable && !line.startsWith('|')) {
          inTable = false;
        }
      }

      // Cross-reference with POSTED-IDS.json to mark posted items
      const postedFile = path.join(contentDir, 'POSTED-IDS.json');
      if (fs.existsSync(postedFile)) {
        try {
          const posted = JSON.parse(fs.readFileSync(postedFile, 'utf8'));
          const postedSections = new Set(posted.map(p => p.section).filter(Boolean));
          for (const evt of events.filter(e => e.productDate === date)) {
            if (postedSections.has(evt.section)) evt.status = 'posted';
          }
        } catch (e) { /* ignore */ }
      }

      // Cross-reference with engagement data
      const engFile = path.join(contentDir, 'ENGAGEMENT.json');
      if (fs.existsSync(engFile)) {
        try {
          const eng = JSON.parse(fs.readFileSync(engFile, 'utf8'));
          for (const evt of events.filter(e => e.productDate === date && e.status === 'posted')) {
            const match = eng.find(e => e.section === evt.section || e.platform === evt.platform);
            if (match && match.metrics) {
              evt.engagement = {
                impressions: match.metrics.impressions || 0,
                likes: (match.metrics.likes || 0) + (match.metrics.ups || 0),
                replies: (match.metrics.replies || 0) + (match.metrics.num_comments || 0),
                conversions: match.conversions || 0
              };
            }
          }
        } catch (e) { /* ignore */ }
      }

      // Mark missed events (past date, not posted)
      const now = new Date();
      for (const evt of events.filter(e => e.productDate === date && e.status === 'scheduled')) {
        if (evt.date && new Date(evt.date + 'T' + (evt.time || '23:59') + ':00') < now) {
          evt.status = 'missed';
        }
      }
    }

    events.sort((a, b) => {
      const da = a.date || a.productDate;
      const db = b.date || b.productDate;
      return da.localeCompare(db) || (a.time || '').localeCompare(b.time || '');
    });

    res.json({ events, total: events.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
