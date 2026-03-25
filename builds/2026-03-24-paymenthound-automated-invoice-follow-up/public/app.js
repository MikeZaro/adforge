/**
 * PaymentHound - Frontend JavaScript
 */

const API_BASE = '/api';

// ============================================
// UTILITY FUNCTIONS
// ============================================

function formatCurrency(amount) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD'
  }).format(amount);
}

function formatDate(dateString) {
  const date = new Date(dateString);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
}

function showToast(message, type = 'success') {
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  document.body.appendChild(toast);
  
  setTimeout(() => {
    toast.remove();
  }, 3000);
}

// ============================================
// API FUNCTIONS
// ============================================

async function fetchInvoices() {
  try {
    const response = await fetch(`${API_BASE}/invoices`);
    if (!response.ok) throw new Error('Failed to fetch invoices');
    return await response.json();
  } catch (error) {
    console.error('Error fetching invoices:', error);
    showToast('Failed to load invoices', 'error');
    return { invoices: [], summary: { totalOutstanding: 0, overdueCount: 0, pendingCount: 0 } };
  }
}

async function createInvoice(data) {
  try {
    const response = await fetch(`${API_BASE}/invoices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    
    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to create invoice');
    }
    
    return await response.json();
  } catch (error) {
    console.error('Error creating invoice:', error);
    throw error;
  }
}

async function markInvoicePaid(id) {
  try {
    const response = await fetch(`${API_BASE}/invoices/${id}/paid`, {
      method: 'PATCH'
    });
    
    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to mark invoice as paid');
    }
    
    return await response.json();
  } catch (error) {
    console.error('Error marking invoice paid:', error);
    throw error;
  }
}

async function deleteInvoice(id) {
  try {
    const response = await fetch(`${API_BASE}/invoices/${id}`, {
      method: 'DELETE'
    });
    
    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to delete invoice');
    }
    
    return true;
  } catch (error) {
    console.error('Error deleting invoice:', error);
    throw error;
  }
}

async function fetchSettings() {
  try {
    const response = await fetch(`${API_BASE}/settings`);
    if (!response.ok) throw new Error('Failed to fetch settings');
    return await response.json();
  } catch (error) {
    console.error('Error fetching settings:', error);
    return { fromName: '', fromEmail: '' };
  }
}

async function updateSettings(data) {
  try {
    const response = await fetch(`${API_BASE}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    
    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to update settings');
    }
    
    return await response.json();
  } catch (error) {
    console.error('Error updating settings:', error);
    throw error;
  }
}

async function triggerReminders() {
  try {
    const response = await fetch(`${API_BASE}/reminders/trigger`, {
      method: 'POST'
    });
    
    if (!response.ok) throw new Error('Failed to trigger reminders');
    return await response.json();
  } catch (error) {
    console.error('Error triggering reminders:', error);
    throw error;
  }
}

// ============================================
// UI RENDERING
// ============================================

function renderInvoice(invoice, container) {
  const isPaid = invoice.status === 'paid';
  const isOverdue = invoice.status === 'overdue' || invoice.daysOverdue > 0;
  
  let statusClass = '';
  if (isPaid) statusClass = 'invoice-paid';
  else if (isOverdue) statusClass = 'invoice-overdue';
  
  const div = document.createElement('div');
  div.className = `invoice-item ${statusClass}`;
  div.dataset.id = invoice.id;
  
  let badges = '';
  if (isOverdue && !isPaid) {
    badges += `<span class="days-overdue">${invoice.daysOverdue} days overdue</span>`;
  }
  if (invoice.reminderCount > 0 && !isPaid) {
    badges += `<span class="reminder-badge">${invoice.reminderCount} reminder${invoice.reminderCount > 1 ? 's' : ''} sent</span>`;
  }
  
  let actions = '';
  if (!isPaid) {
    actions = `
      <button class="btn btn-success mark-paid-btn" data-id="${invoice.id}">Mark Paid</button>
      <button class="btn btn-danger delete-btn" data-id="${invoice.id}">Delete</button>
    `;
  } else {
    actions = `
      <button class="btn btn-danger delete-btn" data-id="${invoice.id}">Delete</button>
    `;
  }
  
  div.innerHTML = `
    <div class="invoice-info">
      <div class="invoice-client">${invoice.clientName}</div>
      <div class="invoice-details">
        ${invoice.invoiceNumber} • Due: ${formatDate(invoice.dueDate)} • ${invoice.clientEmail}
        ${badges}
      </div>
    </div>
    <div class="invoice-amount">${formatCurrency(invoice.amount)}</div>
    <div class="invoice-actions">
      ${actions}
    </div>
  `;
  
  container.appendChild(div);
}

