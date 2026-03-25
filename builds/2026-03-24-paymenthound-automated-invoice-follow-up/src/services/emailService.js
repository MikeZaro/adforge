/**
 * Email Service - Resend API wrapper for sending reminder emails
 */

const { Resend } = require('resend');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../models/db');

// Initialize Resend client (will be null if no API key)
let resend = null;

function initializeResend() {
  if (process.env.RESEND_API_KEY && process.env.RESEND_API_KEY !== 're_xxxxxxxxx') {
    resend = new Resend(process.env.RESEND_API_KEY);
    console.log('✓ Resend email service initialized');
  } else {
    console.log('⚠ Resend API key not configured - emails will be simulated');
  }
}

/**
 * Load and populate email template
 */
function loadTemplate(templateName, data) {
  const templatePath = path.join(__dirname, '..', 'templates', `${templateName}.html`);
  
  let template = fs.readFileSync(templatePath, 'utf-8');
  
  // Replace all template variables
  Object.keys(data).forEach(key => {
    const regex = new RegExp(`{{${key}}}`, 'g');
    template = template.replace(regex, data[key]);
  });
  
  return template;
}

/**
 * Get email subject based on reminder type
 */
function getSubject(reminderType, invoiceNumber) {
  const subjects = {
    'day3': `Quick reminder about Invoice ${invoiceNumber}`,
    'day10': `Following up on Invoice ${invoiceNumber}`,
    'day20': `Invoice ${invoiceNumber} is now 20 days overdue`
  };
  
  return subjects[reminderType] || `Reminder about Invoice ${invoiceNumber}`;
}

/**
 * Format amount as currency
 */
function formatAmount(amount) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD'
  }).format(amount);
}

/**
 * Format date for display
 */
function formatDate(dateString) {
  const date = new Date(dateString);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
}

/**
 * Send a reminder email
 */
async function sendReminder(invoice, reminderType) {
  // Get settings for from address
  const settings = db.settingsStatements.get.get();
  
  // Prepare template data
  const templateData = {
    clientName: invoice.clientName,
    invoiceNumber: invoice.invoiceNumber,
    amount: formatAmount(invoice.amount),
    dueDate: formatDate(invoice.dueDate),
    fromName: settings.fromName
  };
  
  // Load the appropriate template
  const htmlContent = loadTemplate(`reminder-${reminderType}`, templateData);
  const subject = getSubject(reminderType, invoice.invoiceNumber);
  
  let resendId = null;
  let status = 'sent';
  
  try {
    if (resend) {
      // Send real email via Resend
      const response = await resend.emails.send({
        from: `${settings.fromName} <${settings.fromEmail}>`,
        to: invoice.clientEmail,
        subject: subject,
        html: htmlContent
      });
      
      resendId = response.data?.id || null;
      console.log(`✓ Email sent to ${invoice.clientEmail} (${reminderType})`);
    } else {
      // Simulate sending (log to console)
      console.log(`📧 [SIMULATED] Would send ${reminderType} reminder to ${invoice.clientEmail}`);
      console.log(`   Subject: ${subject}`);
      console.log(`   From: ${settings.fromName} <${settings.fromEmail}>`);
      resendId = `simulated-${Date.now()}`;
    }
  } catch (error) {
    console.error(`✗ Failed to send email to ${invoice.clientEmail}:`, error.message);
    status = 'failed';
  }
  
  // Log the email
  const logId = crypto.randomUUID();
  const sentAt = new Date().toISOString();
  
  db.emailLogStatements.create.run(
    logId,
    invoice.id,
    reminderType,
    sentAt,
    resendId,
    status
  );
  
  return {
    success: status === 'sent',
    logId,
    resendId,
    status
  };
}

/**
 * Get email logs for an invoice
 */
function getEmailLogs(invoiceId) {
  return db.emailLogStatements.getByInvoice.all(invoiceId);
}

module.exports = {
  initializeResend,
  sendReminder,
  getEmailLogs
};
