import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateSplits } from '../src/services/splits.js';

const ids = new Set([1, 2, 3]);

test('equal split distributes leftover paise deterministically', () => {
  const result = calculateSplits(100, 'equal', [{ member_id: 1 }, { member_id: 2 }, { member_id: 3 }], ids);
  assert.deepEqual(result.map((s) => s.amount), [34, 33, 33]);
  assert.equal(result.reduce((sum, s) => sum + s.amount, 0), 100);
});

test('exact amounts must total the expense', () => {
  assert.throws(
    () => calculateSplits(1000, 'amounts', [{ member_id: 1, value: 600 }, { member_id: 2, value: 300 }], ids),
    /must add up/,
  );
  const result = calculateSplits(1000, 'amounts', [{ member_id: 1, value: 600 }, { member_id: 2, value: 400 }], ids);
  assert.deepEqual(result.map((s) => s.amount), [600, 400]);
});

test('percentages are rounded but still add up to every paisa', () => {
  const result = calculateSplits(
    1001,
    'percent',
    [{ member_id: 1, value: 33.33 }, { member_id: 2, value: 33.33 }, { member_id: 3, value: 33.34 }],
    ids,
  );
  assert.equal(result.reduce((sum, s) => sum + s.amount, 0), 1001);
});

test('rejects duplicate members and outsiders', () => {
  assert.throws(
    () => calculateSplits(100, 'equal', [{ member_id: 1 }, { member_id: 1 }], ids),
    /cannot appear twice/,
  );
  assert.throws(
    () => calculateSplits(100, 'equal', [{ member_id: 9 }], ids),
    /does not belong/,
  );
});
