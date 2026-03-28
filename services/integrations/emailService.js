const fs = require('fs');
const path = require('path');
let nodemailer;
try { nodemailer = require('nodemailer'); } catch (e) { nodemailer = null; }
const { CONFIG_DIR, BASE_DIR } = require('../../shared/config');

let emailTransport = null;
let emailConfig = null;

function initEmail() {
  if (!nodemailer) { console.log('[email] nodemailer not installed — email disabled'); return; }
  const emailConfigPath = path.join(CONFIG_DIR, 'email-config.json');
  if (fs.existsSync(emailConfigPath)) {
    try {
      emailConfig = JSON.parse(fs.readFileSync(emailConfigPath, 'utf8'));
      if (emailConfig.defaults.smtp_user && !emailConfig.defaults.smtp_user.includes('YOUR_')) {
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
    } catch (e) {
      console.log('[email] Failed to load email config:', e.message);
    }
  } else {
    console.log('[email] No email-config.json found — email disabled');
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
    const html = String(body || '')
      .split('\n')
      .map(line => `<p>${line}</p>`)
      .join('');

    await emailTransport.sendMail({
      from: `"${fromName}" <${emailConfig.defaults.smtp_user}>`,
      replyTo: `"${fromName} Support" <${emailConfig.defaults.smtp_user.replace('@', `${replySuffix}@`)}>`,
      to,
      subject: subject || `Update from ${safeProduct}`,
      text: body || '',
      html
    });
    console.log(`[email] Lifecycle email sent to ${to} for ${safeProduct}`);
    return true;
  } catch (e) {
    console.error('[email] Lifecycle send failed:', e.message);
    return false;
  }
}

function getEmailConfig() { return emailConfig; }

module.exports = { initEmail, sendConfirmationEmail, sendLifecycleEmail, canSendEmail, getEmailConfig };