function renderInvoices(data) {
  const { invoices, summary } = data;
  
  // Update summary stats
  document.getElementById('totalOutstanding').textContent = formatCurrency(summary.totalOutstanding);
  document.getElementById('overdueCount').textContent = summary.overdueCount;
  document.getElementById('pendingCount').textContent = summary.pendingCount;
  
  // Clear existing lists
  const pendingContainer = document.getElementById('pendingInvoices');
  const overdueContainer = document.getElementById('overdueInvoices');
  const paidContainer = document.getElementById('paidInvoices');
  
  pendingContainer.innerHTML = '';
  overdueContainer.innerHTML = '';
  paidContainer.innerHTML = '';
  
  // Sort invoices into categories
  const pending = invoices.filter(inv => inv.status === 'pending' && inv.daysOverdue === 0);
  const overdue = invoices.filter(inv => inv.status === 'overdue' || (inv.status === 'pending' && inv.daysOverdue > 0));
  const paid = invoices.filter(inv => inv.status === 'paid');
  
  // Render each category
  if (pending.length === 0) {
    pendingContainer.innerHTML = '<p class="empty-state">No pending invoices</p>';
  } else {
    pending.forEach(inv => renderInvoice(inv, pendingContainer));
  }
  
  if (overdue.length === 0) {
    overdueContainer.innerHTML = '<p class="empty-state">No overdue invoices</p>';
  } else {
    overdue.forEach(inv => renderInvoice(inv, overdueContainer));
  }
  
  if (paid.length === 0) {
    paidContainer.innerHTML = '<p class="empty-state">No paid invoices</p>';
  } else {
    paid.forEach(inv => renderInvoice(inv, paidContainer));
  }
}

// ============================================
// EVENT HANDLERS
// ============================================

async function handleInvoiceSubmit(e) {
  e.preventDefault();
  
  const form = e.target;
  const data = {
    clientName: form.clientName.value.trim(),
    clientEmail: form.clientEmail.value.trim(),
    invoiceNumber: form.invoiceNumber.value.trim(),
    amount: parseFloat(form.amount.value),
    dueDate: form.dueDate.value
  };
  
  try {
    await createInvoice(data);
    showToast('Invoice added successfully!');
    form.reset();
    // Refresh the invoice list
    const invoiceData = await fetchInvoices();
    renderInvoices(invoiceData);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function handleSettingsSubmit(e) {
  e.preventDefault();
  
  const form = e.target;
  const data = {
    fromName: form.fromName.value.trim(),
    fromEmail: form.fromEmail.value.trim()
  };
  
  try {
    await updateSettings(data);
    showToast('Settings saved!');
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function handleMarkPaid(id) {
  try {
    await markInvoicePaid(id);
    showToast('Invoice marked as paid!');
    const invoiceData = await fetchInvoices();
    renderInvoices(invoiceData);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function handleDelete(id) {
  if (!confirm('Are you sure you want to delete this invoice?')) return;
  
  try {
    await deleteInvoice(id);
    showToast('Invoice deleted');
    const invoiceData = await fetchInvoices();
    renderInvoices(invoiceData);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function handleTriggerReminders() {
  const statusEl = document.getElementById('reminderStatus');
  statusEl.textContent = 'Processing...';
  
  try {
    const result = await triggerReminders();
    statusEl.textContent = `Done! Processed ${result.processed}, sent ${result.emailsSent} emails`;
    showToast(`Processed ${result.processed} invoices, sent ${result.emailsSent} reminders`);
    
    // Refresh invoice list to show updated reminder counts
    const invoiceData = await fetchInvoices();
    renderInvoices(invoiceData);
  } catch (error) {
    statusEl.textContent = 'Error: ' + error.message;
    showToast('Failed to trigger reminders', 'error');
  }
}

// ============================================
// INITIALIZATION
// ============================================

async function init() {
  // Load invoices
  const invoiceData = await fetchInvoices();
  renderInvoices(invoiceData);
  
  // Load settings
  const settings = await fetchSettings();
  document.getElementById('fromName').value = settings.fromName || '';
  document.getElementById('fromEmail').value = settings.fromEmail || '';
  
  // Set default due date to today
  const today = new Date().toISOString().split('T')[0];
  document.getElementById('dueDate').value = today;
  
  // Set up form handlers
  document.getElementById('invoiceForm').addEventListener('submit', handleInvoiceSubmit);
  document.getElementById('settingsForm').addEventListener('submit', handleSettingsSubmit);
  
  // Set up trigger reminders button
  document.getElementById('triggerReminders').addEventListener('click', handleTriggerReminders);
  
  // Set up delegated event handlers for invoice actions
  document.addEventListener('click', (e) => {
    if (e.target.classList.contains('mark-paid-btn')) {
      handleMarkPaid(e.target.dataset.id);
    } else if (e.target.classList.contains('delete-btn')) {
      handleDelete(e.target.dataset.id);
    }
  });
}

// Start the app
document.addEventListener('DOMContentLoaded', init);
