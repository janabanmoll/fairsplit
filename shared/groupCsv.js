import { currencyFractionDigits, currencyScale } from './currencies.js';

function csvCell(value) {
  const text = value === undefined || value === null ? '' : String(value);
  const safeText = /^[\t\r\n ]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replace(/"/g, '""')}"`;
}

function amountText(minorUnits, currency) {
  if (!Number.isSafeInteger(minorUnits)) {
    throw new TypeError('CSV amounts must be safe integer minor units');
  }

  const digits = currencyFractionDigits(currency);
  const scale = currencyScale(currency);
  const absoluteAmount = Math.abs(minorUnits);
  const sign = minorUnits < 0 ? '-' : '';
  const whole = Math.floor(absoluteAmount / scale);
  if (digits === 0) return `${sign}${whole}`;

  const fraction = String(absoluteAmount % scale).padStart(digits, '0');
  return `${sign}${whole}.${fraction}`;
}

export function buildGroupCsv({ group, members, expenses, settlements }) {
  const currency = group.currency || 'INR';
  const exportMembers = new Map(members.map((member) => [member.id, member]));
  const addExportMember = (id, name) => {
    if (Number.isInteger(id) && !exportMembers.has(id)) {
      exportMembers.set(id, { id, name });
    }
  };
  for (const expense of expenses) {
    addExportMember(expense.payer_id, expense.payer_name);
    for (const split of expense.splits) {
      addExportMember(split.member_id, split.member_name);
    }
  }
  for (const settlement of settlements) {
    addExportMember(settlement.from_id, settlement.from_name);
    addExportMember(settlement.to_id, settlement.to_name);
  }
  const csvMembers = [...exportMembers.values()];
  const memberColumns = csvMembers.map((member) => `Share - ${member.name} (#${member.id})`);
  const header = [
    'Group',
    'Record type',
    'Date',
    'Description',
    'Note',
    'Category',
    'Paid by',
    'Paid to',
    'Total amount',
    'Currency',
    'Tax',
    'Tip',
    'Item details',
    ...memberColumns,
  ];

  const records = [
    ...expenses.map((expense) => ({
      date: expense.expense_date,
      type: 'Expense',
      expense,
    })),
    ...settlements.map((settlement) => ({
      date: settlement.created_at?.slice(0, 10) || '',
      type: 'Settlement',
      settlement,
    })),
  ].sort((left, right) => (
    right.date.localeCompare(left.date) || left.type.localeCompare(right.type)
  ));

  const rows = records.map(({ date, type, expense, settlement }) => {
    if (expense) {
      const sharesByMember = new Map(expense.splits.map((split) => [split.member_id, split.amount]));
      return [
        group.name,
        type,
        date,
        expense.title,
        expense.note || '',
        expense.category,
        expense.payer_name,
        '',
        amountText(expense.amount, currency),
        currency,
        amountText(expense.tax_amount ?? 0, currency),
        amountText(expense.tip_amount ?? 0, currency),
        expense.items?.length
          ? JSON.stringify(expense.items.map((item) => ({
            description: item.description,
            amount: amountText(item.amount, currency),
            members: item.shares.map((share) => ({
              id: share.member_id,
              name: share.member_name || exportMembers.get(share.member_id)?.name || '',
            })),
          })))
          : '',
        ...csvMembers.map((member) => (
          sharesByMember.has(member.id) ? amountText(sharesByMember.get(member.id), currency) : ''
        )),
      ];
    }

    return [
      group.name,
      type,
      date,
      settlement.note || 'Settlement',
      '',
      'Settlement',
      settlement.from_name,
      settlement.to_name,
      amountText(settlement.amount, currency),
      currency,
      '',
      '',
      '',
      ...csvMembers.map(() => ''),
    ];
  });

  return `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
