import assert from 'node:assert/strict';
import test from 'node:test';
import { simplifyDebts } from '../src/services/settlement.js';

test('returns no transfers when everyone is settled', () => {
  assert.deepEqual(simplifyDebts(new Map([[1, 0], [2, 0]])), []);
});

test('matches a single debtor with a single creditor', () => {
  assert.deepEqual(simplifyDebts(new Map([[1, 5000], [2, -5000]])), [{ from_id: 2, to_id: 1, amount: 5000 }]);
});

test('greedy matching settles several people in at most n-1 transfers', () => {
  const transfers = simplifyDebts(new Map([[1, 5000], [2, 3000], [3, -2000], [4, -6000]]));
  assert.equal(transfers.length, 3);
  assert.deepEqual(transfers, [
    { from_id: 4, to_id: 1, amount: 5000 },
    { from_id: 4, to_id: 2, amount: 1000 },
    { from_id: 3, to_id: 2, amount: 2000 },
  ]);
});

test('no transfer exceeds what either side is owed', () => {
  const balances = new Map([[1, 700], [2, 250], [3, -300], [4, -400], [5, -250]]);
  const transfers = simplifyDebts(balances);
  const paid = new Map();
  const received = new Map();
  for (const transfer of transfers) {
    paid.set(transfer.from_id, (paid.get(transfer.from_id) || 0) + transfer.amount);
    received.set(transfer.to_id, (received.get(transfer.to_id) || 0) + transfer.amount);
  }
  for (const [id, amount] of paid) assert.equal(amount, -balances.get(id));
  for (const [id, amount] of received) assert.equal(amount, balances.get(id));
});
