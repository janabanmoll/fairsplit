import { getDb, plain } from '../db/index.js';
import { conflict, notFound } from '../utils/errors.js';
import { computeBalances, balancesWithMembers } from '../services/balances.js';
import { simplifyDebts } from '../services/settlement.js';

export function transaction(fn) {
  const db = getDb();
  db.exec('BEGIN');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** A group in the active tenant that the signed-in user actually belongs to. */
export function getGroupForUser(groupId, req, { allowArchivedMutation = false } = {}) {
  const group = plain(
    getDb()
      .prepare(
        `SELECT g.*, m.id AS my_member_id, m.name AS my_name
         FROM groups g
         JOIN members m ON m.group_id = g.id AND m.user_id = ? AND m.removed_at IS NULL
         JOIN workspace_members wm ON wm.workspace_id = g.workspace_id AND wm.user_id = ?
         WHERE g.id = ? AND g.workspace_id = ?`,
      )
      .get(req.user.id, req.user.id, groupId, req.workspace.id),
  );
  if (!group) throw notFound('Group not found');
  if (group.archived_at && req.method !== 'GET' && !allowArchivedMutation) {
    throw conflict('Archived groups are view-only. Restore this group to make changes.');
  }
  return group;
}

/** Group owner, tenant owner or tenant admin can manage a group. */
export function canManageGroup(group, req) {
  return group.owner_id === req.user.id || ['owner', 'admin'].includes(req.workspace.role);
}

export function getMembers(groupId) {
  return getDb()
    .prepare('SELECT id, group_id, user_id, name, email FROM members WHERE group_id = ? AND removed_at IS NULL ORDER BY name COLLATE NOCASE, id')
    .all(groupId)
    .map(plain);
}

export function findMember(groupId, memberId, label = 'Member') {
  const member = plain(
    getDb().prepare('SELECT id, group_id, user_id, name, email FROM members WHERE id = ? AND group_id = ? AND removed_at IS NULL').get(memberId, groupId),
  );
  if (!member) throw notFound(`${label} not found in this group`);
  return member;
}

export function assertExpenseHasNoRemovedMembers(db, expenseId) {
  const affected = db.prepare(
    `SELECT 1
     FROM expenses e
     WHERE e.id = ?
       AND (
         EXISTS (SELECT 1 FROM members m WHERE m.id = e.payer_id AND m.removed_at IS NOT NULL)
         OR EXISTS (
           SELECT 1 FROM expense_splits s
           JOIN members m ON m.id = s.member_id
           WHERE s.expense_id = e.id AND m.removed_at IS NOT NULL
         )
       )
     LIMIT 1`,
  ).get(expenseId);
  if (affected) throw conflict('This expense includes a removed member and cannot be edited or reversed');
}

export function assertSettlementHasNoRemovedMembers(db, settlement) {
  const affected = db.prepare(
    `SELECT 1 FROM members
     WHERE id IN (?, ?) AND removed_at IS NOT NULL
     LIMIT 1`,
  ).get(settlement.from_id, settlement.to_id);
  if (affected) throw conflict('This payment includes a removed member and cannot be reversed');
}

export function getExpenses(groupId) {
  const db = getDb();
  const expenses = db
    .prepare(
      `SELECT e.*, m.name AS payer_name
       FROM expenses e JOIN members m ON m.id = e.payer_id
       WHERE e.group_id = ? AND e.reversed_at IS NULL
       ORDER BY e.expense_date DESC, e.id DESC`,
    )
    .all(groupId)
    .map(plain);

  const splitRows = db
    .prepare(
      `SELECT s.expense_id, s.member_id, s.amount, m.name AS member_name
       FROM expense_splits s
       JOIN members m ON m.id = s.member_id
       JOIN expenses e ON e.id = s.expense_id
       WHERE e.group_id = ? AND e.reversed_at IS NULL`,
    )
    .all(groupId)
    .map(plain);

  const itemRows = db
    .prepare(
      `SELECT i.id, i.expense_id, i.description, i.amount, i.position
       FROM expense_items i
       JOIN expenses e ON e.id = i.expense_id
       WHERE e.group_id = ? AND e.reversed_at IS NULL
       ORDER BY i.position, i.id`,
    )
    .all(groupId)
    .map(plain);

  const itemSplitRows = db
    .prepare(
      `SELECT s.item_id, s.member_id, s.amount, m.name AS member_name
       FROM expense_item_splits s
       JOIN members m ON m.id = s.member_id
       JOIN expense_items i ON i.id = s.item_id
       JOIN expenses e ON e.id = i.expense_id
       WHERE e.group_id = ? AND e.reversed_at IS NULL`,
    )
    .all(groupId)
    .map(plain);

  const byExpense = new Map();
  for (const split of splitRows) {
    if (!byExpense.has(split.expense_id)) byExpense.set(split.expense_id, []);
    byExpense.get(split.expense_id).push(split);
  }

  const byItem = new Map();
  for (const split of itemSplitRows) {
    if (!byItem.has(split.item_id)) byItem.set(split.item_id, []);
    byItem.get(split.item_id).push(split);
  }

  const itemsByExpense = new Map();
  for (const item of itemRows) {
    if (!itemsByExpense.has(item.expense_id)) itemsByExpense.set(item.expense_id, []);
    itemsByExpense.get(item.expense_id).push({
      id: item.id,
      description: item.description,
      amount: item.amount,
      shares: byItem.get(item.id) || [],
    });
  }

  return expenses.map((expense) => ({
    ...expense,
    splits: byExpense.get(expense.id) || [],
    items: itemsByExpense.get(expense.id) || [],
  }));
}

/** All unreversed settlements, newest first. Balances must use every row. */
export function getSettlements(groupId) {
  return getDb()
    .prepare(
      `SELECT s.*, a.name AS from_name, b.name AS to_name
       FROM settlements s
       JOIN members a ON a.id = s.from_id
       JOIN members b ON b.id = s.to_id
       WHERE s.group_id = ? AND s.reversed_at IS NULL
       ORDER BY s.created_at DESC, s.id DESC`,
    )
    .all(groupId)
    .map(plain);
}

export function computeStats(members, expenses) {
  const totalSpent = expenses.reduce((sum, expense) => sum + expense.amount, 0);

  const categoryMap = new Map();
  const memberMap = new Map(members.map((member) => [member.id, 0]));
  const monthMap = new Map();
  for (let offset = 5; offset >= 0; offset -= 1) {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() - offset);
    monthMap.set(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`, 0);
  }

  for (const expense of expenses) {
    categoryMap.set(expense.category, (categoryMap.get(expense.category) || 0) + expense.amount);
    memberMap.set(expense.payer_id, (memberMap.get(expense.payer_id) || 0) + expense.amount);
    const month = expense.expense_date.slice(0, 7);
    if (monthMap.has(month)) monthMap.set(month, monthMap.get(month) + expense.amount);
  }

  const byCategory = [...categoryMap]
    .map(([category, amount]) => ({ category, amount, percentage: totalSpent ? Math.round((amount / totalSpent) * 100) : 0 }))
    .sort((a, b) => b.amount - a.amount);

  const byMonth = [...monthMap].map(([month, amount]) => ({ month, amount }));
  const byMember = members
    .map((member) => ({ member_id: member.id, name: member.name, amount: memberMap.get(member.id) || 0 }))
    .sort((a, b) => b.amount - a.amount);

  return { total_spent: totalSpent, expense_count: expenses.length, by_category: byCategory, by_month: byMonth, by_member: byMember };
}

/** Everything the group detail page needs, computed from the same source of truth. */
export function getGroupData(groupId) {
  const members = getMembers(groupId);
  const expenses = getExpenses(groupId);
  const settlements = getSettlements(groupId);
  const balances = computeBalances(members, expenses, settlements);
  const suggestions = simplifyDebts(balances).map((transfer) => ({
    ...transfer,
    from_name: members.find((member) => member.id === transfer.from_id)?.name || '',
    to_name: members.find((member) => member.id === transfer.to_id)?.name || '',
    from_user_id: members.find((member) => member.id === transfer.from_id)?.user_id || null,
    to_user_id: members.find((member) => member.id === transfer.to_id)?.user_id || null,
  }));

  return {
    members,
    expenses,
    settlements,
    balances,
    balances_list: balancesWithMembers(members, balances),
    suggestions,
    stats: computeStats(members, expenses),
  };
}
