/**
 * Reminder Service - Handles scheduling and processing of invoice reminders
 */

const cron = require('node-cron');
const invoiceService = require('./invoiceService');
const emailService = require('./emailService');

/**
 * Determine which reminder type to send based on days overdue and reminder count
 */
function determineReminderType(daysOverdue, reminderCount) {
  // Day 20+: Send third reminder if not already sent
  if (daysOverdue >= 20 && reminderCount < 3) {
    return 'day20';
  }
  // Day 10+: Send second reminder if not already sent
  if (daysOverdue >= 10 && reminderCount < 2) {
    return 'day10';
  }
  // Day 3+: Send first reminder if not already sent
  if (daysOverdue >= 3 && reminderCount < 1) {
    return 'day3';
  }
  
  return null; // No reminder needed
}

/**
 * Process all overdue invoices and send appropriate reminders
 */
async function processOverdueInvoices() {
  console.log('\n🔍 Processing overdue invoices...');
  
  const overdueInvoices = invoiceService.getOverdueInvoices();
  
  const results = {
    processed: overdueInvoices.length,
    emailsSent: 0,
    errors: []
  };
  
  for (const invoice of overdueInvoices) {
    try {
      // Update status to overdue if still pending
      if (invoice.status === 'pending') {
        invoiceService.updateInvoiceStatus(invoice.id, 'overdue');
        console.log(`  → Invoice ${invoice.invoiceNumber} marked as overdue`);
      }
      
      // Determine which reminder to send
      const reminderType = determineReminderType(invoice.daysOverdue, invoice.reminderCount);
      
      if (reminderType) {
        console.log(`  → Sending ${reminderType} reminder for ${invoice.invoiceNumber} (${invoice.daysOverdue} days overdue)`);
        
        // Send the email
        const emailResult = await emailService.sendReminder(invoice, reminderType);
        
        if (emailResult.success) {
          // Update invoice reminder count
          invoiceService.updateInvoiceReminder(invoice.id, invoice.reminderCount + 1);
          results.emailsSent++;
        } else {
          results.errors.push({
            invoiceId: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            error: 'Email send failed'
          });
        }
      } else {
        console.log(`  → No reminder needed for ${invoice.invoiceNumber} (count: ${invoice.reminderCount})`);
      }
    } catch (error) {
      console.error(`  ✗ Error processing invoice ${invoice.invoiceNumber}:`, error.message);
      results.errors.push({
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        error: error.message
      });
    }
  }
  
  console.log(`\n✓ Reminder processing complete: ${results.emailsSent} emails sent, ${results.errors.length} errors\n`);
  
  return results;
}

/**
 * Start the cron job for daily reminder processing
 * Runs at 9 AM every day
 */
function startScheduler() {
  // Run every day at 9:00 AM
  cron.schedule('0 9 * * *', async () => {
    console.log('\n⏰ [CRON] Daily reminder check triggered at', new Date().toISOString());
    await processOverdueInvoices();
  });
  
  console.log('✓ Reminder scheduler started (runs daily at 9:00 AM)');
}

module.exports = {
  processOverdueInvoices,
  startScheduler,
  determineReminderType
};
