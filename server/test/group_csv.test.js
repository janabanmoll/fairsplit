import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGroupCsv } from '../../shared/groupCsv.js';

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
    '"Group","Record type","Date","Description","Category","Paid by","Paid to","Total amount","Currency","Tax","Tip","Share - Dev (#10)","Share - Rai (#11)"',
  );
  assert.equal(
    rows[1],
    '"Trip","Settlement","2026-04-04","Settlement","Settlement","Rai","Dev","1.00","INR","","","",""',
  );
  assert.equal(
    rows[2],
    '"Trip","Expense","2026-04-03","\'=SUM(A1:A2), ""dinner""","food","Rai","","12.34","INR","1.00","0.20","12.34","0.00"',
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
