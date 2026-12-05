import { Router } from '../http/router.js';
import { getDb, plain } from '../db.js';
import { authRequired } from '../middleware/auth.js';
import { workspaceContext } from '../middleware/workspace.js';
import { conflict, forbidden, notFound } from '../utils/errors.js';
import { integer, isoDate, oneOf, str } from '../utils/validate.js';
import { calculateSplits } from '../services/splits.js';
import { recordExpenseEntries, reverseExpense } from '../services/ledger.js';
import { recordAudit } from '../services/audit.js';
import { notifyGroup } from '../services/notifications.js';
import { notifyBudgetAlerts } from '../services/budgets.js';
import { getIdempotentResponse, getIdempotencyKey, storeIdempotentResponse } from '../services/idempotency.js';
import { paginate } from '../utils/pagination.js';
import { canManageGroup, findMember, getExpenses, getGroupForUser, getMembers, transaction } from './helpers.js';

const router = Router();
router.use(authRequired, workspaceContext);

export const CATEGORIES = ['food', 'travel', 'stay', 'shopping', 'bills', 'entertainment', 'health', 'other'];

router.get('/groups/:id/expenses', (req, res) => {
  const groupId = Number(req.params.id);
  getGroupForUser(groupId, req);
  const { items, pagination } = paginate(getExpenses(groupId), req.query);
  res.json({ expenses: items, pagination });
});

router.post('/groups/:id/expenses', (req, res) => {
  if (req.workspace.role === 'viewer') throw forbidden('Viewers cannot add expenses');
  const groupId = Number(req.params.id);
  const group = getGroupForUser(groupId, req);
  const db = getDb();

  const idempotencyKey = getIdempotencyKey(req);
  const endpoint = `expenses:${groupId}`;
  const cached = getIdempotentResponse(db, req.workspace.id, idempotencyKey, endpoint);
  if (cached) return res.status(cached.status).json(cached.body);

  const title = str(req.body?.title, 'Expense title', { min: 2, max: 120 });
  const amount = integer(req.body?.amount, 'Amount', { min: 1, max: 100_000_000_000 });
  const category = oneOf(req.body?.category || 'other', CATEGORIES, 'Category');
  const expenseDate = isoDate(req.body?.expense_date, 'Expense date');
  const note = str(req.body?.note, 'Note', { max: 500, optional: true });
  const payerId = integer(req.body?.payer_id, 'Payer', { min: 1 });
  findMember(groupId, payerId, 'Payer');

  const members = getMembers(groupId);
  const allowedIds = new Set(members.map((member) => member.id));
  const splits = calculateSplits(amount, req.body?.split_mode, req.body?.splits, allowedIds);

  const expense = transaction((tx) => {
    const result = tx
      .prepare(
        `INSERT INTO expenses (group_id, payer_id, title, amount, category, expense_date, note, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(groupId, payerId, title, amount, category, expenseDate, note, req.user.id);
    const id = Number(result.lastInsertRowid);

    const insertSplit = tx.prepare('INSERT INTO expense_splits (expense_id, member_id, amount) VALUES (?, ?, ?)');
    for (const split of splits) insertSplit.run(id, split.member_id, split.amount);

    recordExpenseEntries(tx, {
      workspaceId: req.workspace.id,
      groupId,
      expenseId: id,
      payerId,
      splits,
      amount,
      category,
      description: title,
      occurredAt: expenseDate,
      createdBy: req.user.id,
    });
    recordAudit(tx, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'expense.created',
      targetType: 'expense',
      targetId: id,
      metadata: { group_id: groupId, title, amount, category, split_mode: req.body?.split_mode },
      ipAddress: req.ip,
    });
    notifyGroup(tx, {
      workspaceId: req.workspace.id,
      groupId,
      actorId: req.user.id,
      type: 'expense_added',
      title: `New expense in ${group.name}`,
      body: `${req.user.name} added “${title}”.`,
      data: { group_id: groupId, expense_id: id },
    });
    notifyBudgetAlerts(tx, { groupId, workspaceId: req.workspace.id, expenseDate });

    const created = plain(tx.prepare('SELECT * FROM expenses WHERE id = ?').get(id));
    const body = { expense: { ...created, splits } };
    storeIdempotentResponse(tx, req.workspace.id, idempotencyKey, endpoint, 201, body);
    return body;
  });

  res.status(201).json(expense);
});

router.delete('/expenses/:expenseId', (req, res) => {
  const db = getDb();
  const expense = plain(db.prepare('SELECT * FROM expenses WHERE id = ?').get(Number(req.params.expenseId)));
  if (!expense) throw notFound('Expense not found');

  const group = getGroupForUser(expense.group_id, req);
  if (expense.created_by !== req.user.id && !canManageGroup(group, req)) {
    throw forbidden('Only the person who added this expense or a group admin can reverse it');
  }
  if (expense.reversed_at) throw conflict('This expense has already been reversed');

  transaction((tx) => {
    reverseExpense(tx, { expenseId: expense.id, createdBy: req.user.id });
    recordAudit(tx, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'expense.reversed',
      targetType: 'expense',
      targetId: expense.id,
      metadata: { group_id: group.id, title: expense.title },
      ipAddress: req.ip,
    });
    notifyGroup(tx, {
      workspaceId: req.workspace.id,
      groupId: group.id,
      actorId: req.user.id,
      type: 'expense_reversed',
      title: `Expense reversed in ${group.name}`,
      body: `${req.user.name} reversed “${expense.title}”.`,
      data: { group_id: group.id, expense_id: expense.id },
    });
  });

  res.json({ success: true, reversed: true });
});

export default router;
