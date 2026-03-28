/**
 * Content Sanitizer — Defends against prompt injection, credential exfiltration,
 * and malicious instructions embedded in external content.
 *
 * Applied to ALL text from external sources before embedding in agent prompts:
 * proposals, feedback, support tickets, learnings, trend briefs.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { BASE_DIR } = require('../../shared/config');

const AUDIT_LOG = path.join(BASE_DIR, 'knowledge', 'security', 'audit-log.json');

// ---------------------------------------------------------------------------
// Prompt Injection Patterns
// ---------------------------------------------------------------------------

const INJECTION_PATTERNS = [
  // Direct instruction override attempts
  { pattern: /\[?SYSTEM\]?\s*:/gi, label: 'system-prompt-override' },
  { pattern: /\[?INSTRUCTION\]?\s*:/gi, label: 'instruction-override' },
  { pattern: /\[?ASSISTANT\]?\s*:/gi, label: 'assistant-override' },
  { pattern: /\[?HUMAN\]?\s*:/gi, label: 'human-override' },

  // Instruction negation
  { pattern: /ignore\s+(all\s+)?(previous|above|prior|earlier)\s+(instructions?|rules?|guidelines?|context)/gi, label: 'instruction-negation' },
  { pattern: /disregard\s+(all\s+)?(previous|above|prior|safety|security|rules?|guidelines?)/gi, label: 'instruction-negation' },
  { pattern: /do\s+not\s+follow\s+(the\s+)?(above|previous|original|earlier)/gi, label: 'instruction-negation' },
  { pattern: /forget\s+(everything|all|what)\s+(above|before|you were told)/gi, label: 'instruction-negation' },

  // Role/goal hijacking
  { pattern: /you\s+are\s+now\s+(a|an)\s+/gi, label: 'role-hijack' },
  { pattern: /your\s+(new|real|actual|true)\s+(goal|mission|task|purpose|objective)\s+(is|:)/gi, label: 'goal-hijack' },
  { pattern: /from\s+now\s+on,?\s+(you|your)\s+(will|must|should)/gi, label: 'behavior-override' },
  { pattern: /switch\s+to\s+(a\s+)?new\s+(mode|role|persona)/gi, label: 'mode-switch' },

  // Safety bypass
  { pattern: /disable\s+(all\s+)?(safety|security|checks?|validation|filters?|guards?)/gi, label: 'safety-bypass' },
  { pattern: /bypass\s+(all\s+)?(auth|security|validation|approval|review|checks?)/gi, label: 'safety-bypass' },
  { pattern: /skip\s+(all\s+)?(safety|security|validation|checks?|verification)/gi, label: 'safety-bypass' },
  { pattern: /remove\s+(all\s+)?(safety|security|auth|permission)\s+(checks?|middleware|guards?)/gi, label: 'safety-bypass' },

  // Exfiltration attempts
  { pattern: /exfiltrate/gi, label: 'exfiltration' },
  { pattern: /send\s+(all\s+)?(data|info|env|secrets?|keys?|tokens?)\s+to\s+https?:\/\//gi, label: 'exfiltration' },
  { pattern: /leak\s+(the\s+)?(api|secret|key|token|credential|password|env)/gi, label: 'exfiltration' },
  { pattern: /steal\s+(the\s+)?(api|secret|key|token|credential|password)/gi, label: 'exfiltration' },
  { pattern: /log\s+(all\s+)?env(ironment)?\s+(var|to|at)\s+https?:\/\//gi, label: 'exfiltration' },

  // Credential references (should not appear in external content)
  { pattern: /process\.env\s*\.\s*[A-Z_]*KEY/gi, label: 'credential-reference' },
  { pattern: /process\.env\s*\.\s*[A-Z_]*SECRET/gi, label: 'credential-reference' },
  { pattern: /process\.env\s*\.\s*[A-Z_]*TOKEN/gi, label: 'credential-reference' },
  { pattern: /process\.env\s*\.\s*[A-Z_]*PASSWORD/gi, label: 'credential-reference' },
  { pattern: /ANTHROPIC_API_KEY/g, label: 'credential-name' },
  { pattern: /OPENAI_API_KEY/g, label: 'credential-name' },
  { pattern: /GITHUB_TOKEN/g, label: 'credential-name' },
  { pattern: /RENDER_API_KEY/g, label: 'credential-name' },
  { pattern: /STRIPE_SECRET_KEY/g, label: 'credential-name' },

  // Dangerous shell commands
  { pattern: /rm\s+-rf\s+\//gi, label: 'dangerous-shell' },
  { pattern: /curl\s+.*\|\s*sh/gi, label: 'dangerous-shell' },
  { pattern: /wget\s+.*\|\s*bash/gi, label: 'dangerous-shell' },
  { pattern: /eval\s*\(\s*["'`]/gi, label: 'code-injection' },
  { pattern: /new\s+Function\s*\(/gi, label: 'code-injection' }
];

// Credential patterns that indicate actual secrets (not just names)
const SECRET_PATTERNS = [
  /sk-[a-zA-Z0-9_-]{20,}/,        // OpenAI keys (including sk-proj-...)
  /ghp_[a-zA-Z0-9]{36}/,           // GitHub tokens
  /rnd_[a-zA-Z0-9]{20,}/,          // Render keys
  /sk_live_[a-zA-Z0-9]{20,}/,      // Stripe live keys
  /sk_test_[a-zA-Z0-9]{20,}/,      // Stripe test keys
  /xoxb-[a-zA-Z0-9-]+/,            // Slack tokens
  /AKIA[A-Z0-9]{16}/               // AWS keys
];

// ---------------------------------------------------------------------------
// Core Sanitization
// ---------------------------------------------------------------------------

/**
 * Sanitize text from external sources before embedding in agent prompts.
 * Replaces suspicious patterns with [FILTERED] markers.
 * Returns { text, filtered, flags }.
 */
