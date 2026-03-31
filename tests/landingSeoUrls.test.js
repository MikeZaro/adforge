const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { BASE_DIR } = require('../shared/config');
const { injectSEODefaults } = require('../services/pipeline/stepHandlers');

function runLandingSeoUrlsTest() {
  const productDir = path.join(BASE_DIR, 'products', '2099-01-15-seo-url-test');
  const landingDir = path.join(productDir, 'landing');
  const indexPath = path.join(landingDir, 'index.html');
  const liveUrl = 'https://seo-url-test.onrender.com';

  try {
    fs.mkdirSync(landingDir, { recursive: true });
    fs.writeFileSync(indexPath, `<!DOCTYPE html>
<html>
<head>
  <title>SEO URL Test</title>
  <meta name="description" content="A deployed landing page should not keep localhost OG URLs.">
  <meta property="og:url" content="http://localhost:3000/products/2099-01-15-seo-url-test/landing/index.html">
  <link rel="canonical" href="http://localhost:3000/products/2099-01-15-seo-url-test/landing/index.html">
</head>
<body></body>
</html>`, 'utf8');

    injectSEODefaults(landingDir, 'seo-url-test', 'SEO URL Test', liveUrl);

    const html = fs.readFileSync(indexPath, 'utf8');
    assert.match(html, /<meta property="og:url" content="https:\/\/seo-url-test\.onrender\.com">/i);
    assert.match(html, /<link rel="canonical" href="https:\/\/seo-url-test\.onrender\.com">/i);
    assert.doesNotMatch(html, /localhost:3000/);
  } finally {
    if (fs.existsSync(productDir)) fs.rmSync(productDir, { recursive: true, force: true });
  }
}

function runLandingSeoNoPublicUrlTest() {
  const productDir = path.join(BASE_DIR, 'products', '2099-01-16-seo-url-pending-test');
  const landingDir = path.join(productDir, 'landing');
  const indexPath = path.join(landingDir, 'index.html');

  try {
    fs.mkdirSync(landingDir, { recursive: true });
    fs.writeFileSync(indexPath, `<!DOCTYPE html>
<html>
<head>
  <title>SEO Pending Test</title>
  <meta name="description" content="Pending public URL should not emit localhost SEO tags.">
  <meta property="og:url" content="http://localhost:3000/products/2099-01-16-seo-url-pending-test/landing/index.html">
  <link rel="canonical" href="http://localhost:3000/products/2099-01-16-seo-url-pending-test/landing/index.html">
</head>
<body></body>
</html>`, 'utf8');

    injectSEODefaults(landingDir, 'seo-url-pending-test', 'SEO Pending Test');

    const html = fs.readFileSync(indexPath, 'utf8');
    assert.doesNotMatch(html, /localhost:3000/);
    assert.doesNotMatch(html, /property="og:url"/i);
    assert.doesNotMatch(html, /rel="canonical"/i);
  } finally {
    if (fs.existsSync(productDir)) fs.rmSync(productDir, { recursive: true, force: true });
  }
}

module.exports = {
  runLandingSeoUrlsTest,
  runLandingSeoNoPublicUrlTest
};
