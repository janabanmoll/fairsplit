import { calculateItemizedSplits } from '../../../shared/itemizedSplits.js';
import { badRequest } from '../utils/errors.js';
import { integer, str } from '../utils/validate.js';

const MAX_AMOUNT = 100_000_000_000;
const MAX_ITEMS = 50;

export function calculateItemizedExpense(rawItems, rawTaxAmount, rawTipAmount, allowedMemberIds) {
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > MAX_ITEMS) {
    throw badRequest(`Add between 1 and ${MAX_ITEMS} items`);
  }

  const items = rawItems.map((rawItem, index) => {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      throw badRequest(`Item ${index + 1} is invalid`);
    }

    const description = str(rawItem.description, `Item ${index + 1}`, { max: 120 });
    const amount = integer(rawItem.amount, `Item ${index + 1} amount`, { min: 1, max: MAX_AMOUNT });
    if (!Array.isArray(rawItem.member_ids) || rawItem.member_ids.length === 0) {
      throw badRequest(`Choose at least one member for ${description}`);
    }

    const memberIds = rawItem.member_ids.map((value) => integer(value, `${description} member`, { min: 1 }));
    if (new Set(memberIds).size !== memberIds.length) {
      throw badRequest(`${description} cannot include the same member twice`);
    }
    if (memberIds.some((memberId) => !allowedMemberIds.has(memberId))) {
      throw badRequest(`${description} includes a member outside this group`);
    }

    return { description, amount, member_ids: memberIds };
  });

  const taxAmount = integer(rawTaxAmount ?? 0, 'Tax', { min: 0, max: MAX_AMOUNT });
  const tipAmount = integer(rawTipAmount ?? 0, 'Tip', { min: 0, max: MAX_AMOUNT });
  const calculation = calculateItemizedSplits(items, taxAmount, tipAmount);
  if (calculation.amount > MAX_AMOUNT) {
    throw badRequest(`Itemized total must not exceed ${MAX_AMOUNT} minor currency units`);
  }

  return calculation;
}