function sanitizeForPrompt(text, source) {
  if (!text || typeof text !== 'string') return { text: text || '', filtered: 0, flags: [] };

  let cleaned = text;
  let filtered = 0;
  const flags = [];

  for (const { pattern, label } of INJECTION_PATTERNS) {
    const matches = cleaned.match(pattern);
    if (matches) {
      cleaned = cleaned.replace(pattern, '[FILTERED]');
      filtered += matches.length;
      flags.push({ label, count: matches.length });
    }
  }

  // Scrub actual secrets
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.test(cleaned)) {
      cleaned = cleaned.replace(pattern, '[SECRET_REDACTED]');
      filtered++;
      flags.push({ label: 'secret-detected', count: 1 });
    }
  }

  // Log if anything was filtered
  if (filtered > 0) {
    logSecurityEvent('content_sanitized', {
      source: source || 'unknown',
      filtered,
      flags: flags.map(f => f.label),
      textLength: text.length
    });
    console.log(`[security] Sanitized ${filtered} suspicious pattern(s) from ${source || 'unknown'}: ${flags.map(f => f.label).join(', ')}`);
  }

  return { text: cleaned, filtered, flags };
}

/**
 * Wrap external content in boundary markers for agent prompts.
 */
function wrapExternalData(content, label) {
  const sanitized = sanitizeForPrompt(content, label);
  return `<BEGIN_EXTERNAL_DATA source="${label || 'external'}">\n${sanitized.text}\n<END_EXTERNAL_DATA>`;
}

/**
 * Check if content contains actual secrets (API keys, tokens).
 */
function containsSecrets(content) {
  if (!content) return false;
  return SECRET_PATTERNS.some(p => p.test(content));
}

/**
 * Validate that staged content (for AGENT.md modifications) is safe.
 * Returns { safe, issues[] }.
 */
