/**
 * Test helper utilities for the product test runner.
 * Provides spec parsing, response quality checks, UX validation, and security tests.
 */

const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Spec Scenario Parser
// ---------------------------------------------------------------------------

/**
 * Parse ## Test Scenarios section from a spec markdown file.
 * Returns array of { name, steps: [{ type, method, route, body, assertions }] }
 */
function parseSpecScenarios(specPath) {
  if (!specPath || !fs.existsSync(specPath)) return [];

  const content = fs.readFileSync(specPath, 'utf8');
  const scenarioSection = content.match(/## Test Scenarios\n([\s\S]*?)(?=\n## [^#]|$)/);
  if (!scenarioSection) return [];

  const scenarios = [];
  const featureBlocks = scenarioSection[1].split(/### Feature:\s*/);

  for (const block of featureBlocks) {
    if (!block.trim()) continue;

    const nameMatch = block.match(/^(.+?)(?:\n|$)/);
    if (!nameMatch) continue;

    const name = nameMatch[1].trim();
    const steps = [];
    const assertions = [];

    // Parse Setup lines
    const setupMatches = block.matchAll(/- \*\*Setup:\*\*\s*(.*)/gi);
    for (const m of setupMatches) {
      const step = parseStepLine(m[1].trim());
      if (step) steps.push({ type: 'setup', ...step });
    }

    // Parse Action line
    const actionMatch = block.match(/- \*\*Action:\*\*\s*(.*)/i);
    if (actionMatch) {
      const step = parseStepLine(actionMatch[1].trim());
      if (step) steps.push({ type: 'action', ...step });
    }

    // Parse Assert lines
    const assertMatches = block.matchAll(/- \*\*Assert:\*\*\s*(.*)/gi);
    for (const m of assertMatches) {
      assertions.push(parseAssertion(m[1].trim()));
    }

    if (steps.length > 0) {
      scenarios.push({ name, steps, assertions });
    }
  }

  return scenarios;
}

/**
 * Parse a step line like: POST /api/upload with body { "text": "sample" }
 */
function parseStepLine(line) {
  // Match: METHOD /route with body { ... } OR METHOD /route with body {...}
  const match = line.match(/(GET|POST|PUT|DELETE|PATCH)\s+(\/\S+)(?:\s+with\s+body\s+(.+))?/i);
  if (!match) {
    // Try: "None" or "No setup required"
    if (/none|no setup/i.test(line)) return null;
    return null;
  }

  let body = null;
  if (match[3]) {
    try {
      body = JSON.parse(match[3].trim());
    } catch (e) {
      // Try extracting JSON from the line
      const jsonMatch = match[3].match(/(\{[\s\S]*\})/);
      if (jsonMatch) {
        try { body = JSON.parse(jsonMatch[1]); } catch (e2) { body = null; }
      }
    }
  }

  return { method: match[1].toUpperCase(), route: match[2], body };
}

/**
 * Parse an assertion like: Response contains "password" AND response.data length > 100
 */
function parseAssertion(line) {
  const assertions = [];
  const parts = line.split(/\s+AND\s+/i);

  for (const part of parts) {
    const trimmed = part.trim();

    // "Response contains X"
    const containsMatch = trimmed.match(/(?:response\s+)?contains\s+["']([^"']+)["']/i);
    if (containsMatch) {
      assertions.push({ type: 'contains', value: containsMatch[1] });
      continue;
    }

    // "Response does NOT contain X"
    const notContainsMatch = trimmed.match(/(?:response\s+)?(?:does\s+)?NOT\s+contain[s]?\s+["']([^"']+)["']/i);
    if (notContainsMatch) {
      assertions.push({ type: 'not_contains', value: notContainsMatch[1] });
      continue;
    }

    // "length > N" or "response.data length > N"
    const lengthMatch = trimmed.match(/length\s*>\s*(\d+)/i);
    if (lengthMatch) {
      assertions.push({ type: 'min_length', value: parseInt(lengthMatch[1]) });
      continue;
    }

    // "status 200"
    const statusMatch = trimmed.match(/status\s+(\d+)/i);
    if (statusMatch) {
      assertions.push({ type: 'status', value: parseInt(statusMatch[1]) });
      continue;
    }
  }

  return assertions.length === 1 ? assertions[0] : { type: 'compound', checks: assertions };
}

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
  XSS_PAYLOAD,
  SQL_PAYLOAD
};
