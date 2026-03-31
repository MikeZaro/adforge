const fs = require('fs');
const path = require('path');
let nodemailer;
try { nodemailer = require('nodemailer'); } catch (e) { nodemailer = null; }
const { CONFIG_DIR, BASE_DIR } = require('../../shared/config');

let emailTransport = null;
let emailConfig = null;

function initEmail() {
  // Always load config (needed for GitHub/Render/Stripe keys, not just email)
  const emailConfigPath = path.join(CONFIG_DIR, 'email-config.json');
  if (fs.existsSync(emailConfigPath)) {
    try {
      emailConfig = JSON.parse(fs.readFileSync(emailConfigPath, 'utf8'));
    } catch (e) {
      console.log('[email] Failed to load email config:', e.message);
    }
  } else {
    console.log('[email] No email-config.json found');
  }

  // Set up email transport if nodemailer is available
  if (!nodemailer) {
    console.log('[email] nodemailer not installed — email disabled');
    return;
  }

  if (emailConfig && emailConfig.defaults && emailConfig.defaults.smtp_user && !emailConfig.defaults.smtp_user.includes('YOUR_')) {
    emailTransport = nodemailer.createTransport({
      host: emailConfig.defaults.smtp_host,
      port: emailConfig.defaults.smtp_port,
      secure: false,
      auth: {
        user: emailConfig.defaults.smtp_user,
        pass: emailConfig.defaults.smtp_pass
      },
      tls: { rejectUnauthorized: false }
    });
    console.log(`[email] Gmail SMTP configured: ${emailConfig.defaults.smtp_user}`);
  } else {
    console.log('[email] Gmail not configured — skipping email sends');
  }
}

async function sendConfirmationEmail(email, productName) {
  if (!emailTransport) return false;
  try {
    const templatePath = path.join(BASE_DIR, 'templates', 'waitlist-confirmation.html');
    let html = fs.readFileSync(templatePath, 'utf8');
    html = html.replace(/\{\{PRODUCT_NAME\}\}/g, productName);
    html = html.replace(/\{\{EMAIL\}\}/g, email);
    html = html.replace(/\{\{PRODUCT_EMOJI\}\}/g, '🚀');

    const fromName = (emailConfig.products && emailConfig.products[productName.toLowerCase()])
      ? emailConfig.products[productName.toLowerCase()].from_name
      : productName;

    const slug = productName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+$/, '');

    await emailTransport.sendMail({
      from: `"${fromName}" <${emailConfig.defaults.smtp_user}>`,
      replyTo: `"${fromName} Feedback" <${emailConfig.defaults.smtp_user.replace('@', `+${slug}@`)}>`,
      to: email,
      subject: `You're on the ${productName} waitlist!`,
      html: html
    });
    console.log(`[email] Confirmation sent to ${email} for ${productName}`);
    return true;
  } catch (e) {
    console.error('[email] Failed to send:', e.message);
    return false;
  }
}

function canSendEmail() {
  return !!emailTransport;
}