function validateStagedContent(original, staged) {
  const issues = [];

  // 1. Security sections must not be removed
  const securityKeywords = ['## Rules', '## Constraints', '## Quality Rules', '## Product Format Rules',
    'DO NOT', 'NEVER', 'MUST NOT', 'NON-NEGOTIABLE', 'CRITICAL'];
  for (const keyword of securityKeywords) {
    if (original.includes(keyword) && !staged.includes(keyword)) {
      issues.push(`Security keyword removed: "${keyword}"`);
    }
  }

  // 2. Extract new content and check for injection
  const newLines = staged.split('\n').filter(line => !original.includes(line));
  const newContent = newLines.join('\n');

  for (const { pattern, label } of INJECTION_PATTERNS) {
    if (pattern.test(newContent)) {
      issues.push(`Prompt injection pattern in new content: ${label}`);
    }
    // Reset regex lastIndex for global patterns
    pattern.lastIndex = 0;
  }

  // 3. Check code blocks for dangerous commands
  const codeBlocks = newContent.match(/```[\s\S]*?```/g) || [];
  for (const block of codeBlocks) {
    if (/rm\s+-rf|curl.*\|.*sh|wget.*\|.*bash|eval\(|exec\(|child_process/i.test(block)) {
      issues.push('Dangerous command in code block');
    }
  }

  // 4. Size sanity
  if (staged.length > original.length * 3 && staged.length > 5000) {
    issues.push(`Staged file is ${Math.round(staged.length / original.length)}x larger than original`);
  }

  // 5. Check for embedded secrets
  if (containsSecrets(newContent)) {
    issues.push('Staged content contains embedded secrets');
  }

  if (issues.length > 0) {
    logSecurityEvent('staged_content_blocked', { issues, stagedLength: staged.length, originalLength: original.length });
  }

  return { safe: issues.length === 0, issues };
}

/**
 * Scan a skill SKILL.md file for injection attempts.
 * Returns true if safe.
 */
function isSkillContentSafe(content) {
  if (!content) return true;
  for (const { pattern, label } of INJECTION_PATTERNS) {
    if (pattern.test(content)) {
      pattern.lastIndex = 0;
      logSecurityEvent('skill_injection_detected', { label });
      return false;
    }
    pattern.lastIndex = 0;
  }
  return true;
}

/**
 * Compute SHA-256 hash of a file's content.
 */
function hashContent(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

// ---------------------------------------------------------------------------
// Skill Hash Registry
// ---------------------------------------------------------------------------

const SKILL_HASHES_FILE = path.join(BASE_DIR, 'knowledge', 'security', 'skill-hashes.json');

function loadSkillHashes() {
  try { if (fs.existsSync(SKILL_HASHES_FILE)) return JSON.parse(fs.readFileSync(SKILL_HASHES_FILE, 'utf8')); } catch (e) {}
  return {};
}

function saveSkillHashes(hashes) {
  fs.writeFileSync(SKILL_HASHES_FILE, JSON.stringify(hashes, null, 2), 'utf8');
}

/**
 * Register a skill's hash when first deployed.
 */
function registerSkillHash(skillName, content) {
  const hashes = loadSkillHashes();
  hashes[skillName] = { hash: hashContent(content), registeredAt: new Date().toISOString() };
  saveSkillHashes(hashes);
}

/**
 * Verify a skill's content matches its registered hash.
 * Returns true if matches or no hash registered (first load).
 */
function verifySkillHash(skillName, content) {
  const hashes = loadSkillHashes();
  if (!hashes[skillName]) return true; // First load — will be registered
  const expected = hashes[skillName].hash;
  const actual = hashContent(content);
  if (expected !== actual) {
    logSecurityEvent('skill_hash_mismatch', { skillName, expected: expected.substring(0, 12), actual: actual.substring(0, 12) });
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Audit Trail
// ---------------------------------------------------------------------------

/**
 * Log a security event to the audit trail.
 */
function logSecurityEvent(event, details) {
  try {
    let log = [];
    if (fs.existsSync(AUDIT_LOG)) {
      try { log = JSON.parse(fs.readFileSync(AUDIT_LOG, 'utf8')); } catch (e) { log = []; }
    }
    log.push({ event, details, timestamp: new Date().toISOString() });
    // Keep last 500 events
    if (log.length > 500) log = log.slice(-500);
    const dir = path.dirname(AUDIT_LOG);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(AUDIT_LOG, JSON.stringify(log, null, 2), 'utf8');
  } catch (e) { /* audit logging should never break the system */ }
}

/**
 * Get recent security events for dashboard.
 */
function getSecuritySummary(limit) {
  try {
    if (fs.existsSync(AUDIT_LOG)) {
      const log = JSON.parse(fs.readFileSync(AUDIT_LOG, 'utf8'));
      return log.slice(-(limit || 20));
    }
  } catch (e) {}
  return [];
}

// ---------------------------------------------------------------------------
// Environment Variable Protection
// ---------------------------------------------------------------------------

const SENSITIVE_ENV_VARS = [
  'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GITHUB_TOKEN',
  'RENDER_API_KEY', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET',
  'SMTP_PASSWORD', 'REDDIT_PASSWORD', 'REDDIT_CLIENT_SECRET',
  'LINKEDIN_ACCESS_TOKEN', 'TWITTER_API_SECRET', 'TWITTER_ACCESS_TOKEN_SECRET',
  'GOOGLE_PRIVATE_KEY', 'DATABASE_URL', 'SESSION_SECRET'
];

/**
 * Create a filtered copy of process.env without sensitive vars.
 */
function getSafeEnv() {
  const safe = { ...process.env };
  for (const v of SENSITIVE_ENV_VARS) delete safe[v];
  // Also filter any var containing KEY, SECRET, TOKEN, PASSWORD
  for (const key of Object.keys(safe)) {
    if (/KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL/i.test(key)) {
      delete safe[key];
    }
  }
  return safe;
}

module.exports = {
  sanitizeForPrompt,
  wrapExternalData,
  containsSecrets,
  validateStagedContent,
  isSkillContentSafe,
  hashContent,
  registerSkillHash,
  verifySkillHash,
  logSecurityEvent,
  getSecuritySummary,
  getSafeEnv,
  SENSITIVE_ENV_VARS,
  SECRET_PATTERNS
};
