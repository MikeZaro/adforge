const express = require('express');
const { v4: uuidv4 } = require('uuid');
const router = express.Router();

// Import db module (NOT destructured — access statements inside handlers)
const db = require('../models/db');
const { track } = require('../middleware/analytics');

// === FOUNDATION ROUTES (do not remove) ===

// POST /api/analytics/track — frontend event tracking
router.post('/analytics/track', (req, res) => {
  try {
    const { event, properties } = req.body;
    if (!event) return res.status(400).json({ success: false, error: 'Event name required' });
    track(req, event, properties || {});
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// === PRODUCT-SPECIFIC ROUTES ===
// CUSTOMIZE: Replace these example routes with your product's API ---

// GET /api/items — List all items
router.get('/items', (req, res) => {
  try {
    const items = db.statements.listItems.all();
    res.json({ success: true, data: items });
  } catch (err) {
    console.error('GET /api/items error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/items — Create a new item
router.post('/items', (req, res) => {
  try {
    const { title, description } = req.body;
    if (!title) {
      return res.status(400).json({ success: false, error: 'Title is required' });
    }
    const id = uuidv4();
    db.statements.createItem.run(id, title, description || '');
    const item = db.statements.getItem.get(id);
    res.json({ success: true, data: item });
  } catch (err) {
    console.error('POST /api/items error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/stats — Basic stats endpoint
router.get('/stats', (req, res) => {
  try {
    const count = db.sqlite.prepare('SELECT COUNT(*) as count FROM items').get();
    res.json({ success: true, data: { totalItems: count.count } });
  } catch (err) {
    console.error('GET /api/stats error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
