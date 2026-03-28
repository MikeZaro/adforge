function computeRetryDelayMs(attempts) {
  const n = Math.max(1, Number(attempts || 1));
  const baseMs = 5 * 60 * 1000;
  const delay = baseMs * Math.pow(2, n - 1);
  return Math.min(delay, 60 * 60 * 1000);
}

function buildRetryAfter(attempts, now = Date.now()) {
  return new Date(now + computeRetryDelayMs(attempts)).toISOString();
}

function isRetryEligible(task, now = Date.now()) {
  if (!task) return false;
  if (task.status !== 'queued') return false;
  if (!task.retryAfter) return true;
  const retryAt = new Date(task.retryAfter).getTime();
  if (Number.isNaN(retryAt)) return true;
  return retryAt <= now;
}

module.exports = {
  computeRetryDelayMs,
  buildRetryAfter,
  isRetryEligible
};
