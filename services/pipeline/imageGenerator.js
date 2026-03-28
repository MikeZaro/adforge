/**
 * Image Generator — Creates social media images from HTML templates.
 * Uses Puppeteer for HTML-to-PNG rendering. Gracefully skips if Puppeteer not installed.
 */

const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');

const TEMPLATES_DIR = path.join(BASE_DIR, 'templates', 'social-cards');

/**
 * Generate a social media image from an HTML template.
 * Returns the output file path, or null if Puppeteer is not available.
 */
async function generateSocialImage(templateName, placeholders, outputPath, dimensions) {
  let puppeteer;
  try {
    puppeteer = require('puppeteer');
  } catch (e) {
    console.log('[images] Puppeteer not installed — skipping image generation. Run: npm install puppeteer');
    return null;
  }

  const templatePath = path.join(TEMPLATES_DIR, templateName);
  if (!fs.existsSync(templatePath)) {
    console.log(`[images] Template not found: ${templateName}`);
    return null;
  }

  let html = fs.readFileSync(templatePath, 'utf8');
  for (const [key, value] of Object.entries(placeholders)) {
    html = html.split(key).join(value || '');
  }

  const width = (dimensions && dimensions.width) || 1200;
  const height = (dimensions && dimensions.height) || 628;

  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width, height });
    await page.setContent(html, { waitUntil: 'networkidle0' });

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    await page.screenshot({ path: outputPath, type: 'png' });
    console.log(`[images] Generated: ${outputPath}`);
    return outputPath;
  } finally {
    await browser.close();
  }
}

/**
 * Generate social images for a product based on its marketing plan and research.
 */
async function generateImagesForProduct(slug, date) {
  const productDir = path.join(BASE_DIR, 'products', `${date}-${slug}`);
  const imagesDir = path.join(productDir, 'content', 'images');

  // Read product brief for content
  const briefPath = path.join(productDir, 'PRODUCT-BRIEF.md');
  const marketingPath = path.join(productDir, 'MARKETING-PLAN.md');

  let productName = slug;
  let headline = '';
  let statNumber = '';
  let statLabel = '';
  let quote = '';
  let quoteSource = 'Industry research';
  const accent = '#6366f1';

  // Extract data from product brief
  if (fs.existsSync(briefPath)) {
    const brief = fs.readFileSync(briefPath, 'utf8');
    const nameMatch = brief.match(/# .*?:\s*(.+)/);
    if (nameMatch) productName = nameMatch[1].trim();
    const statMatch = brief.match(/(\d+%?)\s+(?:of\s+)?(.{10,60})/);
    if (statMatch) { statNumber = statMatch[1]; statLabel = statMatch[2]; }
    const quoteMatch = brief.match(/"([^"]{20,120})"/);
    if (quoteMatch) quote = quoteMatch[1];
  }

  if (fs.existsSync(marketingPath)) {
    const plan = fs.readFileSync(marketingPath, 'utf8');
    const headlineMatch = plan.match(/\*\*Headline:\*\*\s*(.+)/i);
    if (headlineMatch) headline = headlineMatch[1].trim();
    if (!quote) {
      const qMatch = plan.match(/"([^"]{20,120})"/);
      if (qMatch) quote = qMatch[1];
    }
  }

  const generated = [];

  // Generate quote card
  if (quote) {
    const out = await generateSocialImage('quote-card.html', {
      '__QUOTE_TEXT__': quote, '__QUOTE_SOURCE__': quoteSource,
      '__PRODUCT_NAME__': productName, '__ACCENT_COLOR__': accent
    }, path.join(imagesDir, 'quote-card.png'));
    if (out) generated.push(out);
  }

  // Generate stat card
  if (statNumber) {
    const out = await generateSocialImage('stat-card.html', {
      '__STAT_NUMBER__': statNumber, '__STAT_LABEL__': statLabel,
      '__CONTEXT_TEXT__': headline || `${productName} solves this.`,
      '__PRODUCT_NAME__': productName, '__ACCENT_COLOR__': accent
    }, path.join(imagesDir, 'stat-card.png'));
    if (out) generated.push(out);
  }

  // Generate feature card
  if (headline) {
    const out = await generateSocialImage('feature-card.html', {
      '__FEATURE_TITLE__': headline,
      '__FEATURE_DESC__': `Join the waitlist for early access to ${productName}.`,
      '__PRODUCT_NAME__': productName, '__ACCENT_COLOR__': accent
    }, path.join(imagesDir, 'feature-card.png'));
    if (out) generated.push(out);
  }

  if (generated.length > 0) {
    console.log(`[images] Generated ${generated.length} social images for ${slug}`);
  }

  return generated;
}

module.exports = { generateSocialImage, generateImagesForProduct };
