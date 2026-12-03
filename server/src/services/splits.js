import { badRequest } from '../utils/errors.js';
import { integer, oneOf } from '../utils/validate.js';

const MODES = ['equal', 'amounts', 'percent'];

/**
 * Turn a client split request into exact integer minor currency units.
 * The returned amounts always sum to `total` — a core invariant of the app.
 */
export function calculateSplits(total, mode, rawSplits, allowedMemberIds) {
  oneOf(mode, MODES, 'Split mode');
  if (!Array.isArray(rawSplits) || rawSplits.length === 0) {
    throw badRequest('Choose at least one member to split this expense with');
  }

  const splits = rawSplits.map((split) => {
    if (!split || typeof split !== 'object') throw badRequest('Invalid split entry');
    const memberId = integer(split.member_id, 'Split member', { min: 1 });
    if (!allowedMemberIds.has(memberId)) throw badRequest('A split member does not belong to this group');
    return { member_id: memberId, value: split.value };
  });

  if (new Set(splits.map((s) => s.member_id)).size !== splits.length) {
    throw badRequest('The same member cannot appear twice in a split');
  }

  if (mode === 'equal') {
    const base = Math.floor(total / splits.length);
    const remainder = total % splits.length;
    return splits.map((s, index) => ({ member_id: s.member_id, amount: base + (index < remainder ? 1 : 0) }));
  }

  if (mode === 'amounts') {
    const amounts = splits.map((s) => integer(s.value, 'Split amount', { min: 0, max: total }));
    const sum = amounts.reduce((acc, value) => acc + value, 0);
    if (sum !== total) throw badRequest('Split amounts must add up to the expense total');
    return splits.map((s, index) => ({ member_id: s.member_id, amount: amounts[index] }));
  }

  // Percentages -> basis points, then largest-remainder distribution so the
  // rounded minor units still add up to exactly the expense total.
  const basisPoints = splits.map((s) => {
    const value = Number(s.value);
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw badRequest('Each percentage must be between 0 and 100');
    }
    return Math.round(value * 100);
  });
  const bpTotal = basisPoints.reduce((acc, value) => acc + value, 0);
  if (bpTotal !== 10000) throw badRequest('Percentages must add up to 100%');

  const floors = basisPoints.map((bp) => Math.floor((total * bp) / 10000));
  const left = total - floors.reduce((acc, value) => acc + value, 0);
  const order = basisPoints
    .map((bp, index) => ({ index, fraction: (total * bp) / 10000 - floors[index] }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);

  for (let i = 0; i < left; i += 1) floors[order[i].index] += 1;
  return splits.map((s, index) => ({ member_id: s.member_id, amount: floors[index] }));
}
