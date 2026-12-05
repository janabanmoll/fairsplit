import { Router } from '../http/router.js';
import { getDb, plain } from '../db.js';
import { authRequired } from '../middleware/auth.js';
import { workspaceContext } from '../middleware/workspace.js';
import { badRequest, forbidden, notFound } from '../utils/errors.js';
import { integer, oneOf } from '../utils/validate.js';
import { recordAudit } from '../services/audit.js';
import { listBudgetProgress } from '../services/budgets.js';
import { canManageGroup, getGroupForUser, transaction } from './helpers.js';
import { CATEGORIES } from './expenses.js';

const router = Router();
router.use(authRequired, workspaceContext);

function monthForRequest(value) {
  if (value === undefined) return new Date().toISOString().slice(0, 7);
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    throw badRequest('Month must be in YYYY-MM format');
  }
  return value;
}

function budgetCategory(value) {
  return oneOf(value, ['all', ...CATEGORIES], 'Category');
}

router.get('/groups/:id/budgets', (req, res) => {
  const groupId = Number(req.params.id);
  getGroupForUser(groupId, req);
  const month = monthForRequest(req.query.month);
  res.json({ month, budgets: listBudgetProgress(getDb(), groupId, month) });
});

router.put('/groups/:id/budgets', (req, res) => {
  const groupId = Number(req.params.id);
  const group = getGroupForUser(groupId, req);
  if (req.workspace.role === 'viewer') throw forbidden('Viewers cannot manage budgets');
  if (!canManageGroup(group, req)) throw forbidden('Only the group owner or a workspace admin can manage budgets');

  const category = budgetCategory(req.body?.category);
  const amount = integer(req.body?.amount, 'Monthly budget', { min: 1, max: 100_000_000_000 });
  const budget = transaction((tx) => {
    tx.prepare(
      `INSERT INTO group_budgets (group_id, category, amount, created_by)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(group_id, category)
       DO UPDATE SET amount = excluded.amount, updated_at = datetime('now')`,
    ).run(groupId, category, amount, req.user.id);
    const saved = plain(tx.prepare('SELECT * FROM group_budgets WHERE group_id = ? AND category = ?').get(groupId, category));
    recordAudit(tx, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'group_budget.saved',
      targetType: 'group_budget',
      targetId: saved.id,
      metadata: { group_id: groupId, category, amount },
      ipAddress: req.ip,
    });
    return saved;
  });

  res.json({ budget });
});

router.delete('/groups/:id/budgets/:category', (req, res) => {
  const groupId = Number(req.params.id);
  const group = getGroupForUser(groupId, req);
  if (req.workspace.role === 'viewer') throw forbidden('Viewers cannot manage budgets');
  if (!canManageGroup(group, req)) throw forbidden('Only the group owner or a workspace admin can manage budgets');
  const category = budgetCategory(req.params.category);

  transaction((tx) => {
    const result = tx.prepare('DELETE FROM group_budgets WHERE group_id = ? AND category = ?').run(groupId, category);
    if (!result.changes) throw notFound('Budget not found');
    recordAudit(tx, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'group_budget.deleted',
      targetType: 'group_budget',
      targetId: null,
      metadata: { group_id: groupId, category },
      ipAddress: req.ip,
    });
  });

  res.json({ success: true, deleted: true });
});

export default router;
