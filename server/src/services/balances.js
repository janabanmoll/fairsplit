/**
 * Net balance per member, in the group's integer minor currency units.
 * Positive = the group owes this member money. Negative = this member owes.
 *
 * Expense: payer is credited, every split participant is debited.
 * Settlement: the payer is credited, the receiver is debited.
 */
export function computeBalances(members, expenses = [], settlements = []) {
  const balances = new Map(members.map((member) => [member.id, 0]));
  const adjust = (id, delta) => {
    if (balances.has(id)) balances.set(id, balances.get(id) + delta);
  };

  for (const expense of expenses) {
    adjust(expense.payer_id, expense.amount);
    for (const split of expense.splits || []) adjust(split.member_id, -split.amount);
  }

  for (const settlement of settlements) {
    adjust(settlement.from_id, settlement.amount);
    adjust(settlement.to_id, -settlement.amount);
  }

  return balances;
}

export function balancesWithMembers(members, balances) {
  return members
    .map((member) => ({ ...member, balance: balances.get(member.id) ?? 0 }))
    .sort((a, b) => b.balance - a.balance);
}
