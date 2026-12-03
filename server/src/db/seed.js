import bcrypt from 'bcryptjs';
import { getDb, plain } from './index.js';
import { calculateSplits } from '../services/splits.js';
import { createPersonalWorkspace } from '../services/workspaces.js';
import { recordExpenseEntries, recordSettlementEntries } from '../services/ledger.js';

const db = getDb();

if (process.env.NODE_ENV === 'production') {
  throw new Error('Demo seed data must not be created in production');
}

const existingDemo = plain(db.prepare('SELECT id FROM users WHERE email = ?').get('demo@fairsplit.app'));
if (existingDemo) {
  db.prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, datetime(\'now\')) WHERE id = ?')
    .run(existingDemo.id);
  console.log('Demo data already exists — nothing to do.');
  process.exit(0);
}

const DEMO = {
  name: 'Aarav Mehta',
  email: 'demo@fairsplit.app',
  password: 'Demo1234!',
};

const userId = Number(
  db
    .prepare('INSERT INTO users (name, email, password_hash, email_verified_at) VALUES (?, ?, ?, datetime(\'now\'))')
    .run(DEMO.name, DEMO.email, bcrypt.hashSync(DEMO.password, 10)).lastInsertRowid,
);

const workspace = createPersonalWorkspace(db, { id: userId, name: DEMO.name, email: DEMO.email });

const groupId = Number(
  db
    .prepare('INSERT INTO groups (name, description, owner_id, invite_code, workspace_id) VALUES (?, ?, ?, ?, ?)')
    .run('Goa Trip 2026', 'Four friends, three days, far too much seafood.', userId, 'GOA202', workspace.id).lastInsertRowid,
);

const names = [DEMO.name, 'Neha Sharma', 'Rohan Kapoor', 'Priya Iyer'];
const memberIds = names.map((name, index) =>
  Number(
    db
      .prepare('INSERT INTO members (group_id, user_id, name, email) VALUES (?, ?, ?, ?)')
      .run(groupId, index === 0 ? userId : null, name, index === 0 ? DEMO.email : '').lastInsertRowid,
  ),
);
const ids = new Set(memberIds);
const memberId = (name) => memberIds[names.indexOf(name)];

const expenses = [
  { title: 'Flights to Goa', amount: 42_000, category: 'travel', date: '2026-11-10', payer: DEMO.name, mode: 'equal', values: [] },
  { title: 'Beach house (3 nights)', amount: 18_000, category: 'stay', date: '2026-11-11', payer: 'Neha Sharma', mode: 'equal', values: [] },
  { title: 'Groceries & snacks', amount: 3_250, category: 'food', date: '2026-11-11', payer: 'Rohan Kapoor', mode: 'equal', values: [] },
  { title: 'Seafood dinner', amount: 6_400, category: 'food', date: '2026-11-12', payer: 'Priya Iyer', mode: 'equal', values: [] },
  { title: 'Scooter rental', amount: 2_400, category: 'travel', date: '2026-11-12', payer: 'Rohan Kapoor', mode: 'percent', values: [25, 25, 25, 25] },
  { title: 'Sunset cruise', amount: 9_600, category: 'entertainment', date: '2026-11-12', payer: DEMO.name, mode: 'amounts', values: [2400, 2400, 2400, 2400].map((r) => r * 100) },
  { title: 'Breakfast at the shack', amount: 1_480, category: 'food', date: '2026-11-13', payer: 'Neha Sharma', mode: 'equal', values: [] },
  { title: 'Souvenirs', amount: 5_120, category: 'shopping', date: '2026-11-13', payer: 'Priya Iyer', mode: 'amounts', values: [120000, 120000, 122000, 150000] },
  { title: 'Taxi to the airport', amount: 1_800, category: 'travel', date: '2026-11-13', payer: DEMO.name, mode: 'equal', values: [] },
  { title: 'Coffee & banana pancakes', amount: 680, category: 'food', date: '2026-11-14', payer: 'Rohan Kapoor', mode: 'equal', values: [] },
];

for (const expense of expenses) {
  const amount = expense.amount * 100; // amounts above are written in rupees, stored in paise
  const rawSplits = memberIds.map((id, index) => ({ member_id: id, value: expense.values[index] }));
  const splits = calculateSplits(amount, expense.mode, rawSplits, ids);
  const expenseId = Number(
    db
      .prepare(
        `INSERT INTO expenses (group_id, payer_id, title, amount, category, expense_date, note, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(groupId, memberId(expense.payer), expense.title, amount, expense.category, expense.date, '', userId).lastInsertRowid,
  );
  const insertSplit = db.prepare('INSERT INTO expense_splits (expense_id, member_id, amount) VALUES (?, ?, ?)');
  for (const split of splits) insertSplit.run(expenseId, split.member_id, split.amount);
  recordExpenseEntries(db, {
    workspaceId: workspace.id,
    groupId,
    expenseId,
    payerId: memberId(expense.payer),
    splits,
    amount,
    category: expense.category,
    description: expense.title,
    occurredAt: expense.date,
    createdBy: userId,
  });
}

const settlementId = Number(
  db
    .prepare('INSERT INTO settlements (group_id, from_id, to_id, amount, note, created_by) VALUES (?, ?, ?, ?, ?, ?)')
    .run(groupId, memberId('Priya Iyer'), memberId('Rohan Kapoor'), 300_000, 'UPI for the scooter', userId).lastInsertRowid,
);
recordSettlementEntries(db, {
  workspaceId: workspace.id,
  groupId,
  settlementId,
  fromId: memberId('Priya Iyer'),
  toId: memberId('Rohan Kapoor'),
  amount: 300_000,
  description: 'Priya paid Rohan',
  occurredAt: '2026-11-12',
  createdBy: userId,
});

const balances = new Map(memberIds.map((id) => [id, 0]));
for (const expense of expenses) {
  const amount = expense.amount * 100;
  balances.set(memberId(expense.payer), balances.get(memberId(expense.payer)) + amount);
  const splits = calculateSplits(amount, expense.mode, memberIds.map((id, index) => ({ member_id: id, value: expense.values[index] })), ids);
  for (const split of splits) balances.set(split.member_id, balances.get(split.member_id) - split.amount);
}
balances.set(memberId('Priya Iyer'), balances.get(memberId('Priya Iyer')) + 300_000);
balances.set(memberId('Rohan Kapoor'), balances.get(memberId('Rohan Kapoor')) - 300_000);

console.log('Seeded demo data.');
console.log(`  Login: ${DEMO.email} / ${DEMO.password}`);
console.log(`  Group invite code: GOA202`);
console.log('  Balances (paise):', [...balances].map(([id, amount]) => `${names[memberIds.indexOf(id)]}: ${amount}`).join(', '));
console.log(`  User row: ${plain(db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(userId)).id}`);
