import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft, BarChart2, TrendingUp, PieChart, DollarSign, Users, RefreshCw } from 'lucide-react';
import { api } from '../lib/api.js';
import { money, monthLabel, dateLabel } from '../lib/format.js';
import { useToast } from '../context/ToastContext.jsx';
import {
  LineChartWidget,
  BarChartWidget,
  DonutChartWidget,
  StackedBarChartWidget,
} from '../components/Chart.jsx';
import useAutoRefresh from '../hooks/useAutoRefresh.js';

const PERIODS = [
  { value: 'week', label: 'Last 7 days' },
  { value: 'month', label: 'Last 30 days' },
  { value: 'quarter', label: 'Last 3 months' },
  { value: 'year', label: 'Last 12 months' },
  { value: 'all', label: 'All time' },
];

const GROUP_BY = [
  { value: 'day', label: 'Daily' },
  { value: 'week', label: 'Weekly' },
  { value: 'month', label: 'Monthly' },
];

export default function Analytics() {
  const { id } = useParams();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [period, setPeriod] = useState('month');
  const [groupBy, setGroupBy] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const hasLoadedRef = useRef(false);

  const load = useCallback(async () => {
    if (!hasLoadedRef.current) setLoading(true);
    try {
      const params = new URLSearchParams({ period });
      if (groupBy) params.set('group_by', groupBy);
      if (startDate) params.set('start_date', startDate);
      if (endDate) params.set('end_date', endDate);
      const result = await api(`/groups/${id}/analytics?${params.toString()}`);
      hasLoadedRef.current = true;
      setData(result.analytics);
      setError('');
    } catch (err) {
      setError(err.message);
      if (!hasLoadedRef.current) toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [id, period, groupBy, startDate, endDate, toast]);

  useEffect(() => {
    hasLoadedRef.current = false;
    setData(null);
    load();
  }, [load]);
  useAutoRefresh(load);

  if (loading && !data) return <div className="loading-grid"><div className="skeleton skeleton--hero" /><div className="skeleton skeleton--card" /><div className="skeleton skeleton--card" /></div>;
  if (!data) return <div className="empty-state"><h3>Analytics unavailable</h3><p>{error || 'Could not load analytics for this group.'}</p><Link className="button button--primary" to="/groups">Back to groups</Link></div>;

  const { summary, byCategory, byMember, byTime, balanceTrend, memberComparison, topExpenses, currency, period: periodInfo, my_member_id: myMemberId } = data;
  const myComparison = memberComparison.find((member) => member.member_id === myMemberId);

  // Prepare chart data
  const timeSeriesData = byTime.map((d) => ({
    period: d.period,
    amount: d.amount,
    count: d.count,
    label: formatPeriodLabel(d.period, groupBy || periodInfo.groupBy),
  }));

  const categoryData = byCategory.slice(0, 8).map((d) => ({
    category: d.category,
    amount: d.amount,
    percentage: d.percentage,
    color: getCategoryColor(d.category),
  }));

  const memberData = byMember.map((d) => ({
    name: d.name,
    paid: d.amount,
    percentage: d.percentage,
    expense_count: d.expense_count,
  }));

  const balanceSeries = balanceTrend.map((d) => ({
    period: d.period,
    ...Object.fromEntries(Object.entries(d.balances).map(([id, val]) => [id, val])),
    label: formatPeriodLabel(d.period, groupBy || periodInfo.groupBy),
  }));

  const memberIds = memberComparison.map((m) => m.member_id);
  const balanceSeriesKeys = memberIds.filter((id) => balanceSeries.some((d) => d[id] !== undefined));

  const topExpensesData = topExpenses.map((e) => ({
    title: e.title,
    amount: e.amount,
    category: e.category,
    date: e.date,
    payer: e.payer_name,
  }));

  return (
    <div className="page-stack">
      {error && <div className="offline-banner" role="status">Could not sync the latest updates: {error}</div>}
      <Link to="/groups" className="back-link"><ArrowLeft size={16} /> All groups</Link>

      <header className="page-header">
        <div>
          <h1>Analytics</h1>
          <p>Spending insights for your group</p>
        </div>
        <div className="header-actions">
          <button className="button button--ghost" onClick={load} disabled={loading}><RefreshCw size={16} /> Refresh</button>
        </div>
      </header>

      {/* Controls */}
      <section className="card analytics-controls">
        <div className="controls-row">
          <div className="control-group">
            <label>Period</label>
            <select value={period} onChange={(e) => { setPeriod(e.target.value); setStartDate(''); setEndDate(''); }}>
              {PERIODS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </div>
          <div className="control-group">
            <label>Group by</label>
            <select value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
              <option value="">Auto</option>
              {GROUP_BY.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
            </select>
          </div>
          {period === 'all' && (
            <>
              <div className="control-group">
                <label>From</label>
                <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} max={endDate || new Date().toISOString().slice(0, 10)} />
              </div>
              <div className="control-group">
                <label>To</label>
                <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} min={startDate} max={new Date().toISOString().slice(0, 10)} />
              </div>
            </>
          )}
        </div>
      </section>

      {/* Summary Cards */}
      <section className="summary-grid">
        <SummaryCard icon={<DollarSign />} title="Total Spent" value={money(summary.total_expenses, { currency })} subtitle={`${summary.expense_count} expenses`} />
        <SummaryCard icon={<TrendingUp />} title="Avg. Expense" value={money(summary.avg_expense, { currency })} subtitle="Per transaction" />
        <SummaryCard icon={<Users />} title="Members" value={summary.member_count} subtitle="In this group" />
        <SummaryCard icon={<PieChart />} title="Settled in Period" value={money(summary.total_settlements, { currency })} subtitle={`${summary.settlement_count} payments`} />
        <SummaryCard icon={<TrendingUp />} title="Your Balance" value={money(summary.net_balance, { currency })} subtitle={summary.net_balance >= 0 ? 'Currently owed to you' : 'You currently owe'} variant={summary.net_balance >= 0 ? 'positive' : 'negative'} />
      </section>

      {/* Charts */}
      <div className="chart-grid">
        {/* Spending over time */}
        <section className="card chart-card">
          <div className="card__head">
            <div><h3>Spending Over Time</h3><p>Daily/weekly/monthly totals</p></div>
          </div>
          {timeSeriesData.length > 0 ? (
            <LineChartWidget
              data={timeSeriesData}
              xKey="period"
              yKeys={['amount']}
              labels={(p) => timeSeriesData.find((d) => d.period === p)?.label || p}
              formatY={(v) => money(v, { currency, compact: true })}
              legendLabels={['Spent']}
              height={280}
              showArea
              showPoints
            />
          ) : (
            <div className="empty-state empty-state--small"><BarChart2 size={22} /><p>No expense data for this period</p></div>
          )}
        </section>

        {/* Expense count over time */}
        <section className="card chart-card">
          <div className="card__head">
            <div><h3>Expense Frequency</h3><p>Number of expenses per period</p></div>
          </div>
          {timeSeriesData.length > 0 ? (
            <BarChartWidget
              data={timeSeriesData}
              xKey="period"
              yKeys={['count']}
              labels={(p) => timeSeriesData.find((d) => d.period === p)?.label || p}
              formatY={(v) => v.toLocaleString()}
              legendLabels={['Expenses']}
              height={280}
            />
          ) : (
            <div className="empty-state empty-state--small"><BarChart2 size={22} /><p>No data</p></div>
          )}
        </section>

        {/* Category breakdown */}
        <section className="card chart-card wide">
          <div className="card__head">
            <div><h3>By Category</h3><p>Where the money goes</p></div>
          </div>
          {categoryData.length > 0 ? (
            <DonutChartWidget
              data={categoryData}
              labelKey="category"
              valueKey="amount"
              colors={categoryData.map((d) => d.color)}
              formatValue={(v) => money(v, { currency })}
              height={320}
              centerContent={money(summary.total_expenses, { currency, compact: true })}
            />
          ) : (
            <div className="empty-state empty-state--small"><PieChart size={22} /><p>No category data</p></div>
          )}
        </section>

        {/* Member contribution */}
        <section className="card chart-card wide">
          <div className="card__head">
            <div><h3>Member Contributions</h3><p>Who paid what</p></div>
          </div>
          {memberData.length > 0 ? (
            <BarChartWidget
              data={memberData}
              xKey="name"
              yKeys={['paid']}
              formatY={(v) => money(v, { currency })}
              legendLabels={['Amount paid']}
              height={320}
              grouped={false}
            />
          ) : (
            <div className="empty-state empty-state--small"><Users size={22} /><p>No member data</p></div>
          )}
        </section>

        {/* Balance trends */}
        <section className="card chart-card wide">
          <div className="card__head">
            <div><h3>Balance Trends</h3><p>How balances evolved over time</p></div>
          </div>
          {balanceSeries.length > 0 && balanceSeriesKeys.length > 0 ? (
            <StackedBarChartWidget
              data={balanceSeries}
              xKey="period"
              series={balanceSeriesKeys.map((id) => {
                const member = memberComparison.find((m) => m.member_id === id);
                return { key: id, label: member?.name || id, color: getMemberColor(id) };
              })}
              labels={(p) => balanceSeries.find((d) => d.period === p)?.label || p}
              formatY={(v) => money(v, { currency })}
              height={320}
            />
          ) : (
            <div className="empty-state empty-state--small"><TrendingUp size={22} /><p>No balance history</p></div>
          )}
        </section>

        {/* Top expenses */}
        <section className="card chart-card wide">
          <div className="card__head">
            <div><h3>Top Expenses</h3><p>Largest transactions</p></div>
          </div>
          {topExpensesData.length > 0 ? (
            <div className="top-expenses-list">
              {topExpensesData.map((expense, idx) => (
                <div key={expense.title + idx} className="top-expense-row">
                  <div className="top-expense-info">
                    <strong>{expense.title}</strong>
                    <span className="top-expense-meta">{expense.payer} • {dateLabel(expense.date)} • {expense.category}</span>
                  </div>
                  <span className="top-expense-amount">{money(expense.amount, { currency })}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-state empty-state--small"><DollarSign size={22} /><p>No expenses yet</p></div>
          )}
        </section>

        {/* Member comparison table */}
        <section className="card chart-card wide">
          <div className="card__head">
            <div><h3>Member Breakdown</h3><p>Paid vs Owed vs Received</p></div>
          </div>
          <div className="member-breakdown-table">
            <table>
              <thead>
                <tr>
                  <th>Member</th>
                  <th className="numeric">Paid</th>
                  <th className="numeric">Owed</th>
                  <th className="numeric">Received</th>
                  <th className="numeric">Net Flow</th>
                  <th className="numeric">Balance</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {memberComparison.map((m) => (
                  <tr key={m.member_id}>
                    <td><strong>{m.name}</strong> {m.member_id === myComparison?.member_id && <span className="you-tag">you</span>}</td>
                    <td className="numeric">{money(m.paid, { currency })}</td>
                    <td className="numeric">{money(m.owed, { currency })}</td>
                    <td className="numeric">{money(m.received, { currency })}</td>
                    <td className="numeric" style={{ color: m.net_flow >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                      {m.net_flow >= 0 ? '+' : ''}{money(m.net_flow, { currency })}
                    </td>
                    <td className="numeric" style={{ color: m.balance > 0 ? 'var(--success)' : m.balance < 0 ? 'var(--danger)' : 'var(--muted)' }}>
                      {m.balance > 0 ? '+' : ''}{money(m.balance, { currency })}
                    </td>
                    <td>
                      <span className={`status-badge ${m.is_settled ? 'status-badge--success' : 'status-badge--warning'}`}>
                        {m.is_settled ? 'Settled' : 'Pending'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

function SummaryCard({ icon, title, value, subtitle, variant = 'default' }) {
  const colors = {
    positive: 'var(--success)',
    negative: 'var(--danger)',
    default: 'var(--text)',
  };
  return (
    <div className={`summary-card summary-card--${variant}`}>
      <div className="summary-card__icon">{icon}</div>
      <div>
        <div className="summary-card__title">{title}</div>
        <div className="summary-card__value" style={{ color: colors[variant] }}>{value}</div>
        <div className="summary-card__subtitle">{subtitle}</div>
      </div>
    </div>
  );
}

function formatPeriodLabel(period, groupBy) {
  if (groupBy === 'week') {
    const start = new Date(`${period}T00:00:00.000Z`);
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 6);
    return `${dateLabel(period)} – ${dateLabel(end.toISOString().slice(0, 10))}`;
  }
  if (groupBy === 'day') {
    return dateLabel(period);
  }
  return monthLabel(period);
}

function getCategoryColor(category) {
  const colors = {
    food: '#f59e0b',
    travel: '#38bdf8',
    stay: '#8b5cf6',
    shopping: '#ec4899',
    bills: '#14b8a6',
    entertainment: '#f97316',
    health: '#22c55e',
    other: '#94a3b8',
  };
  return colors[category] || colors.other;
}

function getMemberColor(memberId) {
  const colors = ['#0f9d78', '#2563eb', '#d97706', '#9333ea', '#db2777', '#0891b2', '#65a30d', '#ea580c'];
  let hash = 0;
  for (let i = 0; i < String(memberId).length; i++) {
    hash = String(memberId).charCodeAt(i) + ((hash << 5) - hash);
  }
  return colors[Math.abs(hash) % colors.length];
}