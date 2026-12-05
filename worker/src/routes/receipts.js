import { Router } from '../http/router.js';
import { getDb, plain } from '../db.js';
import { authRequired } from '../middleware/auth.js';
import { workspaceContext } from '../middleware/workspace.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/errors.js';
import { str } from '../utils/validate.js';
import { recordAudit } from '../services/audit.js';
import { canManageGroup, getGroupForUser, transaction } from './helpers.js';

const router = Router();
router.use(authRequired, workspaceContext);

const MAX_IMAGE_BYTES = 900 * 1024;
const MAX_GROUP_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_BASE64_LENGTH = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function getExpenseForUser(expenseId, req) {
  const expense = plain(getDb().prepare('SELECT * FROM expenses WHERE id = ?').get(expenseId));
  if (!expense) throw notFound('Expense not found');
  const group = getGroupForUser(expense.group_id, req);
  if (expense.created_by !== req.user.id && !canManageGroup(group, req)) {
    throw forbidden('Only the person who added this expense or a group admin can change its receipt');
  }
  return { expense, group };
}

router.get('/expenses/:expenseId/receipt', (req, res) => {
  const expenseId = Number(req.params.expenseId);
  const expense = plain(getDb().prepare('SELECT group_id FROM expenses WHERE id = ?').get(expenseId));
  if (!expense) throw notFound('Expense not found');
  getGroupForUser(expense.group_id, req);
  const receipt = plain(getDb().prepare('SELECT image_base64, created_at FROM expense_receipts WHERE expense_id = ?').get(expenseId));
  res.json({ receipt });
});

router.put('/expenses/:expenseId/receipt', (req, res) => {
  if (req.workspace.role === 'viewer') throw forbidden('Viewers cannot add receipts');
  const expenseId = Number(req.params.expenseId);
  const { expense, group } = getExpenseForUser(expenseId, req);
  if (expense.reversed_at) throw conflict('A receipt cannot be attached to a reversed expense');

  const imageBase64 = str(req.body?.image_base64, 'Receipt image', { min: 32, max: MAX_BASE64_LENGTH });
  if (!BASE64_PATTERN.test(imageBase64) || !imageBase64.startsWith('/9j/')) {
    throw badRequest('Receipt must be a valid JPEG image');
  }
  const imageBytes = imageBase64.length * 0.75 - (imageBase64.endsWith('==') ? 2 : imageBase64.endsWith('=') ? 1 : 0);
  if (imageBytes > MAX_IMAGE_BYTES) throw badRequest('Receipt image must be 900 KB or smaller');

  transaction((tx) => {
    const stored = tx
      .prepare(
        `SELECT COALESCE(SUM(
           length(r.image_base64) * 3 / 4
           - CASE WHEN substr(r.image_base64, -2) = '==' THEN 2
                  WHEN substr(r.image_base64, -1) = '=' THEN 1 ELSE 0 END
         ), 0) AS bytes
         FROM expense_receipts r
         JOIN expenses e ON e.id = r.expense_id
         WHERE e.group_id = ? AND r.expense_id <> ?`,
      )
      .get(group.id, expenseId);
    if (Number(stored.bytes) + imageBytes > MAX_GROUP_IMAGE_BYTES) {
      throw badRequest('This group has reached its 20 MB receipt storage limit');
    }

    tx.prepare(
      `INSERT INTO expense_receipts (expense_id, image_base64, created_by)
       VALUES (?, ?, ?)
       ON CONFLICT(expense_id)
       DO UPDATE SET image_base64 = excluded.image_base64,
                     created_by = excluded.created_by,
                     created_at = datetime('now')`,
    ).run(expenseId, imageBase64, req.user.id);
    recordAudit(tx, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'expense.receipt_added',
      targetType: 'expense',
      targetId: expenseId,
      metadata: { group_id: group.id },
      ipAddress: req.ip,
    });
  });

  res.json({ success: true });
});

router.delete('/expenses/:expenseId/receipt', (req, res) => {
  if (req.workspace.role === 'viewer') throw forbidden('Viewers cannot remove receipts');
  const expenseId = Number(req.params.expenseId);
  const { group } = getExpenseForUser(expenseId, req);

  transaction((tx) => {
    const result = tx.prepare('DELETE FROM expense_receipts WHERE expense_id = ?').run(expenseId);
    if (!result.changes) throw notFound('Receipt not found');
    recordAudit(tx, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'expense.receipt_removed',
      targetType: 'expense',
      targetId: expenseId,
      metadata: { group_id: group.id },
      ipAddress: req.ip,
    });
  });

  res.json({ success: true, deleted: true });
});

export default router;
