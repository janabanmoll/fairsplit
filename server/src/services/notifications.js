import { plain } from '../db/index.js';

function isWorkspaceMember(db, workspaceId, userId) {
  return Boolean(
    db.prepare('SELECT 1 FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(workspaceId, userId),
  );
}

function insertNotification(db, { workspaceId, userId, type, title, body = '', data = {}, queue = true }) {
  // Group membership can outlive workspace access. Never queue a notification
  // or email for someone who no longer belongs to the tenant.
  if (!isWorkspaceMember(db, workspaceId, userId)) return null;

  const result = db
    .prepare(
      `INSERT INTO notifications (workspace_id, user_id, type, title, body, data)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(workspaceId, userId, type, title, body, JSON.stringify(data || {}));
  const id = Number(result.lastInsertRowid);

  if (queue) {
    db.prepare(
      `INSERT INTO notification_outbox (workspace_id, user_id, channel, subject, body)
       VALUES (?, ?, 'email', ?, ?)`,
    ).run(workspaceId, userId, title, body);
    db.prepare(
      `INSERT INTO notification_outbox (workspace_id, user_id, channel, subject, body)
       VALUES (?, ?, 'push', ?, ?)`,
    ).run(workspaceId, userId, title, body);
  }

  return plain(db.prepare('SELECT * FROM notifications WHERE id = ?').get(id));
}

export function notifyUser(db, options) {
  return insertNotification(db, options);
}

/** Notify every registered member of a group except the person who acted. */
export function notifyGroup(db, { workspaceId, groupId, actorId, type, title, body = '', data = {} }) {
  const users = db
    .prepare('SELECT DISTINCT user_id FROM members WHERE group_id = ? AND removed_at IS NULL AND user_id IS NOT NULL AND user_id <> ?')
    .all(groupId, actorId)
    .map((row) => row.user_id);

  return users.map((userId) => insertNotification(db, { workspaceId, userId, type, title, body, data }));
}

export function listNotifications(db, userId, { unreadOnly = false, limit = 50 } = {}) {
  return db
    .prepare(
      `SELECT * FROM notifications
       WHERE user_id = ? AND (? = 0 OR read_at IS NULL)
       ORDER BY id DESC LIMIT ?`,
    )
    .all(userId, unreadOnly ? 1 : 0, limit)
    .map(plain);
}

export function unreadCount(db, userId) {
  return Number(db.prepare('SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND read_at IS NULL').get(userId).count);
}

export function markNotificationRead(db, notificationId, userId) {
  const result = db
    .prepare('UPDATE notifications SET read_at = datetime(\'now\') WHERE id = ? AND user_id = ? AND read_at IS NULL')
    .run(notificationId, userId);
  if (!result.changes) return null;
  return plain(db.prepare('SELECT * FROM notifications WHERE id = ?').get(notificationId));
}

export function markAllNotificationsRead(db, userId) {
  return db.prepare('UPDATE notifications SET read_at = datetime(\'now\') WHERE user_id = ? AND read_at IS NULL').run(userId).changes;
}
