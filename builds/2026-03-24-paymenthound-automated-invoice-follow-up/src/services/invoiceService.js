/**
 * Invoice Service - Business logic for invoice CRUD operations
 */

const crypto = require('crypto');
const db = require('../models/db');

/**
 * Calculate days overdue for an invoice
 */
function calculateDaysOverdue(dueDate) {
  const due = new Date(dueDate);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  due.setHours(0, 0, 0, 0);
  
  const diffTime = today - due;
  const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
  
  return Math.max(0, diffDays);
}

/**
 * Create a new invoice
 */
function createInvoice({ clientName, clientEmail, invoiceNumber, amount, dueDate }) {
  // Validate required fields
  if (!clientName || !clientEmail || !invoiceNumber || amount === undefined || !dueDate) {
    throw { status: 400, message: 'Missing required fields: clientName, clientEmail, invoiceNumber, amount, dueDate' };
  }

  // Validate email format
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(clientEmail)) {
    throw { status: 400, message: 'Invalid email format' };
  }

  // Validate amount
  if (typeof amount !== 'number' || amount <= 0) {
    throw { status: 400, message: 'Amount must be a positive number' };
  }

  // Validate date format (YYYY-MM-DD)
  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateRegex.test(dueDate)) {
    throw { status: 400, message: 'Due date must be in YYYY-MM-DD format' };
  }

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  db.invoiceStatements.create.run(
    id,
    clientName,
    clientEmail,
    invoiceNumber,
    amount,
    dueDate,
    createdAt
  );

  return {
    id,
    clientName,
    clientEmail,
    invoiceNumber,
    amount,
    dueDate,
    status: 'pending',
    reminderCount: 0,
    lastReminderSent: null,
    paidAt: null,
    createdAt
  };
}

/**
 * Get all invoices with computed fields
 */
function getAllInvoices(statusFilter = null) {
  let invoices;
  
  if (statusFilter && ['pending', 'overdue', 'paid'].includes(statusFilter)) {
    invoices = db.invoiceStatements.getByStatus.all(statusFilter);
  } else {
    invoices = db.invoiceStatements.getAll.all();
  }

  // Add computed fields
  invoices = invoices.map(invoice => ({
    ...invoice,
    daysOverdue: invoice.status !== 'paid' ? calculateDaysOverdue(invoice.dueDate) : 0
  }));

  // Calculate summary
  const nonPaidInvoices = invoices.filter(inv => inv.status !== 'paid');
  const summary = {
    totalOutstanding: nonPaidInvoices.reduce((sum, inv) => sum + inv.amount, 0),
    overdueCount: invoices.filter(inv => inv.status === 'overdue').length,
    pendingCount: invoices.filter(inv => inv.status === 'pending').length
  };

  return { invoices, summary };
}

/**
 * Get a single invoice by ID
 */
function getInvoiceById(id) {
  const invoice = db.invoiceStatements.getById.get(id);
  
  if (!invoice) {
    throw { status: 404, message: 'Invoice not found' };
  }

  return {
    ...invoice,
    daysOverdue: invoice.status !== 'paid' ? calculateDaysOverdue(invoice.dueDate) : 0
  };
}

/**
 * Get all overdue invoices (for reminder processing)
 */
function getOverdueInvoices() {
  const invoices = db.invoiceStatements.getOverdue.all();
  
  return invoices.map(invoice => ({
    ...invoice,
    daysOverdue: calculateDaysOverdue(invoice.dueDate)
  }));
}

/**
 * Mark an invoice as paid
 */
function markInvoicePaid(id) {
  const invoice = db.invoiceStatements.getById.get(id);
  
  if (!invoice) {
    throw { status: 404, message: 'Invoice not found' };
  }
  
  if (invoice.status === 'paid') {
    throw { status: 400, message: 'Invoice is already marked as paid' };
  }

  const paidAt = new Date().toISOString();
  db.invoiceStatements.markPaid.run(paidAt, id);

  return {
    id,
    status: 'paid',
    paidAt
  };
}

/**
 * Update invoice status (e.g., pending -> overdue)
 */
function updateInvoiceStatus(id, status) {
  const invoice = db.invoiceStatements.getById.get(id);
  
  if (!invoice) {
    throw { status: 404, message: 'Invoice not found' };
  }

  db.invoiceStatements.updateStatus.run(status, id);

  return { id, status };
}

/**
 * Update reminder count and timestamp
 */
function updateInvoiceReminder(id, reminderCount) {
  const lastReminderSent = new Date().toISOString();
  db.invoiceStatements.updateReminder.run(reminderCount, lastReminderSent, id);

  return { id, reminderCount, lastReminderSent };
}

/**
 * Delete an invoice
 */
function deleteInvoice(id) {
  const invoice = db.invoiceStatements.getById.get(id);
  
  if (!invoice) {
    throw { status: 404, message: 'Invoice not found' };
  }

  db.invoiceStatements.delete.run(id);

  return { deleted: true };
}

module.exports = {
  createInvoice,
  getAllInvoices,
  getInvoiceById,
  getOverdueInvoices,
  markInvoicePaid,
  updateInvoiceStatus,
  updateInvoiceReminder,
  deleteInvoice,
  calculateDaysOverdue
};
