import { Router } from '../http/router.js';
import { getDb, plain } from '../db.js';
import { authRequired } from '../middleware/auth.js';
import { workspaceContext, requireRole } from '../middleware/workspace.js';
import { badRequest, forbidden, notFound } from '../utils/errors.js';
import { integer, isoDate, oneOf, str } from '../utils/validate.js';
import { recordAudit } from '../services/audit.js';
import { FREQUENCIES, listRecurring, runDueRecurring, todayIso } from '../services/recurring.js';
import { canManageGroup, findMember, getGroupForUser, getMembers, transaction } from './helpers.js';
import { CATEGORIES } from './expenses.js';

const router = Router();
router.use(authRequired, workspaceContext);

function parseMemberIds(value, groupId) {
  if (!Array.isArray(value) || value.length === 0) {
    throw badRequest('Choose at least one member to split this expense with');
  }
  const ids = [...new Set(value.map((item) => integer(item, 'Split member', { min: 1 })))];
  const allowed = new Set(getMembers(groupId).map((member) => member.id));
  for (const id of ids) {
    if (!allowed.has(id)) throw badRequest('A split member does not belong to this group');
  }
  return ids;
}

function withParsedMembers(schedule) {
  if (!schedule) return schedule;
  let memberIds = [];
  try {
    memberIds = JSON.parse(schedule.member_ids || '[]');
  } catch {
    memberIds = [];
  }
  return { ...schedule, member_ids: memberIds };
}

function scheduleForUser(scheduleId, req) {
  const schedule = plain(getDb().prepare('SELECT * FROM recurring_expenses WHERE id = ?').get(Number(scheduleId)));
  if (!schedule) throw notFound('Recurring expense not found');
  const group = getGroupForUser(schedule.group_id, req);
  if (schedule.created_by !== req.user.id && !canManageGroup(group, req)) {
    throw forbidden('Only the person who created this schedule or a group admin can change it');
  }
  return { schedule, group };
}

router.get('/groups/:id/recurring', (req, res) => {
  const groupId = Number(req.params.id);
  getGroupForUser(groupId, req);
  res.json({ recurring: listRecurring(groupId) });
});

router.post('/groups/:id/recurring', (req, res) => {
  if (req.workspace.role === 'viewer') throw forbidden('Viewers cannot schedule expenses');
  const groupId = Number(req.params.id);
  const group = getGroupForUser(groupId, req);
  const title = str(req.body?.title, 'Expense title', { min: 2, max: 120 });
  const amount = integer(req.body?.amount, 'Amount', { min: 1, max: 100_000_000_000 });
  const category = oneOf(req.body?.category || 'other', CATEGORIES, 'Category');
  const payerId = integer(req.body?.payer_id, 'Payer', { min: 1 });
  findMember(groupId, payerId, 'Payer');
  const memberIds = parseMemberIds(req.body?.member_ids, groupId);
  const frequency = oneOf(req.body?.frequency, FREQUENCIES, 'Frequency');
  const startDate = isoDate(req.body?.start_date, 'Start date');
  const endDate = req.body?.end_date ? isoDate(req.body.end_date, 'End date') : null;
  if (endDate && endDate < startDate) throw badRequest('End date must be on or after the start date');
  const note = str(req.body?.note, 'Note', { max: 500, optional: true });

  const db = getDb();
  const schedule = transaction((tx) => {
    const result = tx
      .prepare(
        `INSERT INTO recurring_expenses
           (workspace_id, group_id, title, amount, category, payer_id, member_ids,
            frequency, start_date, next_run_date, end_date, note, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        req.workspace.id,
        groupId,
        title,
        amount,
        category,
        payerId,
        JSON.stringify(memberIds),
        frequency,
        startDate,
        startDate,
        endDate,
        note,
        req.user.id,
      );
    const id = Number(result.lastInsertRowid);
    recordAudit(tx, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'recurring_expense.created',
      targetType: 'recurring_expense',
      targetId: id,
      metadata: { group_id: groupId, title, amount, frequency },
      ipAddress: req.ip,
    });
    return tx.prepare('SELECT * FROM recurring_expenses WHERE id = ?').get(id);
  });

  res.status(201).json({ recurring: withParsedMembers(plain(schedule)) });
});

router.patch('/recurring/:id', (req, res) => {
  if (req.workspace.role === 'viewer') throw forbidden('Viewers cannot change schedules');
  const { schedule } = scheduleForUser(req.params.id, req);
  if (typeof req.body?.active !== 'boolean') throw badRequest('Active must be true or false');

  const updated = transaction((tx) => {
    tx.prepare(
      `UPDATE recurring_expenses
       SET active = ?, last_error = NULL, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(req.body.active ? 1 : 0, schedule.id);
    recordAudit(tx, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: req.body.active ? 'recurring_expense.resumed' : 'recurring_expense.paused',
      targetType: 'recurring_expense',
      targetId: schedule.id,
      metadata: { group_id: schedule.group_id, title: schedule.title },
      ipAddress: req.ip,
    });
    return tx.prepare('SELECT * FROM recurring_expenses WHERE id = ?').get(schedule.id);
  });

  res.json({ recurring: withParsedMembers(plain(updated)) });
});

router.delete('/recurring/:id', (req, res) => {
  if (req.workspace.role === 'viewer') throw forbidden('Viewers cannot delete schedules');
  const { schedule } = scheduleForUser(req.params.id, req);
  transaction((tx) => {
    tx.prepare('DELETE FROM recurring_expenses WHERE id = ?').run(schedule.id);
    recordAudit(tx, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'recurring_expense.deleted',
      targetType: 'recurring_expense',
      targetId: schedule.id,
      metadata: { group_id: schedule.group_id, title: schedule.title },
      ipAddress: req.ip,
    });
  });
  res.json({ success: true, deleted: true });
});

/** Owners and admins can materialise due schedules on demand. */
router.post('/workspace/recurring/run', requireRole('owner', 'admin'), (req, res) => {
  const today = req.body?.today ? isoDate(req.body.today, 'Run date') : todayIso();
  res.json({ run: runDueRecurring({ workspaceId: req.workspace.id, today, limit: 200 }) });
});

export default router;
