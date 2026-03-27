#!/usr/bin/env node
/**
 * Retrofit existing landing pages with tracking snippet.
 * Run once: node scripts/retrofit-landing-tracking.js
 */

const fs = require('fs');
const path = require('path');

const BASE_DIR = path.join(__dirname, '..');
const PRODUCTS_DIR = path.join(BASE_DIR, 'products');
const SNIPPET_PATH = path.join(BASE_DIR, 'templates', 'landing-tracking-snippet.html');
const DASHBOARD_URL = process.env.MAMBA_DASHBOARD_URL || 'http://localhost:3000';

if (!fs.existsSync(SNIPPET_PATH)) {
  console.error('Snippet template not found at:', SNIPPET_PATH);
  process.exit(1);
}

const snippetTemplate = fs.readFileSync(SNIPPET_PATH, 'utf8');

let injected = 0;
let skipped = 0;

const productDirs = fs.readdirSync(PRODUCTS_DIR, { withFileTypes: true })
  .filter(d => d.isDirectory() && d.name.match(/^\d{4}-\d{2}-\d{2}/));

for (const dir of productDirs) {
  const landingDir = path.join(PRODUCTS_DIR, dir.name, 'landing');
  if (!fs.existsSync(landingDir)) continue;

  // Extract slug from directory name (date-slug format)
  const slug = dir.name.replace(/^\d{4}-\d{2}-\d{2}-/, '');
  const snippet = snippetTemplate
    .replace(/__SLUG__/g, slug)
    .replace(/__DASHBOARD_URL__/g, DASHBOARD_URL);

  for (const file of ['index.html', 'thank-you.html']) {
    const filePath = path.join(landingDir, file);
    if (!fs.existsSync(filePath)) continue;

    let html = fs.readFileSync(filePath, 'utf8');
    if (html.includes('__MAMBA_LANDING')) {
      console.log(`  SKIP ${dir.name}/${file} (already has tracking)`);
      skipped++;
      continue;
    }

    if (html.includes('</body>')) {
      html = html.replace('</body>', snippet + '\n</body>');
    } else {
      html += '\n' + snippet;
    }
    fs.writeFileSync(filePath, html, 'utf8');
    console.log(`  INJECT ${dir.name}/${file}`);
    injected++;
  }
}

console.log(`\nDone. Injected: ${injected}, Skipped: ${skipped}`);
