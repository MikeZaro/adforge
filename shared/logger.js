function createLogger(tag) {
  return {
    log: (...args) => console.log(`[${tag}]`, ...args),
    error: (...args) => console.error(`[${tag}]`, ...args),
    warn: (...args) => console.warn(`[${tag}]`, ...args),
  };
}

module.exports = { createLogger };
