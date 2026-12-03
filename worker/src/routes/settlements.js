import { Router } from '../http/router.js';
import { getDb, plain } from '../db.js';
import { authRequired } from '../middleware/auth.js';
import { workspaceContext } from '../middleware/workspace.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/errors.js';
import { integer, str } from '../utils/validate.js';
import { recordSettlementEntries, reverseSettlement } from '../services/ledger.js';
import { recordAudit } from '../services/audit.js';
import { notifyUser } from '../services/notifications.js';
import { getIdempotentResponse, getIdempotencyKey, storeIdempotentResponse } from '../services/idempotency.js';
import { canManageGroup, findMember, getGroupForUser, transaction } from './helpers.js';
import { formatMinorUnits } from '../utils/currencies.js';

const router = Router();
router.use(authRequired, workspaceContext);

router.post('/groups/:id/settlements', (req, res) => {
  if (req.workspace.role === 'viewer') throw forbidden('Viewers cannot record payments');
  const groupId = Number(req.params.id);
  const group = getGroupForUser(groupId, req);

  const idempotencyKey = getIdempotencyKey(req);
  const endpoint = `settlements:${groupId}`;
  const cached = getIdempotentResponse(getDb(), req.workspace.id, idempotencyKey, endpoint);
  if (cached) return res.status(cached.status).json(cached.body);

  const fromId = integer(req.body?.from_id, 'Payer', { min: 1 });
  const toId = integer(req.body?.to_id, 'Receiver', { min: 1 });
  const amount = integer(req.body?.amount, 'Amount', { min: 1, max: 100_000_000_000 });
  const note = str(req.body?.note, 'Note', { max: 240, optional: true });

  if (fromId === toId) throw badRequest('Payer and receiver must be different members');
  const from = findMember(groupId, fromId, 'Payer');
  const to = findMember(groupId, toId, 'Receiver');

  const settlement = transaction((db) => {
    const result = db
      .prepare('INSERT INTO settlements (group_id, from_id, to_id, amount, note, created_by) VALUES (?, ?, ?, ?, ?, ?)')
      .run(groupId, fromId, toId, amount, note, req.user.id);
    const id = Number(result.lastInsertRowid);

    recordSettlementEntries(db, {
      workspaceId: req.workspace.id,
      groupId,
      settlementId: id,
      fromId,
      toId,
      amount,
      description: `${from.name} paid ${to.name}`,
      occurredAt: new Date().toISOString().slice(0, 10),
      createdBy: req.user.id,
    });
    recordAudit(db, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'settlement.created',
      targetType: 'settlement',
      targetId: id,
      metadata: { group_id: groupId, amount, from_id: fromId, to_id: toId },
      ipAddress: req.ip,
    });
    if (to.user_id && to.user_id !== req.user.id) {
      notifyUser(db, {
        workspaceId: req.workspace.id,
        userId: to.user_id,
        type: 'settlement_received',
        title: `Payment recorded in ${group.name}`,
        body: `${from.name} paid you ${formatMinorUnits(amount, group.currency || 'INR')}.`,
        data: { group_id: groupId, settlement_id: id },
      });
    }

    const created = plain(db.prepare('SELECT * FROM settlements WHERE id = ?').get(id));
    const body = { settlement: created };
    storeIdempotentResponse(db, req.workspace.id, idempotencyKey, endpoint, 201, body);
    return body;
  });

  res.status(201).json(settlement);
});

router.delete('/settlements/:settlementId', (req, res) => {
  const db = getDb();
  const settlement = plain(db.prepare('SELECT * FROM settlements WHERE id = ?').get(Number(req.params.settlementId)));
  if (!settlement) throw notFound('Payment not found');

  const group = getGroupForUser(settlement.group_id, req);
  if (settlement.created_by !== req.user.id && !canManageGroup(group, req)) {
    throw forbidden('Only the person who recorded this payment or a group admin can reverse it');
  }
  if (settlement.reversed_at) throw conflict('This payment has already been reversed');

  transaction((tx) => {
    reverseSettlement(tx, { settlementId: settlement.id, createdBy: req.user.id });
    recordAudit(tx, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'settlement.reversed',
      targetType: 'settlement',
      targetId: settlement.id,
      metadata: { group_id: group.id, amount: settlement.amount },
      ipAddress: req.ip,
    });
  });

  res.json({ success: true, reversed: true });
});

export default router;
