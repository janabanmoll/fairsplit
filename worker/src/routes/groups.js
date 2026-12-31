import { randomInt } from '../random.js';
import { Router } from '../http/router.js';
import { getDb, plain } from '../db.js';
import { authRequired } from '../middleware/auth.js';
import { workspaceContext } from '../middleware/workspace.js';
import { conflict, forbidden, notFound } from '../utils/errors.js';
import { email, integer, oneOf, str } from '../utils/validate.js';
import {
  canManageGroup,
  getGroupData,
  getGroupForUser,
  getMembers,
  getSettlements,
  transaction,
} from './helpers.js';
import { balancesWithMembers } from '../services/balances.js';
import { getLedger } from '../services/ledger.js';
import { recordAudit } from '../services/audit.js';
import { notifyGroup, notifyUser } from '../services/notifications.js';
import { getIdempotentResponse, getIdempotencyKey, storeIdempotentResponse } from '../services/idempotency.js';
import { paginate } from '../utils/pagination.js';
import { CURRENCY_CODES } from '../utils/currencies.js';

const router = Router();
router.use(authRequired, workspaceContext);

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function inviteCode() {
  return Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
}

function addCurrentUserUpiIds(suggestions, groupId, myMemberId, currency) {
  const payableSuggestions = suggestions.filter((suggestion) => suggestion.from_id === myMemberId);
  if (currency !== 'INR' || payableSuggestions.length === 0) return suggestions;

  const upiIdsByMember = new Map(
    getDb()
      .prepare(
        `SELECT m.id, u.upi_id
         FROM members m
         LEFT JOIN users u ON u.id = m.user_id
         WHERE m.group_id = ? AND m.removed_at IS NULL`,
      )
      .all(groupId)
      .map((member) => [member.id, member.upi_id]),
  );

  return suggestions.map((suggestion) => (
    suggestion.from_id === myMemberId
      ? { ...suggestion, to_upi_id: upiIdsByMember.get(suggestion.to_id) || '' }
      : suggestion
  ));
}

router.get('/', (req, res) => {
  const db = getDb();
  const archived = req.query.archived === 'true';
  const groups = db
    .prepare(
      `SELECT g.*, m.id AS my_member_id,
              (SELECT COUNT(*) FROM members WHERE group_id = g.id AND removed_at IS NULL) AS member_count,
              (SELECT COALESCE(SUM(amount), 0) FROM expenses WHERE group_id = g.id AND reversed_at IS NULL) AS total_spent
       FROM groups g
       JOIN members m ON m.group_id = g.id AND m.user_id = ? AND m.removed_at IS NULL
       WHERE g.workspace_id = ? AND ${archived ? 'g.archived_at IS NOT NULL' : 'g.archived_at IS NULL'}
       ORDER BY g.created_at DESC, g.id DESC`,
    )
    .all(req.user.id, req.workspace.id)
    .map(plain)
    .map((group) => {
      const data = getGroupData(group.id);
      return {
        ...group,
        my_balance: data.balances.get(group.my_member_id) || 0,
        category_count: data.stats.by_category.length,
        members: data.members,
      };
    });

  const { items, pagination } = paginate(groups, req.query);
  res.json({ groups: items, pagination });
});

router.post('/', (req, res) => {
  if (req.workspace.role === 'viewer') throw forbidden('Viewers cannot create groups');
  const name = str(req.body?.name, 'Group name', { min: 2, max: 80 });
  const description = str(req.body?.description, 'Description', { max: 240, optional: true });
  const currency = oneOf(req.body?.currency || 'INR', CURRENCY_CODES, 'Currency');
  const db = getDb();

  const idempotencyKey = getIdempotencyKey(req);
  const cached = getIdempotentResponse(db, req.workspace.id, idempotencyKey, 'groups:create');
  if (cached) return res.status(cached.status).json(cached.body);

  const group = transaction(() => {
    const result = db
      .prepare('INSERT INTO groups (name, description, owner_id, invite_code, workspace_id, currency) VALUES (?, ?, ?, ?, ?, ?)')
      .run(name, description, req.user.id, inviteCode(), req.workspace.id, currency);
    const id = Number(result.lastInsertRowid);
    db.prepare('INSERT INTO members (group_id, user_id, name, email) VALUES (?, ?, ?, ?)').run(id, req.user.id, req.user.name, req.user.email);
    recordAudit(db, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'group.created',
      targetType: 'group',
      targetId: id,
      metadata: { name, currency },
      ipAddress: req.ip,
    });
    const created = plain(db.prepare('SELECT * FROM groups WHERE id = ?').get(id));
    const body = { group: { ...created, my_member_id: getMembers(created.id).find((m) => m.user_id === req.user.id)?.id } };
    storeIdempotentResponse(db, req.workspace.id, idempotencyKey, 'groups:create', 201, body);
    return body;
  });

  res.status(201).json(group);
});

