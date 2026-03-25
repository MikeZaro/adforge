/**
 * PaymentHound - Automated Invoice Follow-Up
 * Entry point: Express server with cron scheduling
 */

// Load environment variables first
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');

// Import modules
const { initializeSchema } = require('./models/db');
const { initializeResend } = require('./services/emailService');
const { startScheduler } = require('./services/reminderService');
const apiRoutes = require('./routes/api');

// Initialize Express app
const app = express();
const PORT = process.env.PORT || 3000;

// ============================================
// MIDDLEWARE
// ============================================

// Enable CORS for frontend
app.use(cors());

// Parse JSON request bodies
app.use(express.json());

// Serve static files from public directory
app.use(express.static(path.join(__dirname, '..', 'public')));

// ============================================
// ROUTES
// ============================================

// API routes
app.use('/api', apiRoutes);

// Serve index.html for root path
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// ============================================
// ERROR HANDLING
// ============================================

// 404 handler for unknown routes
app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// ============================================
// STARTUP
// ============================================

function startServer() {
  console.log('\n🐕 PaymentHound Starting...\n');
  
  // Initialize database schema
  initializeSchema();
  
  // Initialize Resend email service
  initializeResend();
  
  // Start the reminder scheduler
  startScheduler();
  
  // Start the HTTP server
  app.listen(PORT, () => {
    console.log(`\n🚀 PaymentHound running on http://localhost:${PORT}\n`);
    console.log('Ready to chase those invoices! 💰\n');
  });
}

// Start the server
startServer();

// Handle graceful shutdown
process.on('SIGINT', () => {
  console.log('\n👋 Shutting down PaymentHound...');
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\n👋 Shutting down PaymentHound...');
  process.exit(0);
});

// Catch unhandled errors
process.on('uncaughtException', (err) => {
  console.error('💥 Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('💥 Unhandled Rejection at:', promise, 'reason:', reason);
});
