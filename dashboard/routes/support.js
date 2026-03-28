const express = require('express');
const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { ensureDir, readJsonSafe, writeJson } = require('../../shared/fsUtils');
const { buildCompanySupportContext } = require('../../services/support/supportContext');
const {
  isValidSlug,
  isValidEmail,
  sanitizeText,
  createMemoryRateLimiter,
  buildPublicCors
} = require('../../shared/publicRouteSecurity');

const router = express.Router();
const SUPPORT_DIR = path.join(BASE_DIR, 'dashboard', 'support');

let spawnAgent = null;

function init(services) {
  spawnAgent = services.spawnAgent;
}

const cors = buildPublicCors('MAMBA_PUBLIC_SUPPORT_ORIGINS');
const supportRateLimit = createMemoryRateLimiter({ windowMs: 60 * 1000, maxHits: 10 });

router.use('/api/support', cors);

function getRequestPaths(id) {
  ensureDir(SUPPORT_DIR);
  return {
    meta: path.join(SUPPORT_DIR, `${id}.json`),
    answer: path.join(SUPPORT_DIR, `${id}.answer.md`),
    log: path.join(BASE_DIR, 'dashboard', 'tasks', `support-${id}.log`)
  };
}

function detectStatus(meta, logPath, answerPath) {
  if (fs.existsSync(answerPath)) return 'answered';
  if (meta.status === 'failed') return 'failed';
  if (!fs.existsSync(logPath)) return meta.status || 'queued';

  const log = fs.readFileSync(logPath, 'utf8');
  if (log.includes('EXIT_CODE=0')) return fs.existsSync(answerPath) ? 'answered' : 'completed';
  if (log.includes('EXIT_CODE=')) return 'failed';
  return 'running';
}

router.post('/api/support/ask', express.json({ limit: '25kb' }), supportRateLimit, async (req, res) => {
  try {
    const { question, slug, customerEmail, page, customerName } = req.body || {};
    if (!question || typeof question !== 'string' || !question.trim()) {
      return res.status(400).json({ error: 'question is required' });
    }
    if (slug && !isValidSlug(slug)) {
      return res.status(400).json({ error: 'invalid slug' });
    }
    if (customerEmail && !isValidEmail(customerEmail)) {
      return res.status(400).json({ error: 'invalid customer email' });
    }
    if (!spawnAgent) {
      return res.status(500).json({ error: 'support agent service unavailable' });
    }

    const id = `${Date.now()}`;
    const paths = getRequestPaths(id);
    const context = buildCompanySupportContext(slug || null);

    const meta = {
      id,
      slug: context.slug,
      productName: context.productName,
      question: sanitizeText(question, 4000),
      customerEmail: customerEmail ? sanitizeText(customerEmail, 254) : null,
      customerName: customerName ? sanitizeText(customerName, 120) : null,
      page: page ? sanitizeText(page, 500) : null,
      createdAt: new Date().toISOString(),
      status: 'queued',
      label: `support-${id}`
    };
    writeJson(paths.meta, meta);

    const taskPrompt = `You are the Customer Support Agent for the Mamba product factory.

Your job is to answer a real customer question using the company and product context below.

## Rules
- Be truthful. Do not invent features, pricing, integrations, or guarantees.
- If the answer is uncertain, say that clearly and offer the next best action.
- Prefer concise, reassuring answers.
- If clarification is required, ask at most 2 short follow-up questions.
- If the product is pre-launch or waitlist-only, say that directly.
- End with a helpful next step.

## Customer
- Name: ${sanitizeText(customerName || 'unknown', 120)}
- Email: ${sanitizeText(customerEmail || 'unknown', 254)}
- Page: ${sanitizeText(page || 'unknown', 500)}

## Customer Question
${sanitizeText(question.trim(), 4000)}

## Company Context
${context.companyContext}

## Selected Product Context
${context.productContext || 'No specific product context available.'}

## Output
Write the final customer-facing answer to this file:
${paths.answer.replace(/\\/g, '/')}

The file should contain only the final answer in markdown, ready to send.
`;

    await spawnAgent(`support-${id}`, 'claude-haiku-4-5', 900, taskPrompt, null, 'low');

    meta.status = 'running';
    writeJson(paths.meta, meta);
    res.json({
      queued: true,
      id,
      slug: context.slug,
      productName: context.productName,
      status: meta.status
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/api/support/:id', (req, res) => {
  try {
    const paths = getRequestPaths(req.params.id);
    const meta = readJsonSafe(paths.meta, null);
    if (!meta) return res.status(404).json({ error: 'support request not found' });

    const answer = fs.existsSync(paths.answer) ? fs.readFileSync(paths.answer, 'utf8') : null;
    const status = detectStatus(meta, paths.log, paths.answer);
    meta.status = status;
    writeJson(paths.meta, meta);

    res.json({
      ...meta,
      answered: !!answer,
      answer
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/api/support', (req, res) => {
  try {
    ensureDir(SUPPORT_DIR);
    const items = fs.readdirSync(SUPPORT_DIR)
      .filter(name => name.endsWith('.json'))
      .map(name => readJsonSafe(path.join(SUPPORT_DIR, name), null))
      .filter(Boolean)
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    res.json({ requests: items.slice(0, 50) });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/api/support/widget-snippet/:slug', (req, res) => {
  try {
    const { slug } = req.params;
    const dashboardUrl = (req.query.dashboardUrl || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const context = buildCompanySupportContext(slug);
    const snippet = [
      '<script>',
      '  window.__MAMBA_SUPPORT = {',
      `    slug: '${(context.slug || slug).replace(/'/g, "\\'")}',`,
      `    productName: '${(context.productName || slug).replace(/'/g, "\\'")}',`,
      `    dashboardUrl: '${dashboardUrl.replace(/'/g, "\\'")}'`,
      '  };',
      '</script>',
      `<script src="${dashboardUrl}/static/support-widget.js" defer></script>`
    ].join('\n');

    res.type('text/plain').send(snippet);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
module.exports.init = init;
