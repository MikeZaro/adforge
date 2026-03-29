/**
 * Test helper utilities for the product test runner.
 * Provides spec parsing, response quality checks, UX validation, and security tests.
 */

const { parseSpecScenarios } = require('../shared/specAcceptance');

// ---------------------------------------------------------------------------
// Spec Scenario Parser
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Response Quality Checks
// ---------------------------------------------------------------------------

const QUALITY_BLOCKERS = [
  'TODO', 'placeholder', 'not implemented', 'sample response',
  'lorem ipsum', 'FIXME', 'coming soon'
];

const CODE_PATTERNS = [
  'function(', 'require(', 'module.exports', 'const {', '=> {',
  'at Object.', 'at Module.', 'at Function.'
];

/**
 * Check if a response body meets quality standards.
 * Returns { ok, issues[] }
 */
function checkResponseQuality(body, route, isAiEndpoint) {
  const issues = [];
  const text = typeof body === 'string' ? body : JSON.stringify(body);

  if (!text || text === 'null' || text === 'undefined') {
    issues.push('Response is null/undefined');
    return { ok: false, issues };
  }

  // Check for placeholder content
  for (const blocker of QUALITY_BLOCKERS) {
    if (text.toLowerCase().includes(blocker.toLowerCase())) {
      issues.push(`Response contains "${blocker}" — appears to be placeholder content`);
    }
  }

  // Check for raw code/stack traces in responses (should not be shown to users)
  for (const pattern of CODE_PATTERNS) {
    if (text.includes(pattern)) {
      issues.push(`Response contains code pattern "${pattern}" — should not be exposed to users`);
      break; // One is enough
    }
  }

  // AI-powered endpoint: response should be substantial
  // Check the data/result field if present, otherwise the full text
  if (isAiEndpoint) {
    const dataContent = (body && typeof body === 'object')
      ? JSON.stringify(body.data || body.result || body.response || body.output || body)
      : text;
    if (dataContent.length < 100) {
      issues.push(`AI endpoint response content is only ${dataContent.length} chars — likely not functional`);
    }
  }

  return { ok: issues.length === 0, issues };
}

/**
 * Determine if a route is likely AI-powered based on its path.
 */
function isAiRoute(route) {
  return /generate|analyze|process|create|draft|summarize|classify|triage|predict/i.test(route);
}

// ---------------------------------------------------------------------------
// XSS and SQL Injection Checks
// ---------------------------------------------------------------------------

const XSS_PAYLOAD = '<script>alert(1)</script>';
const SQL_PAYLOAD = "'; DROP TABLE items; --";

/**
 * Check if XSS payload is reflected in response.
 */
function checkXssReflection(responseBody) {
  const text = typeof responseBody === 'string' ? responseBody : JSON.stringify(responseBody || '');
  return text.includes('<script>');
}

/**
 * Check if SQL errors are exposed in response.
 */
function checkSqlErrorExposure(responseBody) {
  const text = typeof responseBody === 'string' ? responseBody : JSON.stringify(responseBody || '');
  return /SQLITE_ERROR|no such table|syntax error.*SQL|unrecognized token/i.test(text);
}

// ---------------------------------------------------------------------------
// HTML/UX Quality Checks
// ---------------------------------------------------------------------------

/**
 * Check semantic HTML quality of a page.
 * Returns { ok, issues[] }
 */
function checkHtmlSemantics(html) {
  const issues = [];

  // Exactly one <h1>
  const h1Count = (html.match(/<h1[\s>]/gi) || []).length;
  if (h1Count === 0) issues.push('Page has no <h1> heading');
  if (h1Count > 1) issues.push(`Page has ${h1Count} <h1> headings (should be 1)`);

  // Images have alt attributes
  const imgs = html.match(/<img\s[^>]*>/gi) || [];
  for (const img of imgs) {
    if (!img.includes('alt=')) {
      issues.push('Image missing alt attribute');
      break; // One warning is enough
    }
  }

  // Form inputs have labels
  const inputs = html.match(/<input\s[^>]*>/gi) || [];
  for (const input of inputs) {
    if (input.includes('type="hidden"') || input.includes('type="submit"')) continue;
    if (!input.includes('aria-label') && !input.includes('id=')) {
      // Check if there's a label nearby (rough heuristic)
      issues.push('Form input missing label or aria-label');
      break;
    }
  }

  return { ok: issues.length === 0, issues };
}

/**
 * Extract internal links from HTML.
 */
function extractInternalLinks(html) {
  const links = [];
  const matches = html.matchAll(/href=["']([^"']+)["']/gi);
  for (const m of matches) {
    const href = m[1];
    if (href.startsWith('/') || (!href.startsWith('http') && !href.startsWith('mailto:') && !href.startsWith('#') && !href.startsWith('javascript:'))) {
      links.push(href);
    }
  }
  return [...new Set(links)];
}

