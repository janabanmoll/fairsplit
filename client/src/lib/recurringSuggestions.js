function normalizedTitle(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function daysBetween(left, right) {
  return (Date.parse(`${right}T00:00:00Z`) - Date.parse(`${left}T00:00:00Z`)) / 86_400_000;
}

function frequencyFor(expenses) {
  const gaps = expenses.slice(-3).slice(1).map((expense, index) => daysBetween(expenses.slice(-3)[index].expense_date, expense.expense_date));
  if (gaps.every((gap) => gap >= 6 && gap <= 8)) return 'weekly';
  if (gaps.every((gap) => gap >= 26 && gap <= 35)) return 'monthly';
  if (gaps.every((gap) => gap >= 360 && gap <= 370)) return 'yearly';
  return null;
}

function nextDate(date, frequency) {
  const [year, month, day] = date.split('-').map(Number);
  if (frequency === 'weekly') return new Date(Date.UTC(year, month - 1, day + 7)).toISOString().slice(0, 10);
  const targetYear = frequency === 'yearly' ? year + 1 : year + Math.floor(month / 12);
  const targetMonth = frequency === 'yearly' ? month - 1 : month % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

export function findRecurringSuggestions(expenses, schedules = [], today = new Date().toISOString().slice(0, 10)) {
  const scheduled = new Set(schedules.map((schedule) => `${normalizedTitle(schedule.title)}:${schedule.category}`));
  const grouped = new Map();

  for (const expense of expenses) {
    const title = normalizedTitle(expense.title);
    if (!title || !expense.expense_date) continue;
    const key = `${title}:${expense.category}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(expense);
  }

  const suggestions = [];
  for (const [key, items] of grouped) {
    if (scheduled.has(key)) continue;
    const recent = [...new Map(items.map((item) => [item.expense_date, item])).values()]
      .sort((left, right) => left.expense_date.localeCompare(right.expense_date))
      .slice(-3);
    if (recent.length < 3) continue;

    const frequency = frequencyFor(recent);
    if (!frequency) continue;
    const amounts = recent.map((item) => Number(item.amount));
    if ((Math.max(...amounts) - Math.min(...amounts)) / Math.max(...amounts) > 0.2) continue;

    const lastDate = recent[recent.length - 1].expense_date;
    const ageDays = daysBetween(lastDate, today);
    if (ageDays < 0 || ageDays > (frequency === 'yearly' ? 400 : frequency === 'monthly' ? 45 : 14)) continue;

    const latest = recent[recent.length - 1];
    suggestions.push({
      title: latest.title,
      category: latest.category,
      amount: latest.amount,
      payer_id: latest.payer_id,
      frequency,
      start_date: nextDate(lastDate, frequency),
    });
  }

  return suggestions;
}
