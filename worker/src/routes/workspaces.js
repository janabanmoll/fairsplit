import { randomBytes } from '../random.js';
import { Router } from '../http/router.js';
import { getDb, plain } from '../db.js';
import { authRequired } from '../middleware/auth.js';
import { workspaceContext, requireRole } from '../middleware/workspace.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/errors.js';
import { email, oneOf, str } from '../utils/validate.js';
import { transaction } from './helpers.js';
import { createPersonalWorkspace, listWorkspaces } from '../services/workspaces.js';
import { listAudit, recordAudit } from '../services/audit.js';
import { listNotifications, markAllNotificationsRead, markNotificationRead, notifyUser, unreadCount } from '../services/notifications.js';
import { processOutbox, queueWeeklyDigests } from '../services/outbox.js';
import { appUrl } from '../services/email.js';
import { paginate } from '../utils/pagination.js';

const router = Router();
router.use(authRequired);

const sqlStamp = (date) => date.toISOString().replace('T', ' ').slice(0, 19);

router.get('/workspaces', (req, res) => {
  res.json({ workspaces: listWorkspaces(getDb(), req.user.id) });
});

router.post('/workspaces', (req, res) => {
  const name = str(req.body?.name, 'Workspace name', { min: 2, max: 80 });
  const db = getDb();
  const workspace = transaction(() => {
    const created = createPersonalWorkspace(db, { id: req.user.id, name: req.user.name, email: req.user.email }, name);
    recordAudit(db, {
      workspaceId: created.id,
      userId: req.user.id,
      action: 'workspace.created',
      targetType: 'workspace',
      targetId: created.id,
      metadata: { name: created.name },
      ipAddress: req.ip,
    });
    return created;
  });
  res.status(201).json({ workspace: { ...workspace, role: 'owner' } });
});

/** Accept a workspace invitation. No active workspace header is needed here. */
router.post('/invitations/:token/accept', (req, res) => {
  const token = str(req.params.token, 'Invitation token', { min: 10, max: 100 });
  const db = getDb();
  const invitation = plain(db.prepare('SELECT * FROM invitations WHERE token = ?').get(token));
  if (!invitation || invitation.accepted_at) throw notFound('This invitation is no longer valid');
  if (invitation.expires_at <= sqlStamp(new Date())) throw badRequest('This invitation has expired');
  if (invitation.email !== req.user.email) throw forbidden('This invitation was sent to a different email address');

  let acceptedRole = invitation.role;
  const workspace = transaction((tx) => {
    const existing = tx
      .prepare('SELECT id, role FROM workspace_members WHERE workspace_id = ? AND user_id = ?')
      .get(invitation.workspace_id, req.user.id);
    if (existing) {
      acceptedRole = existing.role;
    } else {
      tx.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)').run(
        invitation.workspace_id,
        req.user.id,
        invitation.role,
      );
    }
    tx.prepare('UPDATE invitations SET accepted_at = datetime(\'now\') WHERE id = ?').run(invitation.id);
    recordAudit(tx, {
      workspaceId: invitation.workspace_id,
      userId: req.user.id,
      action: 'workspace.invitation_accepted',
      targetType: 'workspace',
      targetId: invitation.workspace_id,
      metadata: { email: invitation.email, role: invitation.role },
      ipAddress: req.ip,
    });
    notifyUser(tx, {
      workspaceId: invitation.workspace_id,
      userId: invitation.invited_by,
      type: 'invitation_accepted',
      title: 'Your invitation was accepted',
      body: `${req.user.name} joined the workspace.`,
      data: { workspace_id: invitation.workspace_id },
    });
    return plain(tx.prepare('SELECT id, name, slug, owner_id, created_at FROM workspaces WHERE id = ?').get(invitation.workspace_id));
  });

  res.json({ workspace: { ...workspace, role: acceptedRole } });
});

router.get('/notifications', (req, res) => {
  const unreadOnly = req.query.unread === '1';
  const { items, pagination } = paginate(listNotifications(getDb(), req.user.id, { unreadOnly, limit: 100 }), req.query);
  res.json({
    notifications: items,
    pagination,
    unread_count: unreadCount(getDb(), req.user.id),
  });
});

router.patch('/notifications/read-all', (req, res) => {
  const changed = markAllNotificationsRead(getDb(), req.user.id);
  res.json({ success: true, updated: changed });
});

