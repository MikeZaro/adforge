/**
 * Error Rate Tracker
 *
 * Records errors to a rolling log, calculates error rates,
 * detects anomalies that may indicate a bad self-patch.
 */

const fs = require('fs');
const path = require('path');
const { KNOWLEDGE_DIR } = require('../../shared/config');

const ERROR_RATE_PATH = path.join(KNOWLEDGE_DIR, 'error-rate.json');
const MAX_ENTRIES = 1000;

function loadErrors() {
  if (fs.existsSync(ERROR_RATE_PATH)) {
    try { return JSON.parse(fs.readFileSync(ERROR_RATE_PATH, 'utf8')); }
    catch (e) { return { errors: [], baseline: null }; }
  }
  return { errors: [], baseline: null };
}

function saveErrors(data) {
  fs.writeFileSync(ERROR_RATE_PATH, JSON.stringify(data, null, 2));
}

function recordError(source, message) {
  try {
    const data = loadErrors();
    data.errors.push({
      source,
      message: (message || '').slice(0, 200),
      timestamp: new Date().toISOString()
    });

    // Keep rolling window
    if (data.errors.length > MAX_ENTRIES) {
      data.errors = data.errors.slice(-MAX_ENTRIES);
    }

    saveErrors(data);
  } catch (e) {
    // Don't let error tracking itself cause errors
  }
}

function getErrorRate(windowMinutes) {
  const data = loadErrors();
  const cutoff = new Date(Date.now() - windowMinutes * 60 * 1000);
  const recent = data.errors.filter(e => new Date(e.timestamp) >= cutoff);
  return recent.length / windowMinutes; // errors per minute
}

function getBaselineErrorRate() {
  const data = loadErrors();
  if (!data.baseline) {
    // Calculate from last 7 days of data
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const weekErrors = data.errors.filter(e => new Date(e.timestamp) >= sevenDaysAgo);
    const windowMinutes = 7 * 24 * 60;
    data.baseline = weekErrors.length / windowMinutes;
    saveErrors(data);
  }
  return data.baseline;
}

function refreshBaseline() {
  const data = loadErrors();
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const weekErrors = data.errors.filter(e => new Date(e.timestamp) >= sevenDaysAgo);
  const windowMinutes = 7 * 24 * 60;
  data.baseline = weekErrors.length / windowMinutes;
  saveErrors(data);
  return data.baseline;
}

function isAnomalous(windowMinutes = 5) {
  const current = getErrorRate(windowMinutes);
  const baseline = getBaselineErrorRate();

  // If baseline is 0, any error is anomalous (but allow up to 1/min)
  if (baseline === 0) return current > 1;

  // Anomalous if current rate > 2x baseline
  return current > baseline * 2;
}

function getStats() {
  const data = loadErrors();
  return {
    totalTracked: data.errors.length,
    last5min: getErrorRate(5),
    last30min: getErrorRate(30),
    baseline: data.baseline || getBaselineErrorRate(),
    anomalous: isAnomalous(5),
    oldestEntry: data.errors.length > 0 ? data.errors[0].timestamp : null,
    newestEntry: data.errors.length > 0 ? data.errors[data.errors.length - 1].timestamp : null
  };
}

module.exports = { recordError, getErrorRate, getBaselineErrorRate, refreshBaseline, isAnomalous, getStats };
