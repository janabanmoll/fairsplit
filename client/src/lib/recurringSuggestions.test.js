import assert from 'node:assert/strict';
import test from 'node:test';
import { findRecurringSuggestions } from './recurringSuggestions.js';

test('suggests a monthly schedule for repeated, similarly priced expenses', () => {
  const expenses = [
    { title: 'Flat rent', category: 'bills', amount: 100000, payer_id: 1, expense_date: '2026-03-05' },
    { title: 'Flat rent', category: 'bills', amount: 100000, payer_id: 1, expense_date: '2026-04-05' },
    { title: 'Flat rent!', category: 'bills', amount: 105000, payer_id: 1, expense_date: '2026-05-05' },
  ];

  assert.deepEqual(findRecurringSuggestions(expenses, [], '2026-05-10'), [{
    title: 'Flat rent!',
    category: 'bills',
    amount: 105000,
    payer_id: 1,
    frequency: 'monthly',
    start_date: '2026-06-05',
  }]);
});

test('does not suggest irregular, stale, or already scheduled expenses', () => {
  const expenses = [
    { title: 'Internet', category: 'bills', amount: 5000, payer_id: 1, expense_date: '2025-01-05' },
    { title: 'Internet', category: 'bills', amount: 5000, payer_id: 1, expense_date: '2025-02-05' },
    { title: 'Internet', category: 'bills', amount: 5000, payer_id: 1, expense_date: '2025-03-05' },
    { title: 'Taxi', category: 'travel', amount: 1000, payer_id: 1, expense_date: '2026-05-01' },
    { title: 'Taxi', category: 'travel', amount: 1000, payer_id: 1, expense_date: '2026-05-10' },
    { title: 'Taxi', category: 'travel', amount: 1000, payer_id: 1, expense_date: '2026-05-25' },
  ];

  assert.deepEqual(findRecurringSuggestions(expenses, [{ title: 'Internet', category: 'bills' }], '2026-05-25'), []);
});