router.patch('/notifications/:id/read', (req, res) => {
  const notification = markNotificationRead(getDb(), Number(req.params.id), req.user.id);
  if (!notification) throw notFound('Notification not found');
  res.json({ notification });
});

router.get('/push/vapid-public-key', (req, res) => {
  res.json({ publicKey: globalThis.__FAIRSPLIT_ENV__?.VAPID_PUBLIC_KEY || '' });
});

router.post('/push/subscriptions', (req, res) => {
  const endpoint = str(req.body?.endpoint, 'Push endpoint', { min: 10, max: 2000 });
  const p256dh = str(req.body?.keys?.p256dh, 'Push key', { min: 20, max: 500 });
  const auth = str(req.body?.keys?.auth, 'Push auth', { min: 10, max: 500 });
  const userAgent = str(req.headers['user-agent'] || '', 'User agent', { max: 500, optional: true });
  const db = getDb();
  db.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id, endpoint) DO UPDATE SET
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       user_agent = excluded.user_agent,
       updated_at = datetime('now')`,
  ).run(req.user.id, endpoint, p256dh, auth, userAgent);
  res.status(201).json({ subscribed: true });
});

router.delete('/push/subscriptions', (req, res) => {
  const endpoint = str(req.body?.endpoint, 'Push endpoint', { min: 10, max: 2000 });
  const result = getDb()
    .prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?')
    .run(req.user.id, endpoint);
  res.json({ subscribed: false, deleted: Number(result.changes) });
});

// Everything below needs a resolved tenant context.
router.use(workspaceContext);

router.get('/workspace', (req, res) => {
  const db = getDb();
  res.json({
    workspace: req.workspace,
    unread_count: unreadCount(db, req.user.id),
  });
});

router.patch('/workspace', requireRole('owner', 'admin'), (req, res) => {
  const name = str(req.body?.name, 'Workspace name', { min: 2, max: 80 });
  const db = getDb();
  const workspace = transaction(() => {
    db.prepare('UPDATE workspaces SET name = ? WHERE id = ?').run(name, req.workspace.id);
    recordAudit(db, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'workspace.renamed',
      targetType: 'workspace',
      targetId: req.workspace.id,
      metadata: { name },
      ipAddress: req.ip,
    });
    return plain(db.prepare('SELECT id, name, slug, owner_id, created_at FROM workspaces WHERE id = ?').get(req.workspace.id));
  });
  res.json({ workspace: { ...workspace, role: req.workspace.role } });
});

router.get('/workspace/members', (req, res) => {
  const members = getDb()
    .prepare(
      `SELECT u.id AS user_id, u.name, u.email, wm.role, wm.joined_at
       FROM workspace_members wm JOIN users u ON u.id = wm.user_id
       WHERE wm.workspace_id = ?
       ORDER BY CASE wm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'member' THEN 2 ELSE 3 END, u.name COLLATE NOCASE`,
    )
    .all(req.workspace.id)
    .map(plain);
  res.json({ members });
});

router.patch('/workspace/members/:userId', requireRole('owner'), (req, res) => {
  const userId = Number(req.params.userId);
  if (userId === req.user.id) throw badRequest('You cannot change your own role');
  const role = oneOf(req.body?.role, ['admin', 'member', 'viewer'], 'Role');
  const db = getDb();
  const member = plain(
    db.prepare('SELECT * FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(req.workspace.id, userId),
  );
  if (!member) throw notFound('Workspace member not found');

  const updated = transaction(() => {
    db.prepare('UPDATE workspace_members SET role = ? WHERE id = ?').run(role, member.id);
    recordAudit(db, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'workspace.role_changed',
      targetType: 'user',
      targetId: userId,
      metadata: { from: member.role, to: role },
      ipAddress: req.ip,
    });
    notifyUser(db, {
      workspaceId: req.workspace.id,
      userId,
      type: 'role_changed',
      title: `Your role changed to ${role}`,
      body: `Your access in ${req.workspace.name} was updated.`,
      data: { workspace_id: req.workspace.id, role },
    });
    return plain(db.prepare('SELECT * FROM workspace_members WHERE id = ?').get(member.id));
  });

  res.json({ member: updated });
});

router.delete('/workspace/members/:userId', requireRole('owner'), (req, res) => {
  const userId = Number(req.params.userId);
  if (userId === req.user.id) throw badRequest('The workspace owner cannot be removed');
  const db = getDb();
  const member = plain(
    db.prepare('SELECT * FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(req.workspace.id, userId),
  );
  if (!member) throw notFound('Workspace member not found');

  transaction(() => {
    db.prepare('DELETE FROM workspace_members WHERE id = ?').run(member.id);
    recordAudit(db, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'workspace.member_removed',
      targetType: 'user',
      targetId: userId,
      ipAddress: req.ip,
    });
  });

  res.json({ success: true });
});

router.post('/workspace/invitations', requireRole('owner', 'admin'), (req, res) => {
  const mail = email(req.body?.email);
  const role = oneOf(req.body?.role || 'member', ['admin', 'member', 'viewer'], 'Role');
  const db = getDb();

  const invitation = transaction((tx) => {
    const alreadyMember = tx
      .prepare(
        `SELECT wm.id FROM workspace_members wm JOIN users u ON u.id = wm.user_id
         WHERE wm.workspace_id = ? AND u.email = ?`,
      )
      .get(req.workspace.id, mail);
    if (alreadyMember) throw conflict('This person is already in the workspace');

    const pending = tx
      .prepare('SELECT id FROM invitations WHERE workspace_id = ? AND email = ? AND accepted_at IS NULL AND expires_at > datetime(\'now\')')
      .get(req.workspace.id, mail);
    if (pending) throw conflict('An invitation is already pending for this email');

    const token = randomBytes(24).toString('hex');
    const expiresAt = sqlStamp(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000));
    const result = tx
      .prepare(
        `INSERT INTO invitations (workspace_id, email, role, token, invited_by, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(req.workspace.id, mail, role, token, req.user.id, expiresAt);
    const id = Number(result.lastInsertRowid);
    let acceptUrl = `/register?invite=${token}`;
    try {
      acceptUrl = appUrl(acceptUrl, globalThis.__FAIRSPLIT_ENV__ || {}).toString();
    } catch {
      // Keep the relative link when APP_URL is not configured locally.
    }
    tx.prepare(
      `INSERT INTO notification_outbox (workspace_id, user_id, channel, subject, body, recipient_email)
       VALUES (?, NULL, 'email', ?, ?, ?)`,
    ).run(
      req.workspace.id,
      `Invitation to ${req.workspace.name}`,
      `${req.user.name} invited you to join ${req.workspace.name} as ${role}. Accept: ${acceptUrl}`,
      mail,
    );
    recordAudit(tx, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'workspace.invitation_sent',
      targetType: 'invitation',
      targetId: id,
      metadata: { email: mail, role },
      ipAddress: req.ip,
    });
    return plain(tx.prepare('SELECT * FROM invitations WHERE id = ?').get(id));
  });

  res.status(201).json({ invitation: { ...invitation, accept_url: `/register?invite=${invitation.token}` } });
});

