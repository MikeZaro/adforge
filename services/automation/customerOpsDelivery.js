const path = require('path');
const { CONFIG_DIR, BASE_DIR } = require('../../shared/config');
const { ensureDir, readJsonSafe, writeJson } = require('../../shared/fsUtils');
const { sendLifecycleEmail, canSendEmail } = require('../integrations/emailService');
const { resolveRecipientsForAction } = require('./customerOpsRecipients');

const OUTBOX_DIR = process.env.MAMBA_CUSTOMER_OPS_OUTBOX_DIR || path.join(BASE_DIR, 'automation', 'customer-ops-outbox');
const DELIVERY_CONFIG_PATH = process.env.MAMBA_LIFECYCLE_CONFIG_FILE || path.join(CONFIG_DIR, 'lifecycle-config.json');

function loadLifecycleDeliveryConfig() {
  const fileConfig = readJsonSafe(DELIVERY_CONFIG_PATH, {});
  return {
    emailEnabled: process.env.MAMBA_ENABLE_LIFECYCLE_EMAIL === '1' || fileConfig.emailEnabled === true,
    testRecipient: process.env.MAMBA_LIFECYCLE_TEST_RECIPIENT || fileConfig.testRecipient || '',
    mode: fileConfig.mode || 'outbox'
  };
}

function sanitizeName(value) {
  return String(value || 'task')
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}

async function resolveRecipients(task, config) {
  const action = task.action || {};
  const directRecipients = Array.isArray(action.recipients) ? action.recipients.filter(Boolean) : [];
  if (directRecipients.length) return directRecipients;
  const resolved = await resolveRecipientsForAction(action);
  if (resolved && Array.isArray(resolved.recipients) && resolved.recipients.length) {
    return resolved.recipients;
  }
  if (config.testRecipient) return [config.testRecipient];
  return [];
}

function buildOutboxEntry(task, recipients) {
  const action = task.action || {};
  return {
    id: task.id,
    createdAt: new Date().toISOString(),
    deliveryMode: 'outbox',
    recipients,
    product: {
      slug: action.slug || task.slug || null,
      name: action.productName || null
    },
    action: {
      type: action.type || task.type || null,
      audience: action.audience || null,
      title: action.title || task.title || null
    },
    draft: action.draft || null
  };
}

async function deliverCustomerOpsTask(task) {
  const config = loadLifecycleDeliveryConfig();
  const draft = (task.action && task.action.draft) || {};
  if (draft.channel === 'public_thread') {
    ensureDir(OUTBOX_DIR);
    const outboxPath = path.join(OUTBOX_DIR, `${sanitizeName(task.id)}.json`);
    writeJson(outboxPath, buildOutboxEntry(task, []));
    return {
      mode: 'public_thread',
      delivered: false,
      recipients: [],
      outboxPath,
      reason: 'public_reply_pack_ready',
      posted: false
    };
  }
  const recipients = await resolveRecipients(task, config);
  ensureDir(OUTBOX_DIR);

  const outboxPath = path.join(OUTBOX_DIR, `${sanitizeName(task.id)}.json`);
  writeJson(outboxPath, buildOutboxEntry(task, recipients));

  if (!config.emailEnabled || !canSendEmail() || !recipients.length) {
    return {
      mode: 'outbox',
      delivered: false,
      recipients,
      outboxPath,
      reason: !recipients.length ? 'no_recipients' : (!config.emailEnabled ? 'email_disabled' : 'email_unavailable')
    };
  }

  const results = [];
  for (const to of recipients) {
    const ok = await sendLifecycleEmail({
      to,
      subject: draft.subject,
      body: draft.body,
      productName: task.action && task.action.productName,
      replyTag: task.action && task.action.slug
    });
    results.push({ to, ok });
  }

  return {
    mode: 'email',
    delivered: results.some(result => result.ok),
    recipients,
    results,
    outboxPath
  };
}

module.exports = {
  loadLifecycleDeliveryConfig,
  deliverCustomerOpsTask
};
