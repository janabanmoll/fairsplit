import { calculateItemizedSplits } from './itemizedSplits.js';
import { currencyFractionDigits, currencyScale } from './currencies.js';

const MAX_MINOR_UNITS = 100_000_000_000;
const CATEGORIES = new Set(['food', 'travel', 'stay', 'shopping', 'bills', 'entertainment', 'health', 'other']);

function parseCsvRecords(source) {
  const text = source.replace(/^\uFEFF/, '');
  const records = [];
  let record = [];
  let cell = '';
  let quoted = false;
  let afterQuote = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
        afterQuote = true;
      } else {
        cell += character;
      }
      continue;
    }

    if (character === '"') {
      if (cell.length || afterQuote) throw new Error('CSV contains a quote in an unexpected position.');
      quoted = true;
    } else if (character === ',') {
      record.push(cell);
      cell = '';
      afterQuote = false;
    } else if (character === '\r' || character === '\n') {
      record.push(cell);
      records.push(record);
      record = [];
      cell = '';
      afterQuote = false;
      if (character === '\r' && text[index + 1] === '\n') index += 1;
    } else if (afterQuote) {
      if (!/^\s$/.test(character)) throw new Error('CSV contains unexpected text after a quoted value.');
    } else {
      cell += character;
    }
  }

  if (quoted) throw new Error('CSV has an unclosed quoted value.');
  if (cell.length || record.length || afterQuote) {
    record.push(cell);
    records.push(record);
  }
  return records;
}

function decodeCell(value) {
  const text = String(value ?? '');
  return text.startsWith("'") && /^[\t\r\n ]*[=+\-@]/.test(text.slice(1))
    ? text.slice(1)
    : text;
}

function normalizeName(value) {
  return String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
}

function parseMinorUnits(value, currency, label, { optional = false } = {}) {
  const text = decodeCell(value).trim();
  if (!text && optional) return 0;
  const digits = currencyFractionDigits(currency);
  const pattern = digits === 0
    ? /^\d+$/
    : new RegExp(`^\\d+(?:\\.\\d{1,${digits}})?$`);
  if (!pattern.test(text)) throw new Error(`${label} must be a non-negative amount in ${currency}.`);

  const [whole, fraction = ''] = text.split('.');
  const scale = currencyScale(currency);
  const minorUnits = BigInt(whole) * BigInt(scale)
    + BigInt((fraction + '0'.repeat(digits)).slice(0, digits) || '0');
  if (minorUnits > BigInt(MAX_MINOR_UNITS)) throw new Error(`${label} exceeds the supported expense limit.`);
  return Number(minorUnits);
}

function parseDate(value) {
  const text = decodeCell(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error('Date must use YYYY-MM-DD format.');
  const date = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    throw new Error('Date is not a valid calendar date.');
  }
  return text;
}

function resolveMember(name, sourceId, members, label) {
  const normalizedName = normalizeName(name);
  if (sourceId !== undefined && sourceId !== null) {
    const idMatch = members.find((member) => (
      Number(member.id) === Number(sourceId) && normalizeName(member.name) === normalizedName
    ));
    if (idMatch) return idMatch;
  }
  const matches = members.filter((member) => normalizeName(member.name) === normalizedName);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw new Error(`${label} “${name}” matches more than one group member.`);
  throw new Error(`${label} “${name}” is not a member of this group.`);
}

function readCell(record, headerIndex, name) {
  const index = headerIndex.get(name.toLowerCase());
  return index === undefined ? '' : decodeCell(record[index] ?? '').trim();
}

function parseShareColumns(headers) {
  return headers.flatMap((header, index) => {
    const match = /^Share - (.*) \(#(\d+)\)$/i.exec(header);
    return match ? [{ index, name: match[1], memberId: Number(match[2]) }] : [];
  });
}

function mapItemDetails(value, currency, members) {
  const text = decodeCell(value).trim();
  if (!text) return null;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Item details are not valid JSON.');
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 50) {
    throw new Error('Item details must contain between 1 and 50 items.');
  }
  return parsed.map((item, index) => {
    if (!item || typeof item !== 'object' || !Array.isArray(item.members) || !item.members.length) {
      throw new Error(`Item ${index + 1} has no assigned members.`);
    }
    const description = String(item.description || '').trim();
    if (!description || description.length > 120) throw new Error(`Item ${index + 1} has an invalid description.`);
    const amount = parseMinorUnits(item.amount, currency, `Item ${index + 1} amount`);
    if (!amount) throw new Error(`Item ${index + 1} amount must be greater than zero.`);
    const memberIds = item.members.map((sourceMember) => resolveMember(
      sourceMember?.name,
      sourceMember?.id,
      members,
      `Item ${index + 1} member`,
    ).id);
    if (new Set(memberIds).size !== memberIds.length) throw new Error(`Item ${index + 1} repeats a member.`);
    return { description, amount, member_ids: memberIds };
  });
}

