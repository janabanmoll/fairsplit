import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGroupCsv } from '../../shared/groupCsv.js';
import { expenseImportSignature, parseGroupCsv } from '../../shared/groupCsvImport.js';

test('exports expenses, member shares, and settlements as chronological CSV rows', () => {
  const csv = buildGroupCsv({
    group: { name: 'Trip', currency: 'INR' },
    members: [
      { id: 10, name: 'Dev' },
      { id: 11, name: 'Rai' },
    ],
    expenses: [{
      expense_date: '2026-04-03',
      title: '=SUM(A1:A2), "dinner"',
      category: 'food',
      payer_name: 'Rai',
      amount: 1234,
      tax_amount: 100,
      tip_amount: 20,
      splits: [
        { member_id: 10, amount: 1234 },
        { member_id: 11, amount: 0 },
      ],
    }],
    settlements: [{
      created_at: '2026-04-04 10:30:00',
      note: '',
      from_name: 'Rai',
      to_name: 'Dev',
      amount: 100,
    }],
  });
  const rows = csv.slice(1).trimEnd().split('\r\n');

  assert.equal(rows.length, 3);
  assert.equal(
    rows[0],
    '"Group","Record type","Date","Description","Note","Category","Paid by","Paid to","Total amount","Currency","Tax","Tip","Item details","Share - Dev (#10)","Share - Rai (#11)"',
  );
  assert.equal(
    rows[1],
    '"Trip","Settlement","2026-04-04","Settlement","","Settlement","Rai","Dev","1.00","INR","","","","",""',
  );
  assert.equal(
    rows[2],
    '"Trip","Expense","2026-04-03","\'=SUM(A1:A2), ""dinner""","","food","Rai","","12.34","INR","1.00","0.20","","12.34","0.00"',
  );
});

test('uses the group currency precision for zero-decimal currencies', () => {
  const csv = buildGroupCsv({
    group: { name: 'Tokyo', currency: 'JPY' },
    members: [],
    expenses: [{
      expense_date: '2026-04-03',
      title: 'Meal',
      category: 'food',
      payer_name: 'Aki',
      amount: 1234,
      splits: [],
    }],
    settlements: [],
  });

  assert.ok(csv.includes('"1234","JPY","0","0"'));
});

test('keeps removed members in historical CSV share columns', () => {
  const csv = buildGroupCsv({
    group: { name: 'Trip', currency: 'INR' },
    members: [{ id: 10, name: 'Dev' }],
    expenses: [{
      expense_date: '2026-04-03',
      title: 'Dinner',
      category: 'food',
      payer_id: 10,
      payer_name: 'Dev',
      amount: 1000,
      splits: [
        { member_id: 10, member_name: 'Dev', amount: 500 },
        { member_id: 11, member_name: 'Rai', amount: 500 },
      ],
    }],
    settlements: [],
  });

  assert.ok(csv.includes('"Share - Dev (#10)","Share - Rai (#11)"'));
  assert.ok(csv.includes('"5.00","5.00"'));
});

test('imports FairSplit exports, maps members by name, and preserves itemization and notes', () => {
  const csv = buildGroupCsv({
    group: { name: 'Dinner', currency: 'INR' },
    members: [{ id: 10, name: 'Dev' }, { id: 11, name: 'Rai' }],
    expenses: [{
      expense_date: '2026-04-03',
      title: 'Meal, dessert',
      note: 'Team dinner',
      category: 'food',
      payer_id: 11,
      payer_name: 'Rai',
      amount: 1150,
      tax_amount: 100,
      tip_amount: 50,
      splits: [
        { member_id: 10, member_name: 'Dev', amount: 575 },
        { member_id: 11, member_name: 'Rai', amount: 575 },
      ],
      items: [{
        description: 'Shared meal',
        amount: 1000,
        shares: [
          { member_id: 10, member_name: 'Dev' },
          { member_id: 11, member_name: 'Rai' },
        ],
      }],
    }],
    settlements: [{
      created_at: '2026-04-04 10:30:00',
      note: 'Already settled',
      from_name: 'Rai',
      to_name: 'Dev',
      amount: 100,
    }],
  });
  const parsed = parseGroupCsv(csv, {
    group: { currency: 'INR' },
    members: [{ id: 20, name: 'Dev' }, { id: 21, name: 'Rai' }],
  });
  assert.equal(parsed.skippedSettlements, 1);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].error, '');
  assert.equal(parsed.rows[0].title, 'Meal, dessert');
  assert.equal(parsed.rows[0].note, 'Team dinner');
  assert.equal(parsed.rows[0].payer_id, 21);
  assert.deepEqual(parsed.rows[0].splits, [
    { member_id: 20, value: 575 },
    { member_id: 21, value: 575 },
  ]);
  assert.deepEqual(parsed.rows[0].items, [{
    description: 'Shared meal',
    amount: 1000,
    member_ids: [20, 21],
  }]);

  const signature = expenseImportSignature(parsed.rows[0]);
  assert.equal(signature, expenseImportSignature({ ...parsed.rows[0], rowNumber: 99 }));
  assert.notEqual(signature, expenseImportSignature({ ...parsed.rows[0], amount: 1151 }));
});

test('reports invalid CSV expense rows without losing valid rows', () => {
  const csv = buildGroupCsv({
    group: { name: 'Flat', currency: 'INR' },
    members: [{ id: 10, name: 'Dev' }],
    expenses: [
      {
        expense_date: '2026-04-03',
        title: 'Valid lunch',
        category: 'food',
        payer_id: 10,
        payer_name: 'Dev',
        amount: 500,
        splits: [{ member_id: 10, amount: 500 }],
      },
      {
        expense_date: '2026-04-04',
        title: 'Invalid share',
        category: 'food',
        payer_id: 10,
        payer_name: 'Dev',
        amount: 600,
        splits: [{ member_id: 10, amount: 500 }],
      },
    ],
    settlements: [],
  });
  const parsed = parseGroupCsv(csv, {
    group: { currency: 'INR' },
    members: [{ id: 10, name: 'Dev' }],
  });
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows.find((row) => row.title === 'Valid lunch').error, '');
  assert.match(parsed.rows.find((row) => row.title === 'Invalid share').error, /do not add up/);
});
