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
// Default archetype: internal_workflow_app
// Generated products should customize these routes rather than inventing a new shape from scratch.

// POST /api/intake — Create a new workflow item
router.post('/intake', (req, res) => {
  try {
    const { title, description, source, priority } = req.body;
    if (!title) {
      return res.status(400).json({ success: false, error: 'Title is required' });
    }

    const id = uuidv4();
    db.statements.createWorkflowItem.run(
      id,
      title,
      description || '',
      source || 'manual',
      priority || 'normal',
      'queued',
      JSON.stringify(req.body || {}),
      null
    );
    db.statements.createWorkflowEvent.run(
      uuidv4(),
      id,
      'intake_submitted',
      JSON.stringify({ source: source || 'manual', priority: priority || 'normal' })
    );

    const item = db.statements.getWorkflowItem.get(id);
    res.json({ success: true, data: item });
  } catch (err) {
    console.error('POST /api/intake error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/items — List all workflow items
router.get('/items', (req, res) => {
  try {
    const items = db.statements.listWorkflowItems.all();
    res.json({ success: true, data: items });
  } catch (err) {
    console.error('GET /api/items error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/items/:id — Fetch one workflow item and its event history
router.get('/items/:id', (req, res) => {
  try {
    const item = db.statements.getWorkflowItem.get(req.params.id);
    if (!item) {
      return res.status(404).json({ success: false, error: 'Workflow item not found' });
    }

    const events = db.statements.listWorkflowEventsForItem.all(req.params.id);
    res.json({ success: true, data: { ...item, events } });
  } catch (err) {
    console.error('GET /api/items/:id error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/items/:id/review — Review or route a workflow item
router.post('/items/:id/review', (req, res) => {
  try {
    const item = db.statements.getWorkflowItem.get(req.params.id);
    if (!item) {
      return res.status(404).json({ success: false, error: 'Workflow item not found' });
    }

    const { action, notes, nextStatus } = req.body;
    if (!action) {
      return res.status(400).json({ success: false, error: 'Review action is required' });
    }

    const status = nextStatus || (action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'in_review');
    db.statements.updateWorkflowItemStatus.run(status, JSON.stringify({ action, notes: notes || '' }), req.params.id);
    db.statements.createWorkflowEvent.run(
      uuidv4(),
      req.params.id,
      'review_action',
      JSON.stringify({ action, notes: notes || '', status })
    );

    const updated = db.statements.getWorkflowItem.get(req.params.id);
    res.json({ success: true, data: updated });
  } catch (err) {
    console.error('POST /api/items/:id/review error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/stats — Basic workflow stats endpoint
router.get('/stats', (req, res) => {
  try {
    const totals = db.statements.workflowCounts.get();
    const recent = db.statements.listWorkflowItems.all().slice(0, 5);
    res.json({ success: true, data: { ...totals, recent } });
  } catch (err) {
    console.error('GET /api/stats error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