router.get('/workspace/invitations', requireRole('owner', 'admin'), (req, res) => {
  const invitations = getDb()
    .prepare(
      `SELECT i.*, u.name AS invited_by_name
       FROM invitations i JOIN users u ON u.id = i.invited_by
       WHERE i.workspace_id = ?
       ORDER BY i.id DESC LIMIT 50`,
    )
    .all(req.workspace.id)
    .map(plain);
  res.json({ invitations });
});

router.get('/workspace/audit', requireRole('owner', 'admin'), (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const { items, pagination } = paginate(listAudit(getDb(), req.workspace.id, limit), req.query);
  res.json({ events: items, pagination });
});

router.get('/workspace/outbox', requireRole('owner', 'admin'), (req, res) => {
  const outbox = getDb()
    .prepare('SELECT * FROM notification_outbox WHERE workspace_id = ? ORDER BY id DESC LIMIT 100')
    .all(req.workspace.id)
    .map(plain);
  const { items, pagination } = paginate(outbox, req.query);
  res.json({ outbox: items, pagination });
});

router.post('/workspace/outbox/process', requireRole('owner', 'admin'), async (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.body?.limit) || 25));
  const delivery = await processOutbox(getDb(), { workspaceId: req.workspace.id, limit });
  res.json({ delivery });
});

router.post('/workspace/digest/run', requireRole('owner', 'admin'), async (req, res) => {
  const digest = queueWeeklyDigests(getDb(), {
    force: req.body?.force === true,
    workspaceId: req.workspace.id,
  });
  const delivery = req.body?.deliver === false
    ? null
    : await processOutbox(getDb(), { workspaceId: req.workspace.id, limit: 100 });
  res.json({ digest, delivery });
});

export default router;