router.post('/join', (req, res) => {
  const code = str(req.body?.code, 'Invite code', { min: 4, max: 12 }).toUpperCase();
  const db = getDb();
  const group = plain(db.prepare('SELECT * FROM groups WHERE invite_code = ?').get(code));
  if (!group) throw notFound('No group found with that invite code');
  if (group.archived_at) throw conflict('This group is archived and cannot be joined');

  const targetWorkspace = plain(db.prepare('SELECT * FROM workspaces WHERE id = ?').get(group.workspace_id));
  if (!targetWorkspace) throw notFound('The group’s workspace no longer exists');

  const joined = transaction(() => {
    const existingMembership = db
      .prepare('SELECT id FROM workspace_members WHERE workspace_id = ? AND user_id = ?')
      .get(group.workspace_id, req.user.id);
    if (!existingMembership) {
      db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)').run(group.workspace_id, req.user.id, 'member');
      recordAudit(db, {
        workspaceId: group.workspace_id,
        userId: req.user.id,
        action: 'workspace.joined',
        targetType: 'workspace',
        targetId: group.workspace_id,
        metadata: { via: 'group_invite', code },
        ipAddress: req.ip,
      });
    }

    const existingMember = db
      .prepare('SELECT id, removed_at FROM members WHERE group_id = ? AND user_id = ?')
      .get(group.id, req.user.id);
    if (existingMember?.removed_at) {
      db.prepare('UPDATE members SET removed_at = NULL WHERE id = ?').run(existingMember.id);
      recordAudit(db, {
        workspaceId: group.workspace_id,
        userId: req.user.id,
        action: 'group.rejoined',
        targetType: 'group',
        targetId: group.id,
        ipAddress: req.ip,
      });
    } else if (!existingMember) {
      db.prepare('INSERT INTO members (group_id, user_id, name, email) VALUES (?, ?, ?, ?)').run(group.id, req.user.id, req.user.name, req.user.email);
      recordAudit(db, {
        workspaceId: group.workspace_id,
        userId: req.user.id,
        action: 'group.joined',
        targetType: 'group',
        targetId: group.id,
        ipAddress: req.ip,
      });
    }

    return plain(db.prepare('SELECT * FROM groups WHERE id = ?').get(group.id));
  });

  res.json({
    group: { ...joined, my_member_id: getMembers(group.id).find((m) => m.user_id === req.user.id)?.id },
    workspace_id: group.workspace_id,
  });
});

router.get('/:id', (req, res) => {
  const groupId = Number(req.params.id);
  const group = getGroupForUser(groupId, req);
  const data = getGroupData(groupId);
  res.json({
    group,
    ...data,
    suggestions: addCurrentUserUpiIds(data.suggestions, groupId, group.my_member_id, group.currency),
  });
});

router.post('/:id/archive', (req, res) => {
  const group = getGroupForUser(Number(req.params.id), req, { allowArchivedMutation: true });
  if (!canManageGroup(group, req)) throw forbidden('Only the group owner or a workspace admin can archive this group');
  if (group.archived_at) throw conflict('This group is already archived');

  transaction((db) => {
    db.prepare("UPDATE groups SET archived_at = datetime('now') WHERE id = ?").run(group.id);
    recordAudit(db, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'group.archived',
      targetType: 'group',
      targetId: group.id,
      metadata: { name: group.name },
      ipAddress: req.ip,
    });
  });
  res.json({ success: true, archived: true });
});

router.post('/:id/restore', (req, res) => {
  const group = getGroupForUser(Number(req.params.id), req, { allowArchivedMutation: true });
  if (!canManageGroup(group, req)) throw forbidden('Only the group owner or a workspace admin can restore this group');
  if (!group.archived_at) throw conflict('This group is not archived');

  transaction((db) => {
    db.prepare('UPDATE groups SET archived_at = NULL WHERE id = ?').run(group.id);
    recordAudit(db, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'group.restored',
      targetType: 'group',
      targetId: group.id,
      metadata: { name: group.name },
      ipAddress: req.ip,
    });
  });
  res.json({ success: true, restored: true });
});

