const express = require('express');
const path = require('path');
const cors = require('cors');
require('dotenv').config();

const { initializeSchema } = require('./models/db');
const apiRoutes = require('./routes/api');
const adminRoutes = require('./routes/admin');
const waitlistRoutes = require('./routes/waitlist');
const authRouter = require('./auth-server');
const { analyticsMiddleware } = require('./middleware/analytics');

const app = express();
const port = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

// Analytics tracking (auto-tracks /api/* requests)
app.use(analyticsMiddleware);

// Auth routes (proxied to AdForge)
app.use(authRouter);

// API routes
app.use('/api', apiRoutes);
app.use('/api/waitlist', waitlistRoutes);

// Admin panel (protected by ADMIN_SECRET)
app.use('/admin', adminRoutes);

// Fallback: serve index.html for any non-API, non-admin route
app.get('*', (req, res) => {
  if (!req.path.startsWith('/api') && !req.path.startsWith('/admin')) {
    res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
  }
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err.message);
  res.status(500).json({ success: false, error: err.message || 'Internal server error' });
});

// Start server after DB is ready
async function start() {
  await initializeSchema();
  app.listen(port, () => {
    console.log(`Server running on http://localhost:${port}`);
  });
}

start().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
