import { plain } from '../db/index.js';

export function recordAudit(db, { workspaceId, userId, action, targetType, targetId = null, metadata = {}, ipAddress = null }) {
  const result = db
    .prepare(
      `INSERT INTO audit_log (workspace_id, actor_user_id, action, target_type, target_id, metadata, ip_address)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(workspaceId, userId, action, targetType, targetId, JSON.stringify(metadata || {}), ipAddress);
  return plain(db.prepare('SELECT * FROM audit_log WHERE id = ?').get(result.lastInsertRowid));
}

export function listAudit(db, workspaceId, limit = 50) {
  return db
    .prepare(
      `SELECT a.*, u.name AS actor_name, u.email AS actor_email
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
       WHERE a.workspace_id = ?
       ORDER BY a.id DESC LIMIT ?`,
    )
    .all(workspaceId, limit)
    .map(plain);
}