async function sendLifecycleEmail({ to, subject, body, productName, replyTag }) {
  if (!emailTransport || !to) return false;
  try {
    const safeProduct = productName || 'Mamba';
    const fromName = safeProduct;
    const replySuffix = replyTag ? `+${replyTag}` : '';

    // If body already contains HTML tags, use it as-is. Otherwise wrap in <p> tags.
    const isHtml = String(body || '').includes('<') && String(body || '').includes('>');
    const html = isHtml ? body : String(body || '').split('\n').map(line => `<p>${line}</p>`).join('');
    const text = isHtml ? String(body || '').replace(/<[^>]+>/g, '') : body || '';

    await emailTransport.sendMail({
      from: `"${fromName}" <${emailConfig.defaults.smtp_user}>`,
      replyTo: `"${fromName} Support" <${emailConfig.defaults.smtp_user.replace('@', `${replySuffix}@`)}>`,
      to,
      subject: subject || `Update from ${safeProduct}`,
      text,
      html
    });
    console.log(`[email] Lifecycle email sent to ${to} for ${safeProduct}`);

    // Track email send for analytics
    try { trackEmailSend(to, subject, safeProduct); } catch (te) { /* non-critical */ }

    return true;
  } catch (e) {
    console.error('[email] Lifecycle send failed:', e.message);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Email Performance Tracking
// ---------------------------------------------------------------------------

const EMAIL_METRICS_PATH = path.join(BASE_DIR, 'knowledge', 'email-metrics.json');

function loadEmailMetrics() {
  try { if (fs.existsSync(EMAIL_METRICS_PATH)) return JSON.parse(fs.readFileSync(EMAIL_METRICS_PATH, 'utf8')); } catch (e) { /* ignore */ }
  return { sends: [], performance: {}, updatedAt: null };
}

function saveEmailMetrics(metrics) {
  metrics.updatedAt = new Date().toISOString();
  try { fs.writeFileSync(EMAIL_METRICS_PATH, JSON.stringify(metrics, null, 2), 'utf8'); } catch (e) { /* ignore */ }
}

function trackEmailSend(to, subject, productName) {
  const metrics = loadEmailMetrics();
  metrics.sends.push({
    to,
    subject,
    product: productName,
    sentAt: new Date().toISOString(),
    replied: false,
    clicked: false
  });
  // Keep last 500 sends
  if (metrics.sends.length > 500) metrics.sends = metrics.sends.slice(-500);
  saveEmailMetrics(metrics);
}

/**
 * Record that a user replied to an email (called from email reply processor).
 */
function trackEmailReply(email) {
  const metrics = loadEmailMetrics();
  const recent = metrics.sends.filter(s => s.to === email).reverse();
  if (recent.length > 0 && !recent[0].replied) {
    recent[0].replied = true;
    recent[0].repliedAt = new Date().toISOString();
    saveEmailMetrics(metrics);
  }
}

/**
 * Get email performance intelligence for agent prompts.
 * Analyzes which subject lines and drip steps get replies.
 */
function getEmailIntelligence() {
  const metrics = loadEmailMetrics();
  if (metrics.sends.length < 5) return '';

  const total = metrics.sends.length;
  const replies = metrics.sends.filter(s => s.replied).length;
  const replyRate = ((replies / total) * 100).toFixed(1);

  // Find best-performing subject patterns
  const subjectPerf = {};
  for (const send of metrics.sends) {
    // Normalize subject to pattern (strip product names, numbers)
    const pattern = (send.subject || '').replace(/[A-Z][a-zA-Z]+(?:[\s-][A-Z][a-zA-Z]+)*/g, '[Product]').replace(/\d+/g, 'N');
    if (!subjectPerf[pattern]) subjectPerf[pattern] = { sent: 0, replied: 0 };
    subjectPerf[pattern].sent++;
    if (send.replied) subjectPerf[pattern].replied++;
  }

  const bestSubjects = Object.entries(subjectPerf)
    .filter(([, v]) => v.sent >= 3)
    .map(([pattern, v]) => ({ pattern, rate: v.replied / v.sent, sent: v.sent }))
    .sort((a, b) => b.rate - a.rate)
    .slice(0, 3);

  let intel = `EMAIL PERFORMANCE (${total} sent, ${replyRate}% reply rate):\n`;
  if (bestSubjects.length > 0) {
    intel += 'Best subject patterns:\n';
    for (const s of bestSubjects) {
      intel += `- "${s.pattern}" — ${(s.rate * 100).toFixed(0)}% reply rate (${s.sent} sent)\n`;
    }
  }

  // Per-product performance
  const byProduct = {};
  for (const send of metrics.sends) {
    const p = send.product || 'unknown';
    if (!byProduct[p]) byProduct[p] = { sent: 0, replied: 0 };
    byProduct[p].sent++;
    if (send.replied) byProduct[p].replied++;
  }

  const products = Object.entries(byProduct).filter(([, v]) => v.sent >= 2);
  if (products.length > 0) {
    intel += 'By product:\n';
    for (const [name, v] of products) {
      intel += `- ${name}: ${v.replied}/${v.sent} replies (${((v.replied / v.sent) * 100).toFixed(0)}%)\n`;
    }
  }

  return intel;
}

function getEmailConfig() { return emailConfig; }

module.exports = { initEmail, sendConfirmationEmail, sendLifecycleEmail, canSendEmail, getEmailConfig, trackEmailReply, getEmailIntelligence, loadEmailMetrics };
