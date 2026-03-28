/**
 * Self-Modification API Routes
 *
 * Endpoints for monitoring and controlling Mamba's self-improvement system.
 */

const express = require('express');
const router = express.Router();
const path = require('path');
const { requireDashboardAdmin } = require('../middleware/adminAuth');

const { getPatchStats, loadPatchLog } = require('../../services/selfmod/patchValidator');
const { getPatchHealth } = require('../../services/selfmod/patchMonitor');
const { getStats: getErrorStats } = require('../../services/selfmod/errorTracker');
const { loadPromotions, runPromotionCycle, parseLearnings } = require('../../services/selfmod/learningPromoter');
const { detectPatchablePatterns, runSelfPatchCycle } = require('../../services/selfmod/selfPatcher');

// GET /api/selfmod/patches — All patches with status
router.get('/api/selfmod/patches', (req, res) => {
  try {
    const stats = getPatchStats();
    res.json(stats);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/selfmod/stats — Overall self-improvement stats
router.get('/api/selfmod/stats', (req, res) => {
  try {
    const patchHealth = getPatchHealth();
    const errorStats = getErrorStats();
    const promotions = loadPromotions();
    const patchable = detectPatchablePatterns();

    res.json({
      patches: patchHealth,
      errors: errorStats,
      promotions: {
        total: promotions.length,
        recent: promotions.filter(p => {
          const age = Date.now() - new Date(p.promotedAt).getTime();
          return age < 7 * 24 * 60 * 60 * 1000;
        }).length
      },
      pendingPatches: patchable.length,
      learnings: (() => {
        const entries = parseLearnings();
        return {
          total: entries.length,
          pending: entries.filter(e => e.status === 'pending').length,
          promoted: entries.filter(e => e.status === 'promoted').length,
          resolved: entries.filter(e => e.status === 'resolved').length
        };
      })()
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/selfmod/promotions — Learning promotion history
router.get('/api/selfmod/promotions', (req, res) => {
  try {
    const promotions = loadPromotions();
    res.json({ promotions: promotions.slice(-50) }); // Last 50
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/selfmod/errors — Error rate data
router.get('/api/selfmod/errors', (req, res) => {
  try {
    res.json(getErrorStats());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/selfmod/promote — Force a promotion cycle
router.post('/api/selfmod/promote', requireDashboardAdmin, async (req, res) => {
  try {
    const result = await runPromotionCycle();
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/selfmod/patch — Force a self-patch cycle
router.post('/api/selfmod/patch', requireDashboardAdmin, async (req, res) => {
  try {
    const result = await runSelfPatchCycle();
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/selfmod/rollback/:patchId — Manual rollback
router.post('/api/selfmod/rollback/:patchId', requireDashboardAdmin, (req, res) => {
  try {
    const { rollback } = require('../../services/selfmod/patchValidator');
    const log = loadPatchLog();
    const patch = log.patches.find(p => p.id === req.params.patchId);

    if (!patch) return res.status(404).json({ error: 'Patch not found' });

    const BASE_DIR = require('../../shared/config').BASE_DIR;
    const backupPath = path.resolve(BASE_DIR, patch.backupPath);
    const targetFile = path.resolve(BASE_DIR, patch.file);

    const success = rollback(targetFile, backupPath);
    if (success) {
      const { updatePatchStatus } = require('../../services/selfmod/patchValidator');
      updatePatchStatus(patch.id, { status: 'rolled-back', validatedAt: new Date().toISOString() });
      res.json({ success: true, message: `Rolled back ${patch.file}` });
    } else {
      res.status(500).json({ error: 'Rollback failed — backup not found' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/selfmod/patchable — Show what could be patched
router.get('/api/selfmod/patchable', (req, res) => {
  try {
    const patchable = detectPatchablePatterns();
    res.json({ patchable });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
