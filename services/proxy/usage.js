let db = null;

function initUsage(database) {
  db = database;
  db.run(`CREATE TABLE IF NOT EXISTS usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    product TEXT,
    model TEXT NOT NULL,
    input_tokens INTEGER DEFAULT 0,
    output_tokens INTEGER DEFAULT 0,
    cost_usd REAL DEFAULT 0,
    endpoint TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  )`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_usage_user ON usage(user_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_usage_date ON usage(created_at)`);
}

function recordUsage(userId, product, model, inputTokens, outputTokens, costUsd, endpoint) {
  try {
    db.run(
      `INSERT INTO usage (user_id, product, model, input_tokens, output_tokens, cost_usd, endpoint) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [userId, product || 'unknown', model, inputTokens || 0, outputTokens || 0, costUsd || 0, endpoint || '']
    );
    console.log(`[usage] Recorded: user=${userId.slice(0,8)} model=${model} cost=$${costUsd}`);
  } catch (e) {
    console.error('[usage] recordUsage failed:', e.message);
  }
}

function getUserUsage(userId, days) {
  const since = days ? `AND created_at > datetime('now', '-${days} days')` : '';
  const result = db.exec(`
    SELECT
      COUNT(*) as calls,
      COALESCE(SUM(input_tokens), 0) as total_input_tokens,
      COALESCE(SUM(output_tokens), 0) as total_output_tokens,
      COALESCE(SUM(cost_usd), 0) as total_cost
    FROM usage WHERE user_id = '${userId}' ${since}
  `);

  if (result.length === 0 || result[0].values.length === 0) {
    return { calls: 0, totalInputTokens: 0, totalOutputTokens: 0, totalCost: 0 };
  }

  const [calls, inputTokens, outputTokens, cost] = result[0].values[0];
  return { calls, totalInputTokens: inputTokens, totalOutputTokens: outputTokens, totalCost: Math.round(cost * 10000) / 10000 };
}

function getRecentCalls(userId, limit) {
  const result = db.exec(`
    SELECT model, input_tokens, output_tokens, cost_usd, endpoint, created_at
    FROM usage WHERE user_id = '${userId}'
    ORDER BY created_at DESC LIMIT ${limit || 20}
  `);

  if (result.length === 0) return [];
  return result[0].values.map(([model, input, output, cost, endpoint, date]) => ({
    model, inputTokens: input, outputTokens: output, cost, endpoint, createdAt: date
  }));
}

module.exports = { initUsage, recordUsage, getUserUsage, getRecentCalls };
