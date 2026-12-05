function proportionalShares(total, weightedMembers) {
  if (total === 0) return weightedMembers.map(({ member_id }) => ({ member_id, amount: 0 }));

  const totalWeight = weightedMembers.reduce((sum, member) => sum + BigInt(member.weight), 0n);
  const allocations = weightedMembers.map(({ member_id, weight }, index) => {
    const numerator = BigInt(total) * BigInt(weight);
    return {
      member_id,
      index,
      amount: Number(numerator / totalWeight),
      remainder: numerator % totalWeight,
    };
  });
  const remainder = total - allocations.reduce((sum, allocation) => sum + allocation.amount, 0);
  const order = [...allocations].sort((left, right) => (
    left.remainder === right.remainder
      ? left.index - right.index
      : left.remainder > right.remainder ? -1 : 1
  ));

  for (let index = 0; index < remainder; index += 1) order[index].amount += 1;
  return allocations.map(({ member_id, amount }) => ({ member_id, amount }));
}

export function calculateItemizedSplits(items, taxAmount, tipAmount) {
  const baseByMember = new Map();
  const allocatedItems = items.map((item) => {
    const base = Math.floor(item.amount / item.member_ids.length);
    const remainder = item.amount % item.member_ids.length;
    const shares = item.member_ids.map((member_id, index) => {
      const amount = base + (index < remainder ? 1 : 0);
      baseByMember.set(member_id, (baseByMember.get(member_id) || 0) + amount);
      return { member_id, amount };
    });

    return { ...item, shares };
  });

  const weightedMembers = [...baseByMember].map(([member_id, weight]) => ({ member_id, weight }));
  const taxShares = new Map(proportionalShares(taxAmount, weightedMembers).map((share) => [share.member_id, share.amount]));
  const tipShares = new Map(proportionalShares(tipAmount, weightedMembers).map((share) => [share.member_id, share.amount]));
  const splits = weightedMembers.map(({ member_id, weight }) => ({
    member_id,
    amount: weight + taxShares.get(member_id) + tipShares.get(member_id),
  }));
  const subtotal = items.reduce((sum, item) => sum + item.amount, 0);

  return {
    subtotal,
    tax_amount: taxAmount,
    tip_amount: tipAmount,
    amount: subtotal + taxAmount + tipAmount,
    items: allocatedItems,
    splits,
  };
}
