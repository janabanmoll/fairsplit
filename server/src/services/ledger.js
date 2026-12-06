import { plain } from '../db/index.js';

const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

const INSERT_ENTRY = `INSERT INTO ledger_entries
  (workspace_id, group_id, expense_id, settlement_id, member_id, direction,
   amount, entry_type, category, description, occurred_at, reverses_entry_id, created_by)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** Expenses: payer is credited, each participant is debited their exact share. */
export function recordExpenseEntries(db, { workspaceId, groupId, expenseId, payerId, splits, amount, category, description, occurredAt, createdBy }) {
  const insert = db.prepare(INSERT_ENTRY);
  insert.run(workspaceId, groupId, expenseId, null, payerId, 'credit', amount, 'expense_paid', category, description, occurredAt, null, createdBy);
  for (const split of splits) {
    insert.run(workspaceId, groupId, expenseId, null, split.member_id, 'debit', split.amount, 'expense_share', category, description, occurredAt, null, createdBy);
  }
}

/** Settlements: the paying member is credited, the receiving member debited. */
export function recordSettlementEntries(db, { workspaceId, groupId, settlementId, fromId, toId, amount, description, occurredAt, createdBy, category = 'settlement' }) {
  const insert = db.prepare(INSERT_ENTRY);
  insert.run(workspaceId, groupId, null, settlementId, fromId, 'credit', amount, 'settlement_paid', category, description, occurredAt, null, createdBy);
  insert.run(workspaceId, groupId, null, settlementId, toId, 'debit', amount, 'settlement_received', category, description, occurredAt, null, createdBy);
}

/**
 * Reversals never delete history: a mirrored entry is appended for every
 * original entry and points back to it with `reverses_entry_id`.
 */
function appendReversals(db, rows, { entryType, createdBy }) {
  const insert = db.prepare(INSERT_ENTRY);
  for (const row of rows.map(plain)) {
    insert.run(
      row.workspace_id,
      row.group_id,
      row.expense_id,
      row.settlement_id,
      row.member_id,
      row.direction === 'credit' ? 'debit' : 'credit',
      row.amount,
      entryType,
      row.category,
      `Reversal: ${row.description}`,
      row.occurred_at,
      row.id,
      createdBy,
    );
  }
}

export function reverseExpense(db, { expenseId, createdBy }) {
  const rows = db
    .prepare('SELECT * FROM ledger_entries WHERE expense_id = ? AND reverses_entry_id IS NULL')
    .all(expenseId);
  appendReversals(db, rows, { entryType: 'expense_reversed', createdBy });
  db.prepare('UPDATE expenses SET reversed_at = ? WHERE id = ? AND reversed_at IS NULL').run(stamp(), expenseId);
}

export function replaceExpenseLedger(db, { expenseId, createdBy }) {
  const rows = db.prepare(
    `SELECT l.* FROM ledger_entries l
     WHERE l.expense_id = ?
       AND l.reverses_entry_id IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM ledger_entries reversal
         WHERE reversal.reverses_entry_id = l.id
       )`,
  ).all(expenseId);
  appendReversals(db, rows, { entryType: 'expense_edited', createdBy });
}

export function reverseSettlement(db, { settlementId, createdBy }) {
  const rows = db
    .prepare('SELECT * FROM ledger_entries WHERE settlement_id = ? AND reverses_entry_id IS NULL')
    .all(settlementId);
  appendReversals(db, rows, { entryType: 'settlement_reversed', createdBy });
  db.prepare('UPDATE settlements SET reversed_at = ? WHERE id = ? AND reversed_at IS NULL').run(stamp(), settlementId);
}

export function getLedger(db, groupId, limit = 100) {
  return db
    .prepare(
      `SELECT l.*, m.name AS member_name, original.entry_type AS reverses_type
       FROM ledger_entries l
       JOIN members m ON m.id = l.member_id
       LEFT JOIN ledger_entries original ON original.id = l.reverses_entry_id
       WHERE l.group_id = ?
       ORDER BY l.occurred_at DESC, l.id DESC
       LIMIT ?`,
    )
    .all(groupId, limit)
    .map(plain);
}
