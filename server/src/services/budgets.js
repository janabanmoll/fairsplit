import { formatMinorUnits } from '../utils/currencies.js';
import { notifyUser } from './notifications.js';

export function listBudgetProgress(db, groupId, month) {
  const start = `${month}-01`;
  return db
    .prepare(
      `SELECT b.id, b.category, b.amount, b.created_by, b.created_at, b.updated_at,
              COALESCE(SUM(e.amount), 0) AS spent
       FROM group_budgets b
       LEFT JOIN expenses e
         ON e.group_id = b.group_id
        AND e.reversed_at IS NULL
        AND e.expense_date >= ?
        AND e.expense_date < date(?, '+1 month')
        AND (b.category = 'all' OR e.category = b.category)
       WHERE b.group_id = ?
       GROUP BY b.id
       ORDER BY CASE WHEN b.category = 'all' THEN 0 ELSE 1 END, b.category`,
    )
    .all(start, start, groupId)
    .map((budget) => ({
      ...budget,
      spent: Number(budget.spent),
      remaining: Math.max(0, Number(budget.amount) - Number(budget.spent)),
      percent: Math.round((Number(budget.spent) / Number(budget.amount)) * 100),
    }));
}

export function notifyBudgetAlerts(db, { groupId, workspaceId, expenseDate }) {
  const month = expenseDate.slice(0, 7);
  const start = `${month}-01`;
  const group = db.prepare('SELECT name, currency FROM groups WHERE id = ?').get(groupId);
  const budgets = db
    .prepare(
      `SELECT b.id, b.category, b.amount, COALESCE(SUM(e.amount), 0) AS spent
       FROM group_budgets b
       LEFT JOIN expenses e
         ON e.group_id = b.group_id
        AND e.reversed_at IS NULL
        AND e.expense_date >= ?
        AND e.expense_date < date(?, '+1 month')
        AND (b.category = 'all' OR e.category = b.category)
       WHERE b.group_id = ?
       GROUP BY b.id`,
    )
    .all(start, start, groupId);

  for (const budget of budgets) {
    const spent = Number(budget.spent);
    const thresholds = spent >= budget.amount ? [80, 100] : spent * 100 >= budget.amount * 80 ? [80] : [];
    for (const threshold of thresholds) {
      const inserted = db
        .prepare('INSERT OR IGNORE INTO budget_alerts (budget_id, month, threshold) VALUES (?, ?, ?)')
        .run(budget.id, month, threshold);
      if (!inserted.changes) continue;

      const category = budget.category === 'all' ? 'group' : `${budget.category} category`;
      const percent = Math.floor((spent / budget.amount) * 100);
      const title = `${threshold === 100 ? 'Budget reached' : 'Budget nearly reached'} in ${group.name}`;
      const body = `The ${category} budget is at ${percent}% (${formatMinorUnits(spent, group.currency || 'INR')}) for ${month}.`;
      const members = db
        .prepare(
          `SELECT DISTINCT m.user_id
           FROM members m
           JOIN workspace_members wm ON wm.user_id = m.user_id AND wm.workspace_id = ?
           WHERE m.group_id = ? AND m.user_id IS NOT NULL`,
        )
        .all(workspaceId, groupId);

      for (const member of members) {
        notifyUser(db, {
          workspaceId,
          userId: member.user_id,
          type: threshold === 100 ? 'budget_exceeded' : 'budget_near_limit',
          title,
          body,
          data: { group_id: groupId, budget_id: budget.id, month, threshold },
        });
      }
    }
  }
}