router.get('/:id/activity', (req, res) => {
  const groupId = Number(req.params.id);
  const group = getGroupForUser(groupId, req);
  const limit = req.query.limit === undefined
    ? 50
    : integer(req.query.limit, 'Activity limit', { min: 1, max: 100 });
  const activity = getDb().prepare(
    `SELECT a.id, a.action, a.target_type, a.target_id, a.actor_user_id,
            COALESCE(u.name, 'Former member') AS actor_name,
            a.metadata, a.created_at, e.title AS expense_title, c.body AS comment_body
     FROM audit_log a
     LEFT JOIN users u ON u.id = a.actor_user_id
     LEFT JOIN expenses e ON e.id = CASE
       WHEN a.target_type = 'expense' THEN a.target_id
       ELSE json_extract(a.metadata, '$.expense_id')
     END
     LEFT JOIN expense_comments c ON c.id = json_extract(a.metadata, '$.comment_id')
     WHERE a.workspace_id = ?
       AND (
         (a.target_type = 'group' AND a.target_id = ?)
         OR json_extract(a.metadata, '$.group_id') = ?
       )
     ORDER BY a.created_at DESC, a.id DESC
     LIMIT ?`,
  ).all(group.workspace_id, groupId, groupId, limit).map((row) => ({
    id: row.id,
    action: row.action,
    target_type: row.target_type,
    target_id: row.target_id,
    actor_user_id: row.actor_user_id,
    actor_name: row.actor_name,
    metadata: JSON.parse(row.metadata || '{}'),
    created_at: row.created_at,
    expense_title: row.expense_title,
    comment_body: row.comment_body,
  }));
  res.json({ activity });
});

router.post('/:id/members', (req, res) => {
  const groupId = Number(req.params.id);
  const group = getGroupForUser(groupId, req);
  if (!canManageGroup(group, req)) throw forbidden('You cannot add members to this group');

  const name = str(req.body?.name, 'Member name', { min: 2, max: 60 });
  const mail = email(req.body?.email, { optional: true });
  const db = getDb();

  const linkedUser = mail ? plain(db.prepare('SELECT id, name, email FROM users WHERE email = ?').get(mail)) : null;

  const member = transaction(() => {
    if (mail) {
      const clash = db.prepare('SELECT id FROM members WHERE group_id = ? AND email = ? AND removed_at IS NULL').get(groupId, mail);
      if (clash) throw conflict('This person is already in the group');
    }
    if (linkedUser) {
      const clash = db.prepare('SELECT id FROM members WHERE group_id = ? AND user_id = ? AND removed_at IS NULL').get(groupId, linkedUser.id);
      if (clash) throw conflict('This person is already in the group');
    }

    const alreadyInWorkspace = linkedUser
      ? db.prepare('SELECT id FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(req.workspace.id, linkedUser.id)
      : null;
    if (linkedUser && !alreadyInWorkspace) {
      db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)').run(req.workspace.id, linkedUser.id, 'member');
    }
    const removedMember = linkedUser
      ? db.prepare('SELECT id FROM members WHERE group_id = ? AND user_id = ? AND removed_at IS NOT NULL').get(groupId, linkedUser.id)
        || db.prepare('SELECT id FROM members WHERE group_id = ? AND email = ? AND removed_at IS NOT NULL').get(groupId, mail)
      : mail
        ? db.prepare('SELECT id FROM members WHERE group_id = ? AND email = ? AND removed_at IS NOT NULL').get(groupId, mail)
        : null;
    let id;
    if (removedMember) {
      id = Number(removedMember.id);
      db.prepare('UPDATE members SET user_id = ?, name = ?, email = ?, removed_at = NULL WHERE id = ?')
        .run(linkedUser?.id || null, linkedUser?.name || name, mail, id);
    } else {
      const result = db
        .prepare('INSERT INTO members (group_id, user_id, name, email) VALUES (?, ?, ?, ?)')
        .run(groupId, linkedUser?.id || null, linkedUser?.name || name, mail);
      id = Number(result.lastInsertRowid);
    }
    recordAudit(db, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: removedMember ? 'group.member_reactivated' : 'group.member_added',
      targetType: 'member',
      targetId: id,
      metadata: { group_id: groupId, name: linkedUser?.name || name },
      ipAddress: req.ip,
    });
    if (linkedUser) {
      notifyUser(db, {
        workspaceId: req.workspace.id,
        userId: linkedUser.id,
        type: 'group_invite',
        title: `You were added to ${group.name}`,
        body: `${req.user.name} added you as a group member.`,
        data: { group_id: groupId },
      });
    }
    return plain(db.prepare('SELECT id, group_id, user_id, name, email FROM members WHERE id = ?').get(id));
  });

  res.status(201).json({ member });
});

