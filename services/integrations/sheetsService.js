const fs = require('fs');
const path = require('path');
let google;
try { google = require('googleapis').google; } catch (e) { google = null; }
const { CONFIG_DIR } = require('../../shared/config');
const { getEmailConfig } = require('./emailService');

let sheetsClient = null;

function colToLetter(col) {
  let letter = '';
  while (col >= 0) {
    letter = String.fromCharCode(65 + (col % 26)) + letter;
    col = Math.floor(col / 26) - 1;
  }
  return letter;
}

function initSheets() {
  if (!google) { console.log('[sheets] googleapis not installed — Sheets disabled'); return; }
  const credsPath = path.join(CONFIG_DIR, 'google-credentials.json');
  if (fs.existsSync(credsPath)) {
    try {
      const auth = new google.auth.GoogleAuth({
        keyFile: credsPath,
        scopes: ['https://www.googleapis.com/auth/spreadsheets']
      });
      sheetsClient = google.sheets({ version: 'v4', auth });
      console.log('[sheets] Google Sheets configured');
    } catch (e) {
      console.log('[sheets] Failed to init Google Sheets:', e.message);
    }
  } else {
    console.log('[sheets] No google-credentials.json found — Sheets disabled');
  }
}

async function appendToSheet(email, product, source) {
  if (!sheetsClient) { console.log('[sheets] Not initialized — skipping append'); return false; }
  const emailConfig = getEmailConfig();
  if (!emailConfig || !emailConfig.sheet_id || emailConfig.sheet_id.includes('YOUR_')) {
    console.log('[sheets] No sheet_id configured — skipping append');
    return false;
  }
  const sheetId = emailConfig.sheet_id;

  try {
    const headerRes = await sheetsClient.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: 'Sheet1!1:1'
    });

    const headers = (headerRes.data.values && headerRes.data.values[0]) || [];
    let colIndex = headers.indexOf(product);

    if (colIndex === -1) {
      colIndex = headers.length;
      const colLetter = colToLetter(colIndex);
      await sheetsClient.spreadsheets.values.update({
        spreadsheetId: sheetId,
        range: `Sheet1!${colLetter}1`,
        valueInputOption: 'USER_ENTERED',
        requestBody: { values: [[product]] }
      });
    }

    const colLetter = colToLetter(colIndex);

    const colRes = await sheetsClient.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: `Sheet1!${colLetter}:${colLetter}`
    });

    const colValues = (colRes.data.values || []).map(r => r[0]);
    const nextRow = colValues.length + 1;

    await sheetsClient.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `Sheet1!${colLetter}${nextRow}`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [[email]] }
    });

    console.log(`[sheets] Added ${email} to column ${colLetter} (${product}) row ${nextRow}`);
    return true;
  } catch (e) {
    console.error('[sheets] Failed to append:', e.message);
    return false;
  }
}

async function checkSheetsHealth() {
  const result = { configured: false, authenticated: false, readable: false, sheetId: null, headers: [], error: null };

  if (!sheetsClient) { result.error = 'Sheets client not initialized'; return result; }
  result.configured = true;

  const emailConfig = getEmailConfig();
  if (!emailConfig || !emailConfig.sheet_id) { result.error = 'No sheet_id in email-config.json'; return result; }
  result.sheetId = emailConfig.sheet_id;

  try {
    const res = await sheetsClient.spreadsheets.values.get({
      spreadsheetId: emailConfig.sheet_id,
      range: 'Sheet1!1:1'
    });
    result.authenticated = true;
    result.readable = true;
    result.headers = (res.data.values && res.data.values[0]) || [];
  } catch (e) {
    result.authenticated = !e.message.includes('403');
    result.error = e.message;
  }

  return result;
}

module.exports = { initSheets, appendToSheet, checkSheetsHealth };
