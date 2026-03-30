const fs = require('fs');
const path = require('path');
const { CONFIG_DIR } = require('../../shared/config');
const { appendFeedback } = require('./feedbackStore');

let Imap;
try { Imap = require('imap'); } catch (e) { Imap = null; }

let emailConfig = null;

function loadConfig() {
  if (emailConfig) return emailConfig;
  const configPath = path.join(CONFIG_DIR, 'email-config.json');
  if (!fs.existsSync(configPath)) return null;
  try {
    emailConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return emailConfig;
  } catch (e) { return null; }
}

/**
 * Extract the reply body, stripping quoted text.
 */
function extractReplyBody(text) {
  const lines = text.split('\n');
  const replyLines = [];

  for (const line of lines) {
    // Stop at common quote markers
    if (/^On .+ wrote:$/i.test(line.trim())) break;
    if (/^-{3,}\s*Original Message/i.test(line.trim())) break;
    if (/^>{2,}/.test(line.trim())) break;
    if (/^From:.*@/.test(line.trim())) break;

    // Skip single-level quotes
    if (line.trim().startsWith('>')) continue;

    replyLines.push(line);
  }

  return replyLines.join('\n').trim();
}

/**
 * Extract slug from the To/Reply-To address (biztoolkitz+{slug}@gmail.com)
 */
function extractSlugFromAddress(address) {
  const match = address.match(/\+([^@]+)@/);
  return match ? match[1] : null;
}

/**
 * Auto-categorize feedback by keywords.
 */
function categorize(text) {
  const lower = text.toLowerCase();
  if (/\b(bug|broken|crash|error|fail|doesn't work|not working|issue)\b/.test(lower)) return 'bug';
  if (/\b(wish|would love|please add|feature|suggest|could you|can you add|it would be nice)\b/.test(lower)) return 'feature_request';
  if (/\b(confus|hard to|difficult|unclear|ux|ui|layout|design)\b/.test(lower)) return 'ux_issue';
  if (/\b(love|great|awesome|amazing|thank|perfect|excellent)\b/.test(lower)) return 'praise';
  return 'general';
}

/**
 * Check Gmail IMAP for new reply emails and ingest as feedback.
 */
async function checkForReplies() {
  if (!Imap) return;

  const config = loadConfig();
  if (!config || !config.defaults || !config.defaults.smtp_user || config.defaults.smtp_user.includes('YOUR_')) return;

  return new Promise((resolve, reject) => {
    const imap = new Imap({
      user: config.defaults.smtp_user,
      password: config.defaults.smtp_pass,
      host: 'imap.gmail.com',
      port: 993,
      tls: true,
      tlsOptions: { rejectUnauthorized: false },
      connTimeout: 10000,
      authTimeout: 10000
    });

    imap.once('error', (err) => {
      console.error('[email-reply] IMAP error:', err.message);
      resolve(); // Don't reject — this is non-critical
    });

    imap.once('ready', () => {
      imap.openBox('INBOX', false, (err, box) => {
        if (err) { imap.end(); return resolve(); }

        // Search for unseen replies to waitlist emails
        imap.search(['UNSEEN', ['SUBJECT', 'Re: You\'re on the']], (err, results) => {
          if (err || !results || results.length === 0) {
            imap.end();
            return resolve();
          }

          console.log(`[email-reply] Found ${results.length} new reply emails`);
          let processed = 0;

          const fetch = imap.fetch(results, { bodies: ['HEADER.FIELDS (FROM TO SUBJECT)', 'TEXT'], markSeen: true });

          fetch.on('message', (msg) => {
            let header = '';
            let body = '';

            msg.on('body', (stream, info) => {
              let data = '';
              stream.on('data', (chunk) => { data += chunk.toString('utf8'); });
              stream.on('end', () => {
                if (info.which.includes('HEADER')) header = data;
                else body = data;
              });
            });

            msg.once('end', () => {
              try {
                // Parse headers
                const fromMatch = header.match(/From:\s*(.+)/i);
                const toMatch = header.match(/To:\s*(.+)/i);
                const subjectMatch = header.match(/Subject:\s*(.+)/i);

                const from = fromMatch ? fromMatch[1].trim() : '';
                const to = toMatch ? toMatch[1].trim() : '';
                const subject = subjectMatch ? subjectMatch[1].trim() : '';

                // Extract slug from To address
                const slug = extractSlugFromAddress(to);
                if (!slug) return;

                // Extract reply body
                const replyText = extractReplyBody(body);
                if (!replyText || replyText.length < 3) return;

                // Extract sender email
                const emailMatch = from.match(/<([^>]+)>/) || from.match(/([^\s<]+@[^\s>]+)/);
                const senderEmail = emailMatch ? emailMatch[1] : from;

                // Save as feedback
                appendFeedback(slug, {
                  type: 'email_reply',
                  category: categorize(replyText),
                  content: {
                    message: replyText.slice(0, 5000),
                    subject: subject
                  },
                  source: {
                    email: senderEmail
                  }
                });

                // Track reply in email metrics for performance learning
                try {
                  const { trackEmailReply } = require('../integrations/emailService');
                  trackEmailReply(senderEmail);
                } catch (te) { /* non-critical */ }

                processed++;
                console.log(`[email-reply] Ingested reply from ${senderEmail} for ${slug}`);
              } catch (e) {
                console.error('[email-reply] Parse error:', e.message);
              }
            });
          });

          fetch.once('end', () => {
            if (processed > 0) console.log(`[email-reply] Processed ${processed} replies`);
            imap.end();
            resolve();
          });

          fetch.once('error', () => {
            imap.end();
            resolve();
          });
        });
      });
    });

    imap.connect();
  });
}

module.exports = { checkForReplies };
