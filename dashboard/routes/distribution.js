const express = require('express');
const router = express.Router();
const { loadChannelScores, scoreChannels } = require('../../services/pipeline/channelScoring');
const { loadMessageBank, extractWinningMessages } = require('../../services/pipeline/messageBank');
const { collectAllEngagement, loadEngagementData } = require('../../services/pipeline/engagementTracker');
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
router.post('/api/distribution/refresh', async (req, res) => {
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

module.exports = router;
