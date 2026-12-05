import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateItemizedSplits } from '../../shared/itemizedSplits.js';

test('splits each item between its assigned members and allocates tax and tip proportionally', () => {
  const result = calculateItemizedSplits([
    { description: 'Shared meal', amount: 1000, member_ids: [1, 2] },
    { description: 'Drink', amount: 500, member_ids: [2] },
  ], 150, 150);

  assert.deepEqual(result.splits, [
    { member_id: 1, amount: 600 },
    { member_id: 2, amount: 1200 },
  ]);
  assert.deepEqual(result.items[0].shares, [
    { member_id: 1, amount: 500 },
    { member_id: 2, amount: 500 },
  ]);
  assert.equal(result.amount, 1800);
});

test('uses exact largest-remainder allocations for very large tax amounts', () => {
  const result = calculateItemizedSplits([
    { description: 'First', amount: 30_000_000_000, member_ids: [1] },
    { description: 'Second', amount: 60_000_000_000, member_ids: [2] },
  ], 9_000_000_000, 1_000_000_000);

  assert.deepEqual(result.splits, [
    { member_id: 1, amount: 33_333_333_333 },
    { member_id: 2, amount: 66_666_666_667 },
  ]);
  assert.equal(result.splits.reduce((sum, split) => sum + split.amount, 0), result.amount);
});

test('assigns leftover minor units deterministically', () => {
  const result = calculateItemizedSplits([
    { description: 'Shared item', amount: 2, member_ids: [3, 1, 2] },
  ], 0, 0);

  assert.deepEqual(result.items[0].shares, [
    { member_id: 3, amount: 1 },
    { member_id: 1, amount: 1 },
    { member_id: 2, amount: 0 },
  ]);
});
