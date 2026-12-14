import { Router } from '../http/router.js';
import { getDb, plain } from '../db.js';
import { authRequired } from '../middleware/auth.js';
import { workspaceContext } from '../middleware/workspace.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/errors.js';
import { integer, isoDate, oneOf, str } from '../utils/validate.js';
import { calculateSplits } from '../services/splits.js';
import { calculateItemizedExpense } from '../services/itemizedExpenses.js';
import { recordExpenseEntries, replaceExpenseLedger, reverseExpense } from '../services/ledger.js';
import { recordAudit } from '../services/audit.js';
import { notifyGroup } from '../services/notifications.js';
import { notifyBudgetAlerts } from '../services/budgets.js';
import { getIdempotentResponse, getIdempotencyKey, storeIdempotentResponse } from '../services/idempotency.js';
import { paginate } from '../utils/pagination.js';
import {
  assertExpenseHasNoRemovedMembers,
  canManageGroup,
  findMember,
  getExpenses,
  getGroupForUser,
  getMembers,
  transaction,
} from './helpers.js';

const router = Router();
router.use(authRequired, workspaceContext);

export const CATEGORIES = ['food', 'travel', 'stay', 'shopping', 'bills', 'entertainment', 'health', 'other'];

router.get('/groups/:id/expenses', (req, res) => {
  const groupId = Number(req.params.id);
  getGroupForUser(groupId, req);
  const { items, pagination } = paginate(getExpenses(groupId), req.query);
  res.json({ expenses: items, pagination });
});

router.get('/expenses/:expenseId/comments', (req, res) => {
  const expenseId = Number(req.params.expenseId);
  const expense = plain(getDb().prepare('SELECT id, group_id FROM expenses WHERE id = ?').get(expenseId));
  if (!expense) throw notFound('Expense not found');
  getGroupForUser(expense.group_id, req);
  const comments = getDb()
    .prepare(
      `SELECT id, expense_id, user_id, author_name, body, created_at
       FROM expense_comments
       WHERE expense_id = ?
       ORDER BY created_at, id`,
    )
    .all(expenseId)
    .map(plain);
  res.json({ comments });
});

