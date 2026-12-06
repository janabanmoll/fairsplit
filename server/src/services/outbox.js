import { getDb, plain } from '../db/index.js';
import { escapeHtml, sendTransactionalEmail } from './email.js';
import { sendPushNotification } from './push.js';

const MAX_ATTEMPTS = 3;

function sqlStamp(date = new Date()) {
  return date.toISOString().replace('T', ' ').slice(0, 19);
}

function htmlBody(text) {
  return `<div style="font-family:system-ui,sans-serif;line-height:1.6;color:#1f2937"><p>${escapeHtml(text).replace(/\n/g, '<br />')}</p><p style="color:#6b7280;font-size:12px">Sent by FairSplit</p></div>`;
}

/**
 * Deliver queued notification emails. Each row records its own attempt count
 * so a provider outage retries a few times without losing the message.
 */
export async function processOutbox(db = getDb(), { workspaceId = null, limit = 25 } = {}) {
  const rows = workspaceId
    ? db
        .prepare(
          `SELECT o.*, u.email AS user_email, u.name AS user_name
           FROM notification_outbox o
           LEFT JOIN users u ON u.id = o.user_id
           WHERE o.workspace_id = ? AND o.status = 'queued'
           ORDER BY o.id LIMIT ?`,
        )
        .all(workspaceId, limit)
        .map(plain)
    : db
        .prepare(
          `SELECT o.*, u.email AS user_email, u.name AS user_name
           FROM notification_outbox o
           LEFT JOIN users u ON u.id = o.user_id
           WHERE o.status = 'queued'
           ORDER BY o.id LIMIT ?`,
        )
        .all(limit)
        .map(plain);

  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const row of rows) {
    if (row.channel === 'push') {
      const push = await sendPushNotification(db, {
        userId: row.user_id,
        title: row.subject,
        body: row.body,
      });
      if (push.sent > 0) {
        db.prepare(
          `UPDATE notification_outbox
           SET status = 'sent', attempts = attempts + 1, processed_at = datetime('now'), last_error = NULL
           WHERE id = ?`,
        ).run(row.id);
        sent += push.sent;
      } else {
        db.prepare(
          `UPDATE notification_outbox
           SET status = 'skipped', attempts = attempts + 1, processed_at = datetime('now'), last_error = ?
           WHERE id = ?`,
        ).run(push.skipped ? 'No configured push subscription or VAPID credentials' : 'Push delivery skipped', row.id);
        skipped += 1;
      }
      continue;
    }
    const to = row.recipient_email || row.user_email;
    if (!to) {
      db.prepare(
        `UPDATE notification_outbox
         SET status = 'failed', attempts = attempts + 1, last_error = ?, processed_at = datetime('now')
         WHERE id = ?`,
      ).run('No recipient email address', row.id);
      failed += 1;
      continue;
    }

    try {
      await sendTransactionalEmail({
        to,
        subject: row.subject,
        text: row.body,
        html: htmlBody(row.body),
      });
      db.prepare(
        `UPDATE notification_outbox
         SET status = 'sent', recipient_email = ?, attempts = attempts + 1,
             processed_at = datetime('now'), last_error = NULL
         WHERE id = ?`,
      ).run(to, row.id);
      sent += 1;
    } catch (error) {
      const attempts = Number(row.attempts) + 1;
      const status = attempts >= MAX_ATTEMPTS ? 'failed' : 'queued';
      db.prepare(
        `UPDATE notification_outbox
         SET status = ?, recipient_email = ?, attempts = ?, last_error = ?
         WHERE id = ?`,
      ).run(status, to, attempts, String(error.message || 'Delivery failed').slice(0, 300), row.id);
      failed += 1;
    }
  }

  return { total: rows.length, sent, failed, skipped };
}

/**
 * Queue one digest per member with unread notifications. Workspaces are only
 * eligible once a week unless `force` is used by an owner from the UI.
 */
export function queueWeeklyDigests(db = getDb(), { now = new Date(), force = false, workspaceId = null } = {}) {
  const stamp = sqlStamp(now);
  const conditions = [];
  const params = [];
  if (workspaceId) {
    conditions.push('id = ?');
    params.push(workspaceId);
  }
  if (!force) {
    conditions.push(
      "((last_digest_at IS NULL AND created_at <= datetime(?, '-7 days')) OR last_digest_at <= datetime(?, '-7 days'))",
    );
    params.push(stamp, stamp);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const workspaces = db
    .prepare(`SELECT id, name, slug FROM workspaces ${where} ORDER BY id`)
    .all(...params)
    .map(plain);

  let queued = 0;
  for (const workspace of workspaces) {
    const recipients = db
      .prepare(
        `SELECT u.id, u.name, u.email, COUNT(n.id) AS unread
         FROM workspace_members wm
         JOIN users u ON u.id = wm.user_id
         LEFT JOIN notifications n
           ON n.user_id = u.id AND n.workspace_id = wm.workspace_id AND n.read_at IS NULL
         WHERE wm.workspace_id = ?
         GROUP BY u.id, u.name, u.email
         HAVING COUNT(n.id) > 0`,
      )
      .all(workspace.id)
      .map(plain);

    for (const recipient of recipients) {
      const unread = Number(recipient.unread);
      db.prepare(
        `INSERT INTO notification_outbox (workspace_id, user_id, channel, subject, body, recipient_email)
         VALUES (?, ?, 'email', ?, ?, ?)`,
      ).run(
        workspace.id,
        recipient.id,
        'Your FairSplit weekly digest',
        `Hi ${recipient.name}, you have ${unread} unread update${unread === 1 ? '' : 's'} in ${workspace.name}. Open FairSplit to catch up.`,
        recipient.email,
      );
      queued += 1;
    }

    db.prepare('UPDATE workspaces SET last_digest_at = datetime(?) WHERE id = ?').run(stamp, workspace.id);
  }

  return { workspaces: workspaces.length, queued };
}
