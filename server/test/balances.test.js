import assert from 'node:assert/strict';
import test from 'node:test';
import { balancesWithMembers, computeBalances } from '../src/services/balances.js';

const members = [{ id: 1 }, { id: 2 }, { id: 3 }];

test('equal expense credits the payer and debits each participant', () => {
  const expenses = [
    { payer_id: 1, amount: 9000, splits: [{ member_id: 1, amount: 3000 }, { member_id: 2, amount: 3000 }, { member_id: 3, amount: 3000 }] },
  ];
  const balances = computeBalances(members, expenses);
  assert.equal(balances.get(1), 6000);
  assert.equal(balances.get(2), -3000);
  assert.equal(balances.get(3), -3000);
  assert.equal([...balances.values()].reduce((a, b) => a + b, 0), 0);
});

test('a settlement cancels out part of a debt', () => {
  const expenses = [
    { payer_id: 1, amount: 10000, splits: [{ member_id: 1, amount: 5000 }, { member_id: 2, amount: 5000 }] },
  ];
  const balances = computeBalances(members.slice(0, 2), expenses, [{ from_id: 2, to_id: 1, amount: 2000 }]);
  assert.equal(balances.get(1), 3000);
  assert.equal(balances.get(2), -3000);
});

test('balances with members are sorted highest first', () => {
  const expenses = [{ payer_id: 2, amount: 1000, splits: [{ member_id: 1, amount: 1000 }] }];
  const balances = computeBalances(members, expenses);
  const list = balancesWithMembers([{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }], balances);
  assert.deepEqual(list.map((item) => item.balance), [1000, 0, -1000]);
});
