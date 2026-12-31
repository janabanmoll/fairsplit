import { getDb, plain } from '../db/index.js';
import { recordExpenseEntries } from './ledger.js';
import { recordAudit } from './audit.js';
import { notifyGroup } from './notifications.js';
import { notifyBudgetAlerts } from './budgets.js';
import { transaction } from '../routes/helpers.js';

export const FREQUENCIES = ['weekly', 'monthly', 'yearly'];
const MAX_CATCH_UP = 24;

export function todayIso(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

/**
 * Advance a calendar date without DST drift. Monthly and yearly schedules keep
 * the day-of-month from the original start date, so a schedule on the 31st runs
 * on Feb 28 but returns to Mar 31 instead of permanently drifting to the 28th.
 */
export function nextDate(dateString, frequency, anchorDate = dateString) {
  const [year, month, day] = String(dateString).split('-').map(Number);
  if (frequency === 'weekly') {
    const next = new Date(Date.UTC(year, month - 1, day + 7));
    return next.toISOString().slice(0, 10);
  }

  const [, anchorMonth, anchorDay] = String(anchorDate).split('-').map(Number);
  const target =
    frequency === 'yearly'
      ? new Date(Date.UTC(year + 1, anchorMonth - 1, 1))
      : new Date(Date.UTC(year, month, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(anchorDay, lastDay));
  return target.toISOString().slice(0, 10);
}

/** Split integer minor units evenly, assigning leftovers to the earliest members. */
export function splitEvenly(amount, memberIds) {
  const base = Math.floor(amount / memberIds.length);
  const remainder = amount - base * memberIds.length;
  return memberIds.map((memberId, index) => ({
    member_id: memberId,
    amount: base + (index < remainder ? 1 : 0),
  }));
}

function validMemberIds(db, groupId, rawMemberIds) {
  let parsed;
  try {
    parsed = typeof rawMemberIds === 'string' ? JSON.parse(rawMemberIds) : rawMemberIds;
  } catch {
    parsed = [];
  }
  if (!Array.isArray(parsed)) return [];
  const available = new Set(
    db
      .prepare('SELECT id FROM members WHERE group_id = ? AND removed_at IS NULL')
      .all(groupId)
      .map((row) => Number(row.id)),
  );
  return [...new Set(parsed.map(Number).filter((id) => Number.isInteger(id) && available.has(id)))];
}

function runSchedule(db, schedule, today) {
  const group = plain(db.prepare('SELECT * FROM groups WHERE id = ?').get(schedule.group_id));
  if (!group) throw new Error('The group for this schedule no longer exists');

  const memberIds = validMemberIds(db, schedule.group_id, schedule.member_ids);
  if (!memberIds.length) throw new Error('The members on this schedule are no longer in the group');
  if (!db.prepare('SELECT id FROM members WHERE id = ? AND group_id = ? AND removed_at IS NULL').get(schedule.payer_id, schedule.group_id)) {
    throw new Error('The payer on this schedule is no longer in the group');
  }

  return transaction((tx) => {
    let next = schedule.next_run_date;
    let created = 0;

    for (let guard = 0; guard < MAX_CATCH_UP; guard += 1) {
      if (next > today) break;
      if (schedule.end_date && next > schedule.end_date) break;

      const result = tx
        .prepare(
          `INSERT OR IGNORE INTO expenses
             (group_id, payer_id, title, amount, category, expense_date, note, created_by, recurring_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          schedule.group_id,
          schedule.payer_id,
          schedule.title,
          schedule.amount,
          schedule.category,
          next,
          schedule.note,
          schedule.created_by,
          schedule.id,
        );

      if (result.changes) {
        const expenseId = Number(result.lastInsertRowid);
        const splits = splitEvenly(schedule.amount, memberIds);
        const insertSplit = tx.prepare('INSERT INTO expense_splits (expense_id, member_id, amount) VALUES (?, ?, ?)');
        for (const split of splits) insertSplit.run(expenseId, split.member_id, split.amount);

        recordExpenseEntries(tx, {
          workspaceId: schedule.workspace_id,
          groupId: schedule.group_id,
          expenseId,
          payerId: schedule.payer_id,
          splits,
          amount: schedule.amount,
          category: schedule.category,
          description: schedule.title,
          occurredAt: next,
          createdBy: schedule.created_by,
        });
        recordAudit(tx, {
          workspaceId: schedule.workspace_id,
          userId: schedule.created_by,
          action: 'expense.recurring_created',
          targetType: 'expense',
          targetId: expenseId,
          metadata: { group_id: schedule.group_id, recurring_id: schedule.id, title: schedule.title, amount: schedule.amount },
          ipAddress: null,
        });
        notifyGroup(tx, {
          workspaceId: schedule.workspace_id,
          groupId: schedule.group_id,
          actorId: schedule.created_by,
          type: 'recurring_expense_added',
          title: `Recurring expense in ${group.name}`,
          body: `“${schedule.title}” was added automatically for ${next}.`,
          data: { group_id: schedule.group_id, expense_id: expenseId, recurring_id: schedule.id },
        });
        notifyBudgetAlerts(tx, {
          groupId: schedule.group_id,
          workspaceId: schedule.workspace_id,
          expenseDate: next,
        });
        created += 1;
      }

      next = nextDate(next, schedule.frequency, schedule.start_date);
    }

    const stillActive = schedule.end_date && next > schedule.end_date ? 0 : 1;
    tx.prepare(
      `UPDATE recurring_expenses
       SET next_run_date = ?, active = ?, last_error = NULL, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(next, stillActive, schedule.id);

    return created;
  });
}

/**
 * Materialise every schedule that is due. Safe to call repeatedly: the unique
 * (recurring_id, expense_date) index prevents duplicate expenses.
 */
export function runDueRecurring({ workspaceId = null, today = todayIso(), limit = 100 } = {}) {
  const db = getDb();
  const schedules = workspaceId
    ? db
        .prepare('SELECT r.* FROM recurring_expenses r JOIN groups g ON g.id = r.group_id WHERE r.active = 1 AND r.next_run_date <= ? AND r.workspace_id = ? AND g.archived_at IS NULL ORDER BY r.next_run_date, r.id LIMIT ?')
        .all(today, workspaceId, limit)
        .map(plain)
    : db
        .prepare('SELECT r.* FROM recurring_expenses r JOIN groups g ON g.id = r.group_id WHERE r.active = 1 AND r.next_run_date <= ? AND g.archived_at IS NULL ORDER BY r.next_run_date, r.id LIMIT ?')
        .all(today, limit)
        .map(plain);

  let created = 0;
  const results = [];
  for (const schedule of schedules) {
    try {
      const count = runSchedule(db, schedule, today);
      created += count;
      results.push({ id: schedule.id, created: count });
    } catch (error) {
      const message = String(error.message || 'Could not run this schedule').slice(0, 300);
      db.prepare(
        `UPDATE recurring_expenses SET last_error = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(message, schedule.id);
      results.push({ id: schedule.id, error: message });
    }
  }

  return { checked: schedules.length, created, results };
}

export function listRecurring(groupId) {
  return getDb()
    .prepare('SELECT * FROM recurring_expenses WHERE group_id = ? ORDER BY active DESC, next_run_date, id')
    .all(groupId)
    .map((row) => {
      const schedule = plain(row);
      let memberIds = [];
      try {
        memberIds = JSON.parse(schedule.member_ids || '[]');
      } catch {
        memberIds = [];
      }
      return { ...schedule, member_ids: memberIds };
    });
}