router.post('/expenses/:expenseId/comments', (req, res) => {
  if (req.workspace.role === 'viewer') throw forbidden('Viewers cannot add comments');
  const expenseId = Number(req.params.expenseId);
  const expense = plain(getDb().prepare('SELECT id, group_id FROM expenses WHERE id = ?').get(expenseId));
  if (!expense) throw notFound('Expense not found');
  getGroupForUser(expense.group_id, req);
  const body = str(req.body?.body, 'Comment', { max: 1000 });
  const comment = transaction((tx) => {
    const result = tx
      .prepare(
        `INSERT INTO expense_comments (expense_id, user_id, author_name, body)
         VALUES (?, ?, ?, ?)`,
      )
      .run(expenseId, req.user.id, req.user.name, body);
    const id = Number(result.lastInsertRowid);
    recordAudit(tx, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'expense.comment_added',
      targetType: 'expense',
      targetId: expenseId,
      metadata: { comment_id: id, group_id: expense.group_id },
      ipAddress: req.ip,
    });
    return plain(tx.prepare(
      `SELECT id, expense_id, user_id, author_name, body, created_at
       FROM expense_comments WHERE id = ?`,
    ).get(id));
  });
  res.status(201).json({ comment });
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
  const splitMode = oneOf(req.body?.split_mode, ['equal', 'amounts', 'percent', 'items'], 'Split mode');
  const itemized = splitMode === 'items'
    ? calculateItemizedExpense(req.body?.items, req.body?.tax_amount, req.body?.tip_amount, allowedIds)
    : null;
  if (itemized && itemized.amount !== amount) {
    throw badRequest('Expense amount must equal the item subtotal plus tax and tip');
  }
  const splits = itemized?.splits || calculateSplits(amount, splitMode, req.body?.splits, allowedIds);
  const taxAmount = itemized?.tax_amount || 0;
  const tipAmount = itemized?.tip_amount || 0;

  const expense = transaction((tx) => {
    const result = tx
      .prepare(
        `INSERT INTO expenses (group_id, payer_id, title, amount, category, expense_date, note, tax_amount, tip_amount, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(groupId, payerId, title, amount, category, expenseDate, note, taxAmount, tipAmount, req.user.id);
    const id = Number(result.lastInsertRowid);

    const insertSplit = tx.prepare('INSERT INTO expense_splits (expense_id, member_id, amount) VALUES (?, ?, ?)');
    for (const split of splits) insertSplit.run(id, split.member_id, split.amount);

    const storedItems = [];
    if (itemized) {
      const insertItem = tx.prepare(
        'INSERT INTO expense_items (expense_id, description, amount, position) VALUES (?, ?, ?, ?)',
      );
      const insertItemSplit = tx.prepare(
        'INSERT INTO expense_item_splits (item_id, member_id, amount) VALUES (?, ?, ?)',
      );
      itemized.items.forEach((item, position) => {
        const itemResult = insertItem.run(id, item.description, item.amount, position);
        const itemId = Number(itemResult.lastInsertRowid);
        for (const share of item.shares) insertItemSplit.run(itemId, share.member_id, share.amount);
        storedItems.push({ id: itemId, ...item });
      });
    }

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
      metadata: { group_id: groupId, title, amount, category, split_mode: splitMode },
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
    const body = { expense: { ...created, splits, items: storedItems } };
    storeIdempotentResponse(tx, req.workspace.id, idempotencyKey, endpoint, 201, body);
    return body;
  });

  res.status(201).json(expense);
});

router.patch('/expenses/:expenseId', (req, res) => {
  if (req.workspace.role === 'viewer') throw forbidden('Viewers cannot edit expenses');
  const db = getDb();
  const expense = plain(db.prepare('SELECT * FROM expenses WHERE id = ?').get(Number(req.params.expenseId)));
  if (!expense) throw notFound('Expense not found');

  const group = getGroupForUser(expense.group_id, req);
  if (expense.created_by !== req.user.id && !canManageGroup(group, req)) {
    throw forbidden('Only the person who added this expense or a group admin can edit it');
  }
  if (expense.reversed_at) throw conflict('A reversed expense cannot be edited');
  assertExpenseHasNoRemovedMembers(db, expense.id);

  const title = str(req.body?.title, 'Expense title', { min: 2, max: 120 });
  const amount = integer(req.body?.amount, 'Amount', { min: 1, max: 100_000_000_000 });
  const category = oneOf(req.body?.category || 'other', CATEGORIES, 'Category');
  const expenseDate = isoDate(req.body?.expense_date, 'Expense date');
  const note = str(req.body?.note, 'Note', { max: 500, optional: true });
  const payerId = integer(req.body?.payer_id, 'Payer', { min: 1 });
  findMember(expense.group_id, payerId, 'Payer');

  const members = getMembers(expense.group_id);
  const allowedIds = new Set(members.map((member) => member.id));
  const splitMode = oneOf(req.body?.split_mode, ['equal', 'amounts', 'percent', 'items'], 'Split mode');
  const itemized = splitMode === 'items'
    ? calculateItemizedExpense(req.body?.items, req.body?.tax_amount, req.body?.tip_amount, allowedIds)
    : null;
  if (itemized && itemized.amount !== amount) {
    throw badRequest('Expense amount must equal the item subtotal plus tax and tip');
  }
  const splits = itemized?.splits || calculateSplits(amount, splitMode, req.body?.splits, allowedIds);
  const taxAmount = itemized?.tax_amount || 0;
  const tipAmount = itemized?.tip_amount || 0;

  const updated = transaction((tx) => {
    replaceExpenseLedger(tx, { expenseId: expense.id, createdBy: req.user.id });
    tx.prepare(
      `UPDATE expenses
       SET payer_id = ?, title = ?, amount = ?, category = ?, expense_date = ?, note = ?, tax_amount = ?, tip_amount = ?
       WHERE id = ?`,
    ).run(payerId, title, amount, category, expenseDate, note, taxAmount, tipAmount, expense.id);

    tx.prepare('DELETE FROM expense_splits WHERE expense_id = ?').run(expense.id);
    tx.prepare('DELETE FROM expense_items WHERE expense_id = ?').run(expense.id);
    const insertSplit = tx.prepare('INSERT INTO expense_splits (expense_id, member_id, amount) VALUES (?, ?, ?)');
    for (const split of splits) insertSplit.run(expense.id, split.member_id, split.amount);

    const storedItems = [];
    if (itemized) {
      const insertItem = tx.prepare(
        'INSERT INTO expense_items (expense_id, description, amount, position) VALUES (?, ?, ?, ?)',
      );
      const insertItemSplit = tx.prepare(
        'INSERT INTO expense_item_splits (item_id, member_id, amount) VALUES (?, ?, ?)',
      );
      itemized.items.forEach((item, position) => {
        const itemResult = insertItem.run(expense.id, item.description, item.amount, position);
        const itemId = Number(itemResult.lastInsertRowid);
        for (const share of item.shares) insertItemSplit.run(itemId, share.member_id, share.amount);
        storedItems.push({ id: itemId, ...item });
      });
    }

    recordExpenseEntries(tx, {
      workspaceId: req.workspace.id,
      groupId: expense.group_id,
      expenseId: expense.id,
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
      action: 'expense.edited',
      targetType: 'expense',
      targetId: expense.id,
      metadata: { group_id: expense.group_id, title, amount, category, split_mode: splitMode },
      ipAddress: req.ip,
    });
    notifyGroup(tx, {
      workspaceId: req.workspace.id,
      groupId: expense.group_id,
      actorId: req.user.id,
      type: 'expense_updated',
      title: `Expense updated in ${group.name}`,
      body: `${req.user.name} edited “${title}”.`,
      data: { group_id: expense.group_id, expense_id: expense.id },
    });
    notifyBudgetAlerts(tx, { groupId: expense.group_id, workspaceId: req.workspace.id, expenseDate });

    const updatedExpense = plain(tx.prepare('SELECT * FROM expenses WHERE id = ?').get(expense.id));
    return { expense: { ...updatedExpense, splits, items: storedItems } };
  });

  res.json(updated);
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
  assertExpenseHasNoRemovedMembers(db, expense.id);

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
