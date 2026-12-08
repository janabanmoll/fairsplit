export function getAnalyticsDateRange(period, startDate, endDate, expenses, settlements) {
  const rangeEnd = endDate || new Date().toISOString().slice(0, 10);
  let rangeStart = startDate;

  if (!rangeStart && period === 'all') {
    const dates = [
      ...expenses.map((expense) => expense.expense_date),
      ...settlements.map((settlement) => settlement.created_at.slice(0, 10)),
    ];
    rangeStart = dates.length ? dates.reduce((earliest, date) => (date < earliest ? date : earliest), dates[0]) : rangeEnd;
  }

  if (!rangeStart) {
    const days = { day: 1, week: 7, month: 30, quarter: 90, year: 365 }[period] || 30;
    const start = parseDate(rangeEnd);
    start.setUTCDate(start.getUTCDate() - days + 1);
    rangeStart = start.toISOString().slice(0, 10);
  }

  return { rangeStart, rangeEnd };
}

export function defaultAnalyticsGroupBy(period, rangeStart, rangeEnd) {
  const start = parseDate(rangeStart);
  const end = parseDate(rangeEnd);
  const diffDays = (end - start) / (1000 * 60 * 60 * 24);

  if (period === 'day' || diffDays <= 31) return 'day';
  if (period === 'week' || diffDays <= 90) return 'week';
  return 'month';
}

export function buildGroupAnalytics({
  group,
  myMemberId,
  members,
  expenses,
  settlements,
  currentBalances,
  period,
  rangeStart,
  rangeEnd,
  groupBy,
}) {
  const filteredExpenses = expenses.filter((expense) => (
    expense.expense_date >= rangeStart && expense.expense_date <= rangeEnd
  ));
  const filteredSettlements = settlements.filter((settlement) => {
    const date = settlement.created_at.slice(0, 10);
    return date >= rangeStart && date <= rangeEnd;
  });
  const effectiveGroupBy = groupBy || defaultAnalyticsGroupBy(period, rangeStart, rangeEnd);

  return {
    my_member_id: myMemberId,
    summary: computeSummary(filteredExpenses, filteredSettlements, members, myMemberId, currentBalances, group.currency),
    byCategory: computeByCategory(filteredExpenses),
    byMember: computeByMember(filteredExpenses, members),
    byTime: computeByTime(filteredExpenses, effectiveGroupBy, rangeStart, rangeEnd),
    balanceTrend: computeBalanceTrend(members, expenses, settlements, effectiveGroupBy, rangeStart, rangeEnd),
    memberComparison: computeMemberComparison(members, filteredExpenses, filteredSettlements, currentBalances),
    topExpenses: computeTopExpenses(filteredExpenses),
    currency: group.currency,
    period: { start: rangeStart, end: rangeEnd, groupBy: effectiveGroupBy },
  };
}

function computeSummary(expenses, settlements, members, myMemberId, currentBalances, currency) {
  const totalExpenses = expenses.reduce((sum, expense) => sum + expense.amount, 0);
  const totalSettlements = settlements.reduce((sum, settlement) => sum + settlement.amount, 0);
  const balances = members.map((member) => currentBalances.get(member.id) || 0);

  return {
    total_expenses: totalExpenses,
    total_settlements: totalSettlements,
    expense_count: expenses.length,
    settlement_count: settlements.length,
    member_count: members.length,
    net_balance: currentBalances.get(myMemberId) || 0,
    total_owed: balances.filter((balance) => balance < 0).reduce((sum, balance) => sum + Math.abs(balance), 0),
    total_owed_to_you: balances.filter((balance) => balance > 0).reduce((sum, balance) => sum + balance, 0),
    avg_expense: expenses.length > 0 ? Math.round(totalExpenses / expenses.length) : 0,
    currency,
  };
}

function computeByCategory(expenses) {
  const totals = new Map();
  for (const expense of expenses) {
    const category = expense.category || 'other';
    totals.set(category, (totals.get(category) || 0) + expense.amount);
  }
  const total = expenses.reduce((sum, expense) => sum + expense.amount, 0);
  return [...totals]
    .map(([category, amount]) => ({
      category,
      amount,
      percentage: total > 0 ? Math.round((amount / total) * 10000) / 100 : 0,
    }))
    .sort((a, b) => b.amount - a.amount);
}

function computeByMember(expenses, members) {
  const totals = new Map();
  const counts = new Map();
  for (const expense of expenses) {
    totals.set(expense.payer_id, (totals.get(expense.payer_id) || 0) + expense.amount);
    counts.set(expense.payer_id, (counts.get(expense.payer_id) || 0) + 1);
  }
  const total = expenses.reduce((sum, expense) => sum + expense.amount, 0);
  return members
    .map((member) => {
      const amount = totals.get(member.id) || 0;
      return {
        member_id: member.id,
        name: member.name,
        amount,
        percentage: total > 0 ? Math.round((amount / total) * 10000) / 100 : 0,
        expense_count: counts.get(member.id) || 0,
      };
    })
    .sort((a, b) => b.amount - a.amount);
}

