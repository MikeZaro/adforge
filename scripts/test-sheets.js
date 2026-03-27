#!/usr/bin/env node
/**
 * Google Sheets Integration Test Script
 * Run: node scripts/test-sheets.js
 * Tests: credentials, auth, read, write
 */

const fs = require('fs');
const path = require('path');

const CONFIG_DIR = path.resolve(__dirname, '..', 'config');
const credsPath = path.join(CONFIG_DIR, 'google-credentials.json');
const emailConfigPath = path.join(CONFIG_DIR, 'email-config.json');

const results = [];
function log(step, status, msg) {
  const icon = status === 'PASS' ? '\u2705' : status === 'FAIL' ? '\u274c' : '\u2139\ufe0f';
  console.log(`${icon} [${step}] ${status}: ${msg}`);
  results.push({ step, status, msg });
}

async function run() {
  console.log('\n=== Google Sheets Integration Test ===\n');

  // Step 1: Check credentials file
  if (!fs.existsSync(credsPath)) {
    log('Credentials', 'FAIL', `Missing: ${credsPath}`);
    return printSummary();
  }
  let creds;
  try {
    creds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
  } catch (e) {
    log('Credentials', 'FAIL', `Invalid JSON: ${e.message}`);
    return printSummary();
  }
  if (!creds.client_email || !creds.private_key) {
    log('Credentials', 'FAIL', 'Missing client_email or private_key');
    return printSummary();
  }
  log('Credentials', 'PASS', `Service account: ${creds.client_email}`);

  // Step 1b: Check sheet_id config
  if (!fs.existsSync(emailConfigPath)) {
    log('Config', 'FAIL', `Missing: ${emailConfigPath}`);
    return printSummary();
  }
  const emailConfig = JSON.parse(fs.readFileSync(emailConfigPath, 'utf8'));
  if (!emailConfig.sheet_id || emailConfig.sheet_id.includes('YOUR_')) {
    log('Config', 'FAIL', 'No sheet_id configured in email-config.json');
    return printSummary();
  }
  log('Config', 'PASS', `Sheet ID: ${emailConfig.sheet_id}`);

  // Step 2: Check googleapis
  let google;
  try {
    google = require('googleapis').google;
  } catch (e1) {
    try {
      google = require(path.resolve(__dirname, '..', 'dashboard', 'node_modules', 'googleapis')).google;
    } catch (e2) {
      log('Dependency', 'FAIL', 'googleapis not installed. Run: cd dashboard && npm install googleapis');
      return printSummary();
    }
  }
  log('Dependency', 'PASS', 'googleapis loaded');

  // Step 3: Authenticate
  let sheetsClient;
  try {
    const auth = new google.auth.GoogleAuth({
      keyFile: credsPath,
      scopes: ['https://www.googleapis.com/auth/spreadsheets']
    });
    const client = await auth.getClient();
    sheetsClient = google.sheets({ version: 'v4', auth });
    log('Auth', 'PASS', 'Token acquired successfully');
  } catch (e) {
    log('Auth', 'FAIL', e.message);
    return printSummary();
  }

  // Step 4: Read test
  const sheetId = emailConfig.sheet_id;
  let headers = [];
  try {
    const res = await sheetsClient.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: 'Sheet1!1:1'
    });
    headers = (res.data.values && res.data.values[0]) || [];
    log('Read', 'PASS', `Headers found: [${headers.join(', ') || '(empty)'}]`);
  } catch (e) {
    if (e.message.includes('403') || e.code === 403) {
      log('Read', 'FAIL', `Permission denied. Share the sheet with: ${creds.client_email}`);
      console.log(`\n  \u27a1\ufe0f  Open the Google Sheet and click "Share"`);
      console.log(`     Add: ${creds.client_email}`);
      console.log(`     Role: Editor\n`);
    } else if (e.message.includes('404') || e.code === 404) {
      log('Read', 'FAIL', `Sheet not found. Check sheet_id in email-config.json`);
    } else {
      log('Read', 'FAIL', e.message);
    }
    return printSummary();
  }

  // Step 5: Write test
  const testProduct = `_TEST_${Date.now()}`;
  const testEmail = `test-${Date.now()}@sheets-test.local`;
  try {
    // Create test column header
    const colIndex = headers.length;
    const colLetter = colToLetter(colIndex);

    await sheetsClient.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `Sheet1!${colLetter}1`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [[testProduct]] }
    });

    // Write test email to row 2
    await sheetsClient.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `Sheet1!${colLetter}2`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [[testEmail]] }
    });

    // Read back the entire column to find our data (append may place it beyond row 3)
    const verify = await sheetsClient.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: `Sheet1!${colLetter}:${colLetter}`
    });
    const written = (verify.data.values || []).flat();

    if (written.includes(testProduct) && written.includes(testEmail)) {
      log('Write', 'PASS', `Wrote header "${testProduct}" + email "${testEmail}" to column ${colLetter}`);
    } else {
      log('Write', 'FAIL', `Write succeeded but read-back didn't match. Got: ${JSON.stringify(written)}`);
    }

    // Cleanup: clear the test column
    await sheetsClient.spreadsheets.values.clear({
      spreadsheetId: sheetId,
      range: `Sheet1!${colLetter}:${colLetter}`
    });
    console.log(`  \ud83e\uddf9 Cleaned up test column ${colLetter}`);

  } catch (e) {
    log('Write', 'FAIL', e.message);
  }

  printSummary();
}

function colToLetter(col) {
  let letter = '';
  while (col >= 0) {
    letter = String.fromCharCode(65 + (col % 26)) + letter;
    col = Math.floor(col / 26) - 1;
  }
  return letter;
}

function printSummary() {
  console.log('\n=== Summary ===');
  const passed = results.filter(r => r.status === 'PASS').length;
  const failed = results.filter(r => r.status === 'FAIL').length;
  console.log(`${passed} passed, ${failed} failed out of ${results.length} checks`);
  if (failed === 0) {
    console.log('\n\u2705 Google Sheets integration is working!\n');
  } else {
    console.log('\n\u274c Fix the issues above and re-run this script.\n');
  }
  process.exit(failed > 0 ? 1 : 0);
}

run().catch(e => {
  console.error('Unexpected error:', e);
  process.exit(1);
});
