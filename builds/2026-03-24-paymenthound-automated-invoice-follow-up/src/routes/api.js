/**
 * API Routes - All REST endpoints for PaymentHound
 */

const express = require('express');
const router = express.Router();
const invoiceService = require('../services/invoiceService');
const reminderService = require('../services/reminderService');
const db = require('../models/db');

// ============================================
// INVOICE ENDPOINTS
// ============================================

/**
 * POST /api/invoices - Create a new invoice
 */
router.post('/invoices', (req, res) => {
  try {
    const invoice = invoiceService.createInvoice(req.body);
    res.status(201).json(invoice);
  } catch (error) {
    const status = error.status || 500;
    res.status(status).json({ error: error.message || 'Internal server error' });
  }
});

/**
 * GET /api/invoices - Get all invoices with optional status filter
 */
router.get('/invoices', (req, res) => {
  try {
    const statusFilter = req.query.status || null;
    const result = invoiceService.getAllInvoices(statusFilter);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Internal server error' });
  }
});

/**
 * GET /api/invoices/:id - Get a single invoice by ID
 */
router.get('/invoices/:id', (req, res) => {
  try {
    const invoice = invoiceService.getInvoiceById(req.params.id);
    res.json(invoice);
  } catch (error) {
    const status = error.status || 500;
    res.status(status).json({ error: error.message || 'Internal server error' });
  }
});

/**
 * PATCH /api/invoices/:id/paid - Mark an invoice as paid
 */
router.patch('/invoices/:id/paid', (req, res) => {
  try {
    const result = invoiceService.markInvoicePaid(req.params.id);
    res.json(result);
  } catch (error) {
    const status = error.status || 500;
    res.status(status).json({ error: error.message || 'Internal server error' });
  }
});

/**
 * DELETE /api/invoices/:id - Delete an invoice
 */
router.delete('/invoices/:id', (req, res) => {
  try {
    invoiceService.deleteInvoice(req.params.id);
    res.status(204).send();
  } catch (error) {
    const status = error.status || 500;
    res.status(status).json({ error: error.message || 'Internal server error' });
  }
});

// ============================================
// SETTINGS ENDPOINTS
// ============================================

/**
 * GET /api/settings - Get email settings
 */
router.get('/settings', (req, res) => {
  try {
    const settings = db.settingsStatements.get.get();
    res.json({
      fromName: settings.fromName,
      fromEmail: settings.fromEmail
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Internal server error' });
  }
});

/**
 * PUT /api/settings - Update email settings
 */
router.put('/settings', (req, res) => {
  try {
    const { fromName, fromEmail } = req.body;
    
    // Validate required fields
    if (!fromName || !fromEmail) {
      return res.status(400).json({ error: 'fromName and fromEmail are required' });
    }
    
    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(fromEmail)) {
      return res.status(400).json({ error: 'Invalid email format' });
    }
    
    const updatedAt = new Date().toISOString();
    db.settingsStatements.update.run(fromName, fromEmail, updatedAt);
    
    res.json({
      fromName,
      fromEmail,
      updatedAt
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Internal server error' });
  }
});

// ============================================
// REMINDER ENDPOINTS
// ============================================

/**
 * POST /api/reminders/trigger - Manually trigger reminder processing (for testing)
 */
router.post('/reminders/trigger', async (req, res) => {
  try {
    const result = await reminderService.processOverdueInvoices();
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Internal server error' });
  }
});

module.exports = router;
