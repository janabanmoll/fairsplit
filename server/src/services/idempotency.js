import { plain } from '../db/index.js';
import { badRequest, conflict } from '../utils/errors.js';

const MAX_KEY_LENGTH = 200;

export function getIdempotencyKey(req) {
  const key = req.headers?.['idempotency-key'];
  if (key === undefined) return null;
  if (typeof key !== 'string' || !key.trim() || key.length > MAX_KEY_LENGTH) {
    throw badRequest(`Idempotency-Key must be 1–${MAX_KEY_LENGTH} characters`);
  }
  return key.trim();
}

export function getIdempotentResponse(db, workspaceId, key, endpoint) {
  if (!key) return null;
  const row = plain(
    db
      .prepare('SELECT endpoint, status, body FROM idempotency_keys WHERE workspace_id = ? AND key = ?')
      .get(workspaceId, key),
  );
  if (!row) return null;
  if (row.endpoint !== endpoint) {
    throw conflict('This Idempotency-Key was already used for a different request');
  }
  return { status: row.status, body: JSON.parse(row.body) };
}

export function storeIdempotentResponse(tx, workspaceId, key, endpoint, status, body) {
  if (!key) return;
  tx.prepare(
    `INSERT INTO idempotency_keys (workspace_id, key, endpoint, status, body)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(workspace_id, key) DO UPDATE SET
       endpoint = excluded.endpoint,
       status = excluded.status,
       body = excluded.body,
       created_at = datetime('now')`,
  ).run(workspaceId, key, endpoint, status, JSON.stringify(body));
}
