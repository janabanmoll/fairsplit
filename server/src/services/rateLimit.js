/** Fixed-window rate limiting backed by SQLite, so it works in both runtimes. */
export function consumeRateLimit(db, { key, max, windowMs }) {
  const windowSeconds = Math.max(1, Math.round(windowMs / 1000));
  const now = Math.floor(Date.now() / 1000);
  const windowStart = Math.floor(now / windowSeconds) * windowSeconds;

  db.prepare('DELETE FROM rate_limits WHERE window_start < ?').run(windowStart - windowSeconds);

  const previous = db.prepare('SELECT count FROM rate_limits WHERE bucket = ?').get(key);
  const count = (previous?.count || 0) + 1;

  db.prepare(
    `INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, ?)
     ON CONFLICT(bucket) DO UPDATE SET window_start = excluded.window_start, count = excluded.count`,
  ).run(key, windowStart, count);

  return {
    allowed: count <= max,
    remaining: Math.max(0, max - count),
    resetAt: windowStart + windowSeconds,
  };
}
