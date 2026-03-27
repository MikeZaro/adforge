const fs = require('fs');
const path = require('path');

function walkDir(dir, ext) {
  let results = [];
  try {
    const items = fs.readdirSync(dir);
    for (const item of items) {
      const full = path.join(dir, item);
      const stat = fs.statSync(full);
      if (stat.isDirectory() && item !== 'node_modules' && item !== '.git') {
        results = results.concat(walkDir(full, ext));
      } else if (!ext || ext.some(e => item.endsWith(e))) {
        results.push(full);
      }
    }
  } catch (e) { /* ignore permission errors */ }
  return results;
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function readJsonSafe(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch (e) { /* ignore */ }
  return fallback;
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

module.exports = { walkDir, ensureDir, readJsonSafe, writeJson };
