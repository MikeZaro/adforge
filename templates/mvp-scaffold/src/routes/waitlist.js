// Waitlist routes — self-contained email capture + conversion
// Mount as: app.use('/api/waitlist', waitlistRoutes)

const express = require('express');
const { v4: uuidv4 } = require('uuid');
const router = express.Router();
const db = require('../models/db');

// POST /api/waitlist — email signup
router.post('/', express.json(), (req, res) => {
  try {
    const email = (req.body.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) {
      return res.status(400).json({ success: false, error: 'Valid email is required' });
    }

    const source = req.body.source || 'website';
    const existing = db.statements.getWaitlistByEmail.get(email);

    if (existing) {
      const count = db.statements.countWaitlist.get().count;
      return res.json({ success: true, message: 'Already on the waitlist!', count, alreadyExists: true });
    }

    db.statements.addWaitlist.run(uuidv4(), email, source);
    db.trackEvent(null, 'waitlist_signup', { email: email.replace(/(.{2}).*(@.*)/, '$1***$2'), source });

    const count = db.statements.countWaitlist.get().count;
    res.json({ success: true, message: 'You\'re on the list!', count });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/waitlist/count — public signup count (social proof)
router.get('/count', (req, res) => {
  try {
    const count = db.statements.countWaitlist.get().count;
    res.json({ success: true, count });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
