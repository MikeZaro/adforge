const express = require('express');
const path = require('path');
const fs = require('fs');
const { requireDashboardAdmin } = require('../middleware/adminAuth');
const router = express.Router();
const { BASE_DIR } = require('../../shared/config');
const { getAllPendingDrafts, postApprovedDraft, editDraft, dismissDraft, loadDrafts } = require('../../services/pipeline/social');

// GET /api/social/drafts — List all pending drafts across products
router.get('/api/social/drafts', (req, res) => {
  try {
    const drafts = getAllPendingDrafts();
    res.json({ drafts, count: drafts.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/social/drafts/:date/:slug — Get drafts for a specific product
router.get('/api/social/drafts/:date/:slug', (req, res) => {
  try {
    const productDir = path.join(BASE_DIR, 'products', `${req.params.date}-${req.params.slug}`);
    const contentDir = path.join(productDir, 'content');
    const data = loadDrafts(contentDir);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/social/drafts/:id/approve — Post a single draft
router.post('/api/social/drafts/:id/approve', requireDashboardAdmin, async (req, res) => {
  try {
    const { productDir } = req.body;
    if (!productDir) {
      // Find the draft across all products
      const allDrafts = getAllPendingDrafts();
      const draft = allDrafts.find(d => d.id === req.params.id);
      if (!draft) return res.status(404).json({ error: 'Draft not found' });
      const fullProductDir = path.join(BASE_DIR, 'products', draft._productDir);
      const result = await postApprovedDraft(req.params.id, fullProductDir);
      return res.json(result);
    }
    const result = await postApprovedDraft(req.params.id, path.join(BASE_DIR, productDir));
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/social/drafts/:id/edit — Edit draft content
router.post('/api/social/drafts/:id/edit', requireDashboardAdmin, (req, res) => {
  try {
    const { content } = req.body;
    const allDrafts = getAllPendingDrafts();
    const draft = allDrafts.find(d => d.id === req.params.id);
    if (!draft) return res.status(404).json({ error: 'Draft not found' });
    const fullProductDir = path.join(BASE_DIR, 'products', draft._productDir);
    const ok = editDraft(req.params.id, fullProductDir, content);
    res.json({ ok });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/social/drafts/:id/dismiss — Skip a draft
router.post('/api/social/drafts/:id/dismiss', requireDashboardAdmin, (req, res) => {
  try {
    const allDrafts = getAllPendingDrafts();
    const draft = allDrafts.find(d => d.id === req.params.id);
    if (!draft) return res.status(404).json({ error: 'Draft not found' });
    const fullProductDir = path.join(BASE_DIR, 'products', draft._productDir);
    const ok = dismissDraft(req.params.id, fullProductDir);
    res.json({ ok });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/social/drafts/approve-all — Post all pending drafts
router.post('/api/social/drafts/approve-all', requireDashboardAdmin, async (req, res) => {
  try {
    const allDrafts = getAllPendingDrafts();
    const results = [];
    for (const draft of allDrafts) {
      const fullProductDir = path.join(BASE_DIR, 'products', draft._productDir);
      const result = await postApprovedDraft(draft.id, fullProductDir);
      results.push({ id: draft.id, platform: draft.platform, ...result });
    }
    res.json({ results, posted: results.filter(r => r.ok).length, total: results.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/social/community — All community replies across products
router.get('/api/social/community', (req, res) => {
  try {
    const { loadPipelineState } = require('../../services/pipeline/pipelineState');
    const { loadCommunityData } = require('../../services/pipeline/communityMonitor');
    const state = loadPipelineState();
    const all = [];

    for (const [date, ds] of Object.entries(state)) {
      if (!ds || !ds.slug) continue;
      const contentDir = path.join(BASE_DIR, 'products', `${date}-${ds.slug}`, 'content');
      const data = loadCommunityData(contentDir);
      if (data.length > 0) {
        all.push({ date, slug: ds.slug, name: ds.topProduct || ds.slug, entries: data });
      }
    }

    // Flatten all flagged replies for quick view
    const flagged = [];
    for (const product of all) {
      for (const entry of product.entries) {
        for (const reply of (entry.replies || [])) {
          if (reply.flags && reply.flags.length > 0) {
            flagged.push({ ...reply, productName: product.name, productDate: product.date });
          }
        }
      }
    }

    res.json({ products: all, flagged, flaggedCount: flagged.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/social/community/:date/:slug — Community data for specific product
router.get('/api/social/community/:date/:slug', (req, res) => {
  try {
    const { loadCommunityData } = require('../../services/pipeline/communityMonitor');
    const contentDir = path.join(BASE_DIR, 'products', `${req.params.date}-${req.params.slug}`, 'content');
    res.json(loadCommunityData(contentDir));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