export function parseGroupCsv(source, { group, members }) {
  if (typeof source !== 'string') throw new TypeError('CSV content must be text.');
  if (source.length > 5 * 1024 * 1024) throw new Error('CSV files must be 5 MB or smaller.');
  const records = parseCsvRecords(source);
  if (records.length < 2) throw new Error('CSV must include a header and at least one data row.');

  const headers = records[0].map((header) => header.trim());
  const headerIndex = new Map(headers.map((header, index) => [header.toLowerCase(), index]));
  const requiredHeaders = ['Record type', 'Date', 'Description', 'Category', 'Paid by', 'Total amount', 'Currency'];
  const missing = requiredHeaders.filter((header) => !headerIndex.has(header.toLowerCase()));
  if (missing.length) throw new Error(`This is not a FairSplit group CSV. Missing: ${missing.join(', ')}.`);
  const shareColumns = parseShareColumns(headers);
  if (shareColumns.length === 0) throw new Error('CSV must include at least one “Share - member (#id)” column.');

  const rows = [];
  let skippedSettlements = 0;
  const groupCurrency = String(group.currency || 'INR').toUpperCase();
  const itemDetailsIndex = headerIndex.get('item details');

  for (let index = 1; index < records.length; index += 1) {
    const record = records[index];
    if (record.every((value) => !String(value).trim())) continue;
    const rowNumber = index + 1;
    const result = { rowNumber, error: '', warning: '', splits: [], items: null };
    try {
      if (record.length !== headers.length) throw new Error(`Expected ${headers.length} columns but found ${record.length}.`);
      const recordType = readCell(record, headerIndex, 'Record type');
      if (recordType.toLowerCase() === 'settlement') {
        skippedSettlements += 1;
        continue;
      }
      if (recordType.toLowerCase() !== 'expense') throw new Error(`Unsupported record type “${recordType}”.`);

      const currency = readCell(record, headerIndex, 'Currency').toUpperCase();
      if (currency !== groupCurrency) throw new Error(`Currency ${currency || '(blank)'} does not match this group’s ${groupCurrency} currency.`);

      result.title = readCell(record, headerIndex, 'Description');
      if (result.title.length < 2 || result.title.length > 120) throw new Error('Description must be between 2 and 120 characters.');
      result.note = readCell(record, headerIndex, 'Note');
      if (result.note.length > 500) throw new Error('Note must be 500 characters or fewer.');
      result.date = parseDate(readCell(record, headerIndex, 'Date'));
      result.category = readCell(record, headerIndex, 'Category').toLowerCase();
      if (!CATEGORIES.has(result.category)) throw new Error(`Unsupported category “${result.category}”.`);
      result.payer_name = readCell(record, headerIndex, 'Paid by');
      result.payer_id = resolveMember(result.payer_name, undefined, members, 'Payer').id;
      result.amount = parseMinorUnits(readCell(record, headerIndex, 'Total amount'), currency, 'Total amount');
      if (result.amount === 0) throw new Error('Total amount must be greater than zero.');
      result.tax_amount = parseMinorUnits(readCell(record, headerIndex, 'Tax'), currency, 'Tax', { optional: true });
      result.tip_amount = parseMinorUnits(readCell(record, headerIndex, 'Tip'), currency, 'Tip', { optional: true });
      if (result.tax_amount + result.tip_amount > result.amount) {
        throw new Error('Tax and tip cannot be greater than the total amount.');
      }

      const splitMembers = new Set();
      result.splits = shareColumns.flatMap((column) => {
        const amountText = decodeCell(record[column.index] ?? '').trim();
        if (!amountText) return [];
        const member = resolveMember(column.name, column.memberId, members, 'Split member');
        if (splitMembers.has(member.id)) throw new Error(`Member “${member.name}” appears in more than one share column.`);
        splitMembers.add(member.id);
        return [{ member_id: member.id, value: parseMinorUnits(amountText, currency, `${member.name} share`) }];
      });
      if (!result.splits.length) throw new Error('Expense has no member shares.');
      if (result.splits.reduce((sum, split) => sum + split.value, 0) !== result.amount) {
        throw new Error('Member shares do not add up to the total amount.');
      }

      result.items = itemDetailsIndex === undefined
        ? null
        : mapItemDetails(record[itemDetailsIndex], currency, members);
      if (result.items) {
        const calculation = calculateItemizedSplits(result.items, result.tax_amount, result.tip_amount);
        if (calculation.amount !== result.amount) throw new Error('Item details, tax, and tip do not add up to the total.');
        const exportedShares = new Map(result.splits.map((split) => [split.member_id, split.value]));
        if (calculation.splits.length !== exportedShares.size
          || calculation.splits.some((split) => exportedShares.get(split.member_id) !== split.amount)) {
          throw new Error('Member shares do not match the item details.');
        }
      }
      result.currency = currency;
    } catch (error) {
      result.error = error.message;
    }
    rows.push(result);
  }

  return { rows, skippedSettlements };
}

export function expenseImportSignature(expense) {
  const splits = [...(expense.splits || [])]
    .map((split) => [Number(split.member_id), Number(split.amount ?? split.value)])
    .sort((left, right) => left[0] - right[0]);
  return JSON.stringify({
    date: expense.expense_date || expense.date,
    title: String(expense.title || '').trim().toLocaleLowerCase('en'),
    category: expense.category,
    payer: Number(expense.payer_id),
    amount: Number(expense.amount),
    tax: Number(expense.tax_amount || 0),
    tip: Number(expense.tip_amount || 0),
    note: String(expense.note || '').trim(),
    splits,
  });
}
