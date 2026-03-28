const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');

const execPromise = util.promisify(exec);

const { BASE_DIR } = require('../../shared/config');
const { walkDir } = require('../../shared/fsUtils');
const { createSubscriptionProduct } = require('../integrations/stripeService');

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
}

function escapeJsSingleQuoted(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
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

function persistBillingMeta(today, slug, dayState, billingMeta) {
  if (!slug || !billingMeta) return;
  dayState.billing = {
    ...(dayState.billing || {}),
    ...billingMeta,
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
  ensureBillingForProduct,
  ensureDir,
  escapeJsSingleQuoted,
  getDeployReportPaths,
  restoreIterationSnapshot,
  runCommand,
  saveIterationSnapshot,
  writeDeployArtifacts
};
