const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');

const execPromise = util.promisify(exec);

const { BASE_DIR } = require('../../shared/config');
const { walkDir } = require('../../shared/fsUtils');
const { parseSpecContract } = require('../../shared/specAcceptance');
const { createSubscriptionProduct } = require('../integrations/stripeService');
const { appendPricingHistory } = require('../pricing/pricingIntelligence');

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
}

function escapeJsSingleQuoted(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function slugToWords(slug) {
  return String(slug || '')
    .split('-')
    .filter(Boolean)
    .join(' ')
    .trim();
}

function sanitizeAnalyticsToken(value, fallback) {
  const cleaned = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .slice(0, 4)
    .join('_');
  return cleaned || fallback;
}

function parseSpecAnalyticsHints(specPath, slug, productName) {
  const fallbackName = sanitizeAnalyticsToken(productName || slugToWords(slug), 'core_action');
  const hints = {
    primaryFlow: `${slug}_primary_flow`,
    onboardingFlow: `${slug}_onboarding_flow`,
    monetizationFlow: `${slug}_monetization_flow`,
    coreFeature: `${slug}_${fallbackName}`,
    secondaryFeature: `${slug}_secondary_feature`
  };

  if (!specPath || !fs.existsSync(specPath)) return hints;

  try {
    const content = fs.readFileSync(specPath, 'utf8');
    const firstHowItWorks = content.match(/\*\*How it works:\*\*\s*(.+)/i);
    const featureBullets = Array.from(content.matchAll(/^- ([A-Z][^\n]{4,80})$/gm)).map((match) => match[1].trim());
    const actionButtons = Array.from(content.matchAll(/Click "([^"]+)"/g)).map((match) => match[1].trim());
    const routeActions = Array.from(content.matchAll(/\b(?:POST|GET|PUT|PATCH|DELETE)\s+(\/api\/[^\s`]+)/gi)).map((match) => match[1]);

    if (firstHowItWorks && firstHowItWorks[1]) {
      const flow = sanitizeAnalyticsToken(firstHowItWorks[1], 'primary_flow');
      hints.primaryFlow = `${slug}_${flow}`;
    }

    const strongestFeature = featureBullets[0] || actionButtons[0] || routeActions[0] || '';
    if (strongestFeature) {
      hints.coreFeature = `${slug}_${sanitizeAnalyticsToken(strongestFeature.replace(/^\/api\//, '').replace(/\//g, ' '), fallbackName)}`;
    }

    const nextFeature = featureBullets[1] || actionButtons[1] || routeActions[1] || '';
    if (nextFeature) {
      hints.secondaryFeature = `${slug}_${sanitizeAnalyticsToken(nextFeature.replace(/^\/api\//, '').replace(/\//g, ' '), 'secondary_feature')}`;
    }

    if (/sign up|create account|onboarding|first run/i.test(content)) {
      hints.onboardingFlow = `${slug}_${sanitizeAnalyticsToken('onboarding flow', 'onboarding_flow')}`;
    }
    if (/billing|subscription|checkout|upgrade|payment/i.test(content)) {
      hints.monetizationFlow = `${slug}_${sanitizeAnalyticsToken('subscription flow', 'monetization_flow')}`;
    }
  } catch (_) {}

  return hints;
}

function buildAnalyticsPlaceholderMap(slug, productName, specPath = '') {
  const safeSlug = String(slug || 'product').trim() || 'product';
  const hints = parseSpecAnalyticsHints(specPath, safeSlug, productName);

  return {
    '__AF_PRIMARY_FLOW__': hints.primaryFlow,
    '__AF_ONBOARDING_FLOW__': hints.onboardingFlow,
    '__AF_MONETIZATION_FLOW__': hints.monetizationFlow,
    '__AF_CORE_FEATURE__': hints.coreFeature,
    '__AF_SECONDARY_FEATURE__': hints.secondaryFeature,
    '__AF_AUTH_FEATURE__': `${safeSlug}_account_access`,
    '__AF_BILLING_FEATURE__': `${safeSlug}_subscription_flow`
  };
}

function applyScaffoldPlaceholders(buildDir, replacements) {
  const files = walkDir(buildDir, ['.html', '.js', '.css', '.json', '.md', '.example', '.env']);
  for (const file of files) {
    try {
      const original = fs.readFileSync(file, 'utf8');
      let next = original;
      for (const [token, value] of Object.entries(replacements)) {
        next = next.split(token).join(value);
      }
      if (next !== original) {
        fs.writeFileSync(file, next, 'utf8');
      }
    } catch (e) {
      console.warn(`[pipeline] Failed applying scaffold placeholders to ${file}: ${e.message}`);
    }
  }
}

function safeWriteJson(filePath, data) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function buildDeployVerificationArtifact({ today, slug, productName, liveUrl, specPath }) {
  const contract = parseSpecContract(specPath);
  const pages = (contract.pages || []).slice(0, 5);
  const endpoints = (contract.endpoints || []).slice(0, 8);
  const uxStates = (contract.uxStates || []).slice(0, 6);
  const authBilling = (contract.authBillingExpectations || []).slice(0, 6);
  const successCriteria = (contract.successCriteria || []).slice(0, 8);

  const lines = [
    `# Deploy Verification: ${productName || slug}`,
    '',
    '## Live URL',
    liveUrl || 'pending',
    '',
    '## Core Workflow Checks',
    ...(pages.length
      ? pages.map((page) => `- Visit ${page === '/' ? liveUrl : `${liveUrl}${page}`} and confirm the expected UI renders without a blank/error state`)
      : ['- Visit the main product page and confirm the primary workflow is usable']),
    ...(endpoints.length
      ? endpoints.map((endpoint) => `- Verify ${endpoint.method} ${endpoint.route} behaves correctly in the deployed environment`)
      : []),
    '',
    '## Auth Checks',
    ...(authBilling.length
      ? authBilling.map((item) => `- ${item}`)
      : ['- Verify guest and signed-in states behave correctly in the live product']),
    '',
    '## Billing Checks',
    ...(authBilling.filter((item) => /billing|checkout|upgrade|plan|payment/i.test(item)).length
      ? authBilling.filter((item) => /billing|checkout|upgrade|plan|payment/i.test(item)).map((item) => `- ${item}`)
      : ['- Verify checkout/upgrade entry points work and paid limits are explained clearly']),
    '',
    '## UX State Checks',
    ...(uxStates.length
      ? uxStates.map((state) => `- Confirm live support for: ${state}`)
      : ['- Confirm loading, empty, error, and success states are visible in the deployed app']),
    '',
    '## Analytics Checks',
    '- Trigger a core action and confirm analytics events are emitted in the deployed product',
    '- Verify auth and billing interactions still track expected events after deploy',
    '',
    '## Spec Success Criteria',
    ...(successCriteria.length ? successCriteria.map((item) => `- ${item}`) : ['- Verify the deployed product still satisfies the MVP success criteria']),
    ''
  ];

  const outputPath = path.join(BASE_DIR, 'builds', `${today}-${slug}`, 'DEPLOY-VERIFY.md');
  fs.writeFileSync(outputPath, lines.join('\n'), 'utf8');
  return {
    file: `builds/${today}-${slug}/DEPLOY-VERIFY.md`,
    preview: lines.slice(0, 14).join('\n')
  };
}

function buildDeployVerificationResultArtifact({ today, slug, productName, status, notes, checks, liveUrl }) {
  const normalizedStatus = status === 'passed' ? 'passed' : 'failed';
  const completedAt = new Date().toISOString();
  const safeChecks = Array.isArray(checks) ? checks.filter(Boolean) : [];
  const result = {
    productName: productName || slug,
    liveUrl: liveUrl || null,
    status: normalizedStatus,
    completedAt,
    checks: safeChecks,
    notes: String(notes || '').trim()
  };

  const outputPath = path.join(BASE_DIR, 'builds', `${today}-${slug}`, 'DEPLOY-VERIFY-RESULT.json');
  safeWriteJson(outputPath, result);
  return {
    file: `builds/${today}-${slug}/DEPLOY-VERIFY-RESULT.json`,
    ...result
  };
}

function buildDeployVerificationRunArtifact({ today, slug, productName, liveUrl, checks, evidence, summary }) {
  const run = {
    productName: productName || slug,
    liveUrl: liveUrl || null,
    ranAt: new Date().toISOString(),
    checks: Array.isArray(checks) ? checks.filter(Boolean) : [],
    evidence: Array.isArray(evidence) ? evidence.filter(Boolean) : [],
    summary: String(summary || '').trim()
  };
  const outputPath = path.join(BASE_DIR, 'builds', `${today}-${slug}`, 'DEPLOY-VERIFY-RUN.json');
  safeWriteJson(outputPath, run);
  return {
    file: `builds/${today}-${slug}/DEPLOY-VERIFY-RUN.json`,
    ...run
  };
}

function persistBillingMeta(today, slug, dayState, billingMeta) {
  if (!slug || !billingMeta) return;
  const priorBilling = dayState.billing || {};
  dayState.billing = {
    ...priorBilling,
    ...billingMeta,
    pricingHistory: appendPricingHistory(priorBilling, billingMeta),
    updatedAt: new Date().toISOString()
  };

  const targets = [
    path.join(BASE_DIR, 'builds', `${today}-${slug}`, 'BILLING-META.json'),
    path.join(BASE_DIR, 'products', `${today}-${slug}`, 'BILLING-META.json')
  ];

  for (const file of targets) {
    try {
      safeWriteJson(file, dayState.billing);
    } catch (e) {}
  }

  const deployMetaPath = path.join(BASE_DIR, 'builds', `${today}-${slug}`, 'DEPLOY-META.json');
  if (fs.existsSync(deployMetaPath)) {
    try {
      const deployMeta = JSON.parse(fs.readFileSync(deployMetaPath, 'utf8'));
      deployMeta.billing = {
        ...(deployMeta.billing || {}),
        ...dayState.billing
      };
      safeWriteJson(deployMetaPath, deployMeta);
    } catch (e) {}
  }
}

function inferMonthlyPriceFromBrief(today, slug) {
  const briefPath = path.join(BASE_DIR, 'products', `${today}-${slug}`, 'PRODUCT-BRIEF.md');
  if (!fs.existsSync(briefPath)) return 99;

  try {
    const content = fs.readFileSync(briefPath, 'utf8');
    const match = content.match(/\*\*Price Range:\*\*\s*\$?(\d+)(?:\s*[-â€“]\s*\$?(\d+))?/i);
    if (!match) return 99;
    const low = parseInt(match[1], 10);
    const high = match[2] ? parseInt(match[2], 10) : low;
    if (!Number.isFinite(low) || low <= 0) return 99;
    if (!Number.isFinite(high) || high <= low) return low;
    return low;
  } catch (e) {
    return 99;
  }
}

async function ensureBillingForProduct(today, slug, productName, dayState) {
  if (!slug) return dayState.billing || null;
  if (dayState.billing && dayState.billing.stripeProductId && dayState.billing.stripePriceId) {
    return dayState.billing;
  }

  const inferredPrice = inferMonthlyPriceFromBrief(today, slug);
  const description = `${productName} subscription created by the Mamba product factory.`;
  const created = await createSubscriptionProduct(
    productName,
    description,
    Math.round(inferredPrice * 100),
    { source: 'mamba-pipeline', productSlug: slug }
  );

  if (!created) return dayState.billing || null;

  const billingMeta = {
    slug,
    stripeProductId: created.product.id,
    stripePriceId: created.price.id,
    monthlyPrice: inferredPrice,
    currency: created.price.currency || 'usd',
    source: 'mamba-pipeline',
    createdAt: new Date().toISOString()
  };
  persistBillingMeta(today, slug, dayState, billingMeta);
  console.log(`[billing] Created Stripe billing for ${slug}: ${created.product.id} / ${created.price.id}`);
  return dayState.billing;
}

function snapshotBuildFiles(buildDir) {
  const snapshot = {};
  const walk = (dir, prefix = '') => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (['node_modules', '.git', 'package-lock.json', 'TEST-RESULTS.json'].includes(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, rel);
      else if (/\.(js|ts|jsx|tsx|json|html|css|env|md|txt|ya?ml)$/.test(entry.name)) {
        snapshot[rel] = fs.readFileSync(full, 'utf8');
      }
    }
  };
  walk(buildDir);
  return snapshot;
}

function restoreBuildSnapshot(buildDir, snapshot) {
  if (!snapshot) return;
  const expected = new Set(Object.keys(snapshot));

  const walk = (dir, prefix = '') => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (['node_modules', '.git', 'package-lock.json', 'TEST-RESULTS.json'].includes(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, rel);
        try {
          if (fs.readdirSync(full).length === 0) fs.rmdirSync(full);
        } catch (e) {}
      } else if (!expected.has(rel) && /\.(js|ts|jsx|tsx|json|html|css|env|md|txt|ya?ml)$/.test(entry.name)) {
        fs.unlinkSync(full);
      }
    }
  };

  walk(buildDir);

  for (const [rel, content] of Object.entries(snapshot)) {
    const full = path.join(buildDir, rel);
    ensureDir(path.dirname(full));
    fs.writeFileSync(full, content, 'utf8');
  }
}

function saveIterationSnapshot(buildDir, iter) {
  safeWriteJson(path.join(buildDir, '.mamba-iteration-snapshot.json'), {
    iteration: iter.iteration,
    capturedAt: new Date().toISOString(),
    files: snapshotBuildFiles(buildDir)
  });
}

function restoreIterationSnapshot(buildDir) {
  const file = path.join(buildDir, '.mamba-iteration-snapshot.json');
  if (!fs.existsSync(file)) return false;
  try {
    const snapshot = JSON.parse(fs.readFileSync(file, 'utf8'));
    restoreBuildSnapshot(buildDir, snapshot.files || {});
    return true;
  } catch (e) {
    return false;
  }
}

function getDeployReportPaths(buildDir) {
  return {
    report: path.join(buildDir, 'DEPLOY-REPORT.md'),
    meta: path.join(buildDir, 'DEPLOY-META.json')
  };
}

function writeDeployArtifacts(buildDir, productName, payload) {
  const { report, meta } = getDeployReportPaths(buildDir);
  const notes = (payload.notes || []).map((note) => `- ${note}`).join('\n');
  const billingSection = payload.billing ? `
## Billing
- Stripe product: ${payload.billing.stripeProductId || 'n/a'}
- Stripe price: ${payload.billing.stripePriceId || 'n/a'}
- Monthly price: ${payload.billing.monthlyPrice ? `$${payload.billing.monthlyPrice}/mo` : 'n/a'}
` : '';
  fs.writeFileSync(report, `# Deploy Report: ${productName}

## Platform
Render (Web Service)

## Live URL
${payload.liveUrl}

## GitHub Repo
${payload.githubRepo}

## Status
${payload.statusText}
${billingSection}

## Notes
${notes}
`, 'utf8');
  safeWriteJson(meta, payload);
}

async function runCommand(cmd, options = {}) {
  try {
    const result = await execPromise(cmd, options);
    return { ok: true, stdout: result.stdout || '', stderr: result.stderr || '' };
  } catch (e) {
    return { ok: false, stdout: e.stdout || '', stderr: e.stderr || '', error: e };
  }
}

module.exports = {
  applyScaffoldPlaceholders,
  buildAnalyticsPlaceholderMap,
  buildDeployVerificationResultArtifact,
  buildDeployVerificationRunArtifact,
  buildDeployVerificationArtifact,
  parseSpecAnalyticsHints,
  ensureBillingForProduct,
  ensureDir,
  escapeJsSingleQuoted,
  getDeployReportPaths,
  restoreIterationSnapshot,
  runCommand,
  saveIterationSnapshot,
  writeDeployArtifacts
};