router.delete('/:id/members/:memberId', (req, res) => {
  const groupId = Number(req.params.id);
  const group = getGroupForUser(groupId, req);
  if (!canManageGroup(group, req)) throw forbidden('Only the group owner or a workspace admin can remove group members');

  const memberId = integer(req.params.memberId, 'Member', { min: 1 });
  const member = plain(
    getDb().prepare('SELECT * FROM members WHERE id = ? AND group_id = ? AND removed_at IS NULL').get(memberId, groupId),
  );
  if (!member) throw notFound('Group member not found');
  if (member.user_id === group.owner_id) throw conflict('The group owner cannot be removed');

  const data = getGroupData(groupId);
  const balance = data.balances.get(member.id) || 0;
  if (balance !== 0) throw conflict('Settle this member’s balance before removing them');
  if (data.members.length <= 1) throw conflict('A group must keep at least one member');

  const schedules = getDb().prepare(
    'SELECT payer_id, member_ids FROM recurring_expenses WHERE group_id = ?',
  ).all(groupId);
  const usedBySchedule = schedules.some((schedule) => {
    if (schedule.payer_id === member.id) return true;
    try {
      return JSON.parse(schedule.member_ids).includes(member.id);
    } catch {
      throw conflict('A recurring schedule could not be verified; update it before removing this member');
    }
  });
  if (usedBySchedule) throw conflict('Delete or replace this member’s recurring schedules before removing them');

  transaction((db) => {
    db.prepare('UPDATE members SET removed_at = datetime(\'now\') WHERE id = ? AND removed_at IS NULL').run(member.id);
    recordAudit(db, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'group.member_removed',
      targetType: 'member',
      targetId: member.id,
      metadata: { group_id: groupId, name: member.name, balance },
      ipAddress: req.ip,
    });
    notifyGroup(db, {
      workspaceId: req.workspace.id,
      groupId,
      actorId: req.user.id,
      type: 'group_member_removed',
      title: `Member removed from ${group.name}`,
      body: `${member.name} was removed from the group.`,
      data: { group_id: groupId, member_id: member.id },
    });
  });

  res.json({ success: true, removed: true, member_id: member.id, balance });
});

router.delete('/:id', (req, res) => {
  const group = getGroupForUser(Number(req.params.id), req);
  if (!canManageGroup(group, req)) throw forbidden('Only the group owner or a workspace admin can delete this group');

  transaction((db) => {
    recordAudit(db, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'group.deleted',
      targetType: 'group',
      targetId: group.id,
      metadata: { name: group.name },
      ipAddress: req.ip,
    });
    db.prepare('DELETE FROM groups WHERE id = ?').run(group.id);
  });

  res.json({ success: true });
});

router.get('/:id/balances', (req, res) => {
  const groupId = Number(req.params.id);
  const group = getGroupForUser(groupId, req);
  const data = getGroupData(groupId);
  res.json({ balances: balancesWithMembers(data.members, data.balances), my_member_id: group.my_member_id });
});

router.get('/:id/suggestions', (req, res) => {
  const groupId = Number(req.params.id);
  const group = getGroupForUser(groupId, req);
  const { suggestions } = getGroupData(groupId);
  res.json({
    suggestions: addCurrentUserUpiIds(suggestions, groupId, group.my_member_id, group.currency),
  });
});

router.get('/:id/settlements', (req, res) => {
  const groupId = Number(req.params.id);
  getGroupForUser(groupId, req);
  const { items, pagination } = paginate(getSettlements(groupId), req.query);
  res.json({ settlements: items, pagination });
});

router.get('/:id/stats', (req, res) => {
  const groupId = Number(req.params.id);
  getGroupForUser(groupId, req);
  res.json({ stats: getGroupData(groupId).stats });
});

router.get('/:id/ledger', (req, res) => {
  const groupId = Number(req.params.id);
  getGroupForUser(groupId, req);
  const entries = getLedger(getDb(), groupId, 200);
  const { items, pagination } = paginate(entries, req.query);
  res.json({
    ledger: items,
    pagination,
    reversal_count: entries.filter((entry) => entry.reverses_entry_id).length,
  });
});

export default router;