function computeByTime(expenses, groupBy, rangeStart, rangeEnd) {
  const buckets = new Map();
  const current = bucketStart(rangeStart, groupBy);
  const end = parseDate(rangeEnd);

  while (current <= end) {
    const key = bucketKey(current, groupBy);
    buckets.set(key, { period: key, amount: 0, count: 0 });
    incrementDate(current, groupBy);
  }

  for (const expense of expenses) {
    const key = bucketKey(parseDate(expense.expense_date), groupBy);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.amount += expense.amount;
      bucket.count += 1;
    }
  }
  return [...buckets.values()].sort((a, b) => a.period.localeCompare(b.period));
}

function bucketKey(date, groupBy) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');

  if (groupBy === 'day') return `${year}-${month}-${day}`;
  if (groupBy === 'month') return `${year}-${month}`;

  const monday = new Date(date);
  const dayOfWeek = monday.getUTCDay();
  monday.setUTCDate(monday.getUTCDate() + (dayOfWeek === 0 ? -6 : 1 - dayOfWeek));
  return `${monday.getUTCFullYear()}-${String(monday.getUTCMonth() + 1).padStart(2, '0')}-${String(monday.getUTCDate()).padStart(2, '0')}`;
}

function incrementDate(date, groupBy) {
  if (groupBy === 'day') date.setUTCDate(date.getUTCDate() + 1);
  else if (groupBy === 'week') date.setUTCDate(date.getUTCDate() + 7);
  else date.setUTCMonth(date.getUTCMonth() + 1);
}

function parseDate(date) {
  return new Date(`${date}T00:00:00.000Z`);
}

function bucketStart(date, groupBy) {
  const start = parseDate(date);
  if (groupBy === 'week') {
    const dayOfWeek = start.getUTCDay();
    start.setUTCDate(start.getUTCDate() + (dayOfWeek === 0 ? -6 : 1 - dayOfWeek));
  } else if (groupBy === 'month') {
    start.setUTCDate(1);
  }
  return start;
}

function computeBalanceTrend(members, expenses, settlements, groupBy, rangeStart, rangeEnd) {
  const events = [
    ...expenses.map((expense) => ({ date: expense.expense_date, type: 'expense', expense })),
    ...settlements.map((settlement) => ({ date: settlement.created_at.slice(0, 10), type: 'settlement', settlement })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const balances = new Map(members.map((member) => [member.id, 0]));

  function applyEvent(event) {
    if (event.type === 'expense') {
      balances.set(event.expense.payer_id, (balances.get(event.expense.payer_id) || 0) + event.expense.amount);
      for (const split of event.expense.splits) {
        balances.set(split.member_id, (balances.get(split.member_id) || 0) - split.amount);
      }
    } else {
      balances.set(event.settlement.from_id, (balances.get(event.settlement.from_id) || 0) + event.settlement.amount);
      balances.set(event.settlement.to_id, (balances.get(event.settlement.to_id) || 0) - event.settlement.amount);
    }
  }

  let eventIndex = 0;
  while (eventIndex < events.length && events[eventIndex].date < rangeStart) {
    applyEvent(events[eventIndex++]);
  }

  const result = [];
  const end = parseDate(rangeEnd);
  const current = bucketStart(rangeStart, groupBy);
  while (current <= end) {
    const next = new Date(current);
    incrementDate(next, groupBy);
    next.setUTCDate(next.getUTCDate() - 1);
    const bucketEnd = next < end ? next : end;

    while (eventIndex < events.length && events[eventIndex].date <= bucketEnd.toISOString().slice(0, 10)) {
      applyEvent(events[eventIndex++]);
    }
    result.push({
      period: bucketKey(current, groupBy),
      balances: Object.fromEntries(members.map((member) => [member.id, balances.get(member.id) || 0])),
    });
    incrementDate(current, groupBy);
  }
  return result;
}

function computeMemberComparison(members, expenses, settlements, currentBalances) {
  const paid = new Map();
  const owed = new Map();
  const received = new Map();

  for (const expense of expenses) {
    paid.set(expense.payer_id, (paid.get(expense.payer_id) || 0) + expense.amount);
    for (const split of expense.splits) owed.set(split.member_id, (owed.get(split.member_id) || 0) + split.amount);
  }
  for (const settlement of settlements) {
    received.set(settlement.to_id, (received.get(settlement.to_id) || 0) + settlement.amount);
  }

  return members.map((member) => {
    const balance = currentBalances.get(member.id) || 0;
    const memberPaid = paid.get(member.id) || 0;
    const memberOwed = owed.get(member.id) || 0;
    const memberReceived = received.get(member.id) || 0;
    return {
      member_id: member.id,
      name: member.name,
      balance,
      paid: memberPaid,
      owed: memberOwed,
      received: memberReceived,
      net_flow: memberPaid + memberReceived - memberOwed,
      is_settled: balance === 0,
    };
  });
}

function computeTopExpenses(expenses, limit = 10) {
  return [...expenses]
    .sort((a, b) => b.amount - a.amount)
    .slice(0, limit)
    .map((expense) => ({
      id: expense.id,
      title: expense.title,
      amount: expense.amount,
      category: expense.category,
      date: expense.expense_date,
      payer_name: expense.payer_name,
    }));
}
