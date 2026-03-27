// Admin API — protected by ADMIN_SECRET header
// Mount as: app.use('/admin', adminRoutes)

const express = require('express');
const router = express.Router();
const db = require('../models/db');

// Admin auth middleware
function requireAdmin(req, res, next) {
  const secret = req.headers['x-admin-secret'];
  if (!process.env.ADMIN_SECRET || secret !== process.env.ADMIN_SECRET) {
    return res.status(401).json({ success: false, error: 'Invalid admin secret' });
  }
  next();
}

router.use(requireAdmin);

// GET /admin/stats — dashboard summary
router.get('/stats', (req, res) => {
  try {
    const totalUsers = db.statements.countUsers.get().count;
    const activeToday = db.statements.countActiveToday.get().count;
    const waitlistSize = db.statements.countWaitlist.get().count;
    const waitlistConverted = db.statements.countWaitlistConverted.get().count;
    const totalEvents = db.statements.totalEvents.get().count;
    const conversionRate = waitlistSize > 0 ? ((waitlistConverted / waitlistSize) * 100).toFixed(1) : 0;

    res.json({
      success: true,
      data: { totalUsers, activeToday, waitlistSize, waitlistConverted, conversionRate, totalEvents }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /admin/users — list all users
router.get('/users', (req, res) => {
  try {
    const users = db.statements.listUsers.all();
    res.json({ success: true, data: users });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /admin/users/:id — single user detail
router.get('/users/:id', (req, res) => {
  try {
    const user = db.statements.getUser.get(req.params.id);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    // Get user's recent events
    const events = db.sqlite.prepare(
      'SELECT event, COUNT(*) as count FROM analytics_events WHERE user_id = ? GROUP BY event ORDER BY count DESC'
    ).all(req.params.id);

    res.json({ success: true, data: { ...user, eventSummary: events } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /admin/users/:id/role — change user role
router.post('/users/:id/role', express.json(), (req, res) => {
  try {
    const { role } = req.body;
    if (!['user', 'admin', 'banned'].includes(role)) {
      return res.status(400).json({ success: false, error: 'Role must be user, admin, or banned' });
    }
    db.statements.updateUserRole.run(role, req.params.id);
    db.logAdmin(null, 'change_role', req.params.id, { role });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /admin/analytics — aggregated event counts
router.get('/analytics', (req, res) => {
  try {
    const days = req.query.days || '-30 days';
    const offset = days.startsWith('-') ? days : `-${days} days`;
    const byDay = db.statements.eventsByDay.all(offset);
    const totals = db.statements.eventCounts.all(offset);
    res.json({ success: true, data: { byDay, totals } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /admin/analytics/funnel — conversion funnel
router.get('/analytics/funnel', (req, res) => {
  try {
    const waitlistTotal = db.statements.countWaitlist.get().count;
    const signups = db.statements.countUsers.get().count;
    const firstUse = db.sqlite.prepare(
      `SELECT COUNT(DISTINCT user_id) as count FROM analytics_events WHERE event = 'api_request' AND user_id IS NOT NULL`
    ).get().count;
    const paid = db.sqlite.prepare(
      'SELECT COUNT(*) as count FROM users_local WHERE has_payment_method = 1'
    ).get().count;

    res.json({
      success: true,
      data: {
        steps: [
          { name: 'Waitlist', count: waitlistTotal },
          { name: 'Signed Up', count: signups },
          { name: 'First Use', count: firstUse },
          { name: 'Paid', count: paid }
        ]
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /admin/waitlist — waitlist entries
router.get('/waitlist', (req, res) => {
  try {
    const entries = db.statements.listWaitlist.all();
    res.json({ success: true, data: entries });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