/**
 * Check if frontend JS has error handling patterns.
 */
function checkFrontendErrorHandling(jsSource) {
  const issues = [];

  if (!jsSource.includes('.catch(') && !jsSource.includes('catch (') && !jsSource.includes('catch(')) {
    issues.push('Frontend JS has no error handling (.catch or try/catch)');
  }

  if (!jsSource.match(/loading|spinner|disabled/i)) {
    issues.push('Frontend JS has no loading/spinner state management');
  }

  return issues;
}

function evaluateUxStateCoverage(html, jsSource, uxStates = []) {
  const text = `${html || ''}\n${jsSource || ''}`.toLowerCase();
  const findings = [];

  for (const state of uxStates) {
    const normalized = String(state || '').toLowerCase();
    if (!normalized) continue;

    if (normalized.includes('loading state')) {
      const ok = /loading|spinner|busy|processing/.test(text);
      findings.push({ state, covered: ok, detail: ok ? 'loading cues detected' : 'no loading/spinner cues found' });
      continue;
    }

    if (normalized.includes('empty state')) {
      const ok = /empty|no .*yet|no saved|no results|nothing yet/.test(text);
      findings.push({ state, covered: ok, detail: ok ? 'empty-state copy detected' : 'no explicit empty-state copy found' });
      continue;
    }

    if (normalized.includes('error state')) {
      const ok = /error|retry|try again|role=["']alert["']|class=["'][^"']*error/.test(text);
      findings.push({ state, covered: ok, detail: ok ? 'error handling cues detected' : 'no explicit error-state copy or element found' });
      continue;
    }

    if (normalized.includes('success') || normalized.includes('result state')) {
      const ok = /result|success|complete|summary|output/.test(text);
      findings.push({ state, covered: ok, detail: ok ? 'success/result cues detected' : 'no explicit success/result cues found' });
      continue;
    }

    if (normalized.includes('default') || normalized.includes('ready state')) {
      const ok = /form|submit|input|start|generate|create|upload/.test(text);
      findings.push({ state, covered: ok, detail: ok ? 'default ready-state cues detected' : 'no obvious ready-state cues found' });
      continue;
    }

    if (normalized.includes('settings')) {
      const ok = /settings|preferences|configuration|config/.test(text);
      findings.push({ state, covered: ok, detail: ok ? 'settings cues detected' : 'no settings/config cues found' });
      continue;
    }
  }

  return findings;
}

function evaluateAuthBillingCoverage(html, jsSource, expectations = []) {
  const text = `${html || ''}\n${jsSource || ''}`.toLowerCase();
  const findings = [];

  for (const expectation of expectations) {
    const normalized = String(expectation || '').toLowerCase();
    if (!normalized) continue;

    if (normalized.includes('guest experience')) {
      const ok = /guest|sign up|log in|create account/.test(text);
      findings.push({ expectation, covered: ok, detail: ok ? 'guest/auth entry cues detected' : 'no guest/signup/login cues found' });
      continue;
    }

    if (normalized.includes('signed-in experience')) {
      const ok = /signed in|account|usage|billing status|billing-status-pill|manage billing|subscription|free plan|paid plan/.test(text);
      findings.push({ expectation, covered: ok, detail: ok ? 'signed-in/account cues detected' : 'no signed-in/account cues found' });
      continue;
    }

    if (normalized.includes('requires login') || normalized.includes('requires auth') || normalized.includes('auth prompt')) {
      const ok = /showmodal|auth_required_prompted|please sign up or log in|session expired/.test(text);
      findings.push({ expectation, covered: ok, detail: ok ? 'auth-gate behavior detected' : 'no explicit auth-gate behavior found' });
      continue;
    }

    if (normalized.includes('payment') || normalized.includes('plan limit') || normalized.includes('usage limit') || normalized.includes('upgrade')) {
      const ok = /402|upgrade|billing_required_prompted|payment prompt|free calls exhausted|manage billing|reactivate/.test(text);
      findings.push({ expectation, covered: ok, detail: ok ? 'billing/upgrade cues detected' : 'no explicit billing or upgrade behavior found' });
      continue;
    }
  }

  return findings;
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  parseSpecScenarios,
  checkResponseQuality,
  isAiRoute,
  checkXssReflection,
  checkSqlErrorExposure,
  checkHtmlSemantics,
  extractInternalLinks,
  checkFrontendErrorHandling,
  evaluateUxStateCoverage,
  evaluateAuthBillingCoverage,
  XSS_PAYLOAD,
  SQL_PAYLOAD
};
