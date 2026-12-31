import { Router } from '../http/router.js';
import { getDb, plain } from '../db.js';
import { authRequired } from '../middleware/auth.js';
import { workspaceContext } from '../middleware/workspace.js';
import { getGroupData } from './helpers.js';

const router = Router();
router.use(authRequired, workspaceContext);

router.get('/', (req, res) => {
  const db = getDb();
  const groups = db
    .prepare(
      `SELECT g.*, m.id AS my_member_id
       FROM groups g JOIN members m ON m.group_id = g.id AND m.user_id = ? AND m.removed_at IS NULL
       WHERE g.workspace_id = ? AND g.archived_at IS NULL
       ORDER BY g.created_at DESC, g.id DESC`,
    )
    .all(req.user.id, req.workspace.id)
    .map(plain);

  const allExpenses = [];
  let memberCount = 0;
  const currencyTotals = new Map();
  const categoryTotals = new Map();
  const balances = [];

  for (const group of groups) {
    const currency = group.currency || 'INR';
    if (!currencyTotals.has(currency)) {
      currencyTotals.set(currency, { total_spent: 0, net_balance: 0 });
      categoryTotals.set(currency, new Map());
    }
    const data = getGroupData(group.id);
    memberCount += data.members.length;
    for (const expense of data.expenses) {
      allExpenses.push({ ...expense, group_id: group.id, group_name: group.name, currency });
      const totals = currencyTotals.get(currency);
      totals.total_spent += expense.amount;
      const categories = categoryTotals.get(currency);
      categories.set(expense.category, (categories.get(expense.category) || 0) + expense.amount);
    }
    const myBalance = data.balances.get(group.my_member_id) || 0;
    currencyTotals.get(currency).net_balance += myBalance;
    if (myBalance !== 0) balances.push({ group_id: group.id, group_name: group.name, balance: myBalance, currency });
  }

  allExpenses.sort((a, b) => b.expense_date.localeCompare(a.expense_date) || b.id - a.id);
  balances.sort((a, b) => a.currency.localeCompare(b.currency) || Math.abs(b.balance) - Math.abs(a.balance));
  const byCurrency = [...currencyTotals]
    .map(([currency, totals]) => ({
      currency,
      ...totals,
      owed_to_you: Math.max(totals.net_balance, 0),
      you_owe: Math.max(-totals.net_balance, 0),
    }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
  const categoriesByCurrency = [...categoryTotals]
    .map(([currency, categories]) => ({
      currency,
      total_spent: currencyTotals.get(currency).total_spent,
      items: [...categories]
        .map(([category, amount]) => ({
          category,
          amount,
          percentage: currencyTotals.get(currency).total_spent
            ? Math.round((amount / currencyTotals.get(currency).total_spent) * 100)
            : 0,
        }))
        .sort((a, b) => b.amount - a.amount),
    }))
    .sort((a, b) => a.currency.localeCompare(b.currency));

  res.json({
    summary: {
      group_count: groups.length,
      member_count: memberCount,
      expense_count: allExpenses.length,
      by_currency: byCurrency,
    },
    categories_by_currency: categoriesByCurrency,
    recent_expenses: allExpenses.slice(0, 6),
    balances: balances.slice(0, 5),
    workspace: {
      id: req.workspace.id,
      name: req.workspace.name,
      role: req.workspace.role,
    },
  });
});

export default router;
