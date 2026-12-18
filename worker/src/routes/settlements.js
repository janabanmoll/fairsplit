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
import {
  assertSettlementHasNoRemovedMembers,
  canManageGroup,
  findMember,
  getGroupData,
  getGroupForUser,
  transaction,
} from './helpers.js';
import { formatMinorUnits } from '../utils/currencies.js';

const router = Router();
router.use(authRequired, workspaceContext);

router.post('/groups/:id/settlement-reminders', (req, res) => {
  if (req.workspace.role === 'viewer') throw forbidden('Viewers cannot send settlement reminders');
  const groupId = Number(req.params.id);
  const group = getGroupForUser(groupId, req);
  const debtorId = integer(req.body?.from_id, 'Debtor', { min: 1 });
  const creditorId = integer(req.body?.to_id, 'Creditor', { min: 1 });
  if (creditorId !== group.my_member_id) throw forbidden('You can only remind someone who owes you');

  const debtor = findMember(groupId, debtorId, 'Debtor');
  findMember(groupId, creditorId, 'Creditor');
  if (debtor.user_id === req.user.id) throw badRequest('You cannot remind yourself');

  const suggestion = getGroupData(groupId).suggestions.find(
    (item) => item.from_id === debtorId && item.to_id === creditorId,
  );
  if (!suggestion) throw conflict('There is no current suggested payment between these members');
  const db = getDb();
  const recipientInWorkspace = debtor.user_id
    ? db
        .prepare('SELECT 1 FROM workspace_members WHERE workspace_id = ? AND user_id = ?')
        .get(req.workspace.id, debtor.user_id)
    : null;
  if (!recipientInWorkspace && !debtor.email) {
    throw conflict('This member needs an email address or a FairSplit account to receive reminders');
  }

  const recent = db
    .prepare(
      `SELECT id FROM settlement_reminders
       WHERE group_id = ? AND debtor_id = ? AND creditor_id = ?
         AND created_at >= datetime('now', '-24 hours')
       LIMIT 1`,
    )
    .get(groupId, debtorId, creditorId);
  if (recent) throw conflict('A reminder was already sent for this payment in the last 24 hours');

  const body = `${group.my_name} sent you a settlement reminder for ${formatMinorUnits(suggestion.amount, group.currency || 'INR')} in ${group.name}. Open FairSplit to review the suggested payment.`;
  transaction((tx) => {
    tx.prepare(
      'INSERT INTO settlement_reminders (group_id, debtor_id, creditor_id, sent_by) VALUES (?, ?, ?, ?)',
    ).run(groupId, debtorId, creditorId, req.user.id);

    if (recipientInWorkspace) {
      notifyUser(tx, {
        workspaceId: req.workspace.id,
        userId: debtor.user_id,
        type: 'settlement_reminder',
        title: `Settlement reminder in ${group.name}`,
        body,
        data: { group_id: groupId, from_id: debtorId, to_id: creditorId },
      });
    } else {
      tx.prepare(
        `INSERT INTO notification_outbox (workspace_id, channel, subject, body, recipient_email)
         VALUES (?, 'email', ?, ?, ?)`,
      ).run(req.workspace.id, `Settlement reminder in ${group.name}`, body, debtor.email);
    }

    recordAudit(tx, {
      workspaceId: req.workspace.id,
      userId: req.user.id,
      action: 'settlement.reminder_sent',
      targetType: 'group_member',
      targetId: debtorId,
      metadata: { group_id: groupId, creditor_id: creditorId, amount: suggestion.amount },
      ipAddress: req.ip,
    });
  });

  res.status(201).json({ success: true, sent: true });
});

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

  const current = getGroupData(groupId);
  const payerBalance = current.balances.get(fromId) || 0;
  const receiverBalance = current.balances.get(toId) || 0;
  if (payerBalance >= 0) throw conflict('This member has no outstanding balance to pay');
  if (receiverBalance <= 0) throw conflict('This member does not have an outstanding balance to receive');

  const matchingSuggestion = current.suggestions.find(
    (item) => item.from_id === fromId && item.to_id === toId,
  );
  const remainingLimit = matchingSuggestion?.amount || Math.min(-payerBalance, receiverBalance);
  if (amount > remainingLimit) {
    throw conflict(`The remaining payment balance is ${formatMinorUnits(remainingLimit, group.currency || 'INR')}`);
  }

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
  assertSettlementHasNoRemovedMembers(db, settlement);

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
