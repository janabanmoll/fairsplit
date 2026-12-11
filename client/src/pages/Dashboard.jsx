import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CircleDollarSign, Receipt, UsersRound, Wallet } from 'lucide-react';
import { api } from '../lib/api.js';
import { money } from '../lib/format.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useWorkspace } from '../context/WorkspaceContext.jsx';
import StatCard from '../components/StatCard.jsx';
import CategoryBars from '../components/CategoryBars.jsx';
import ExpenseRow from '../components/ExpenseRow.jsx';
import useAutoRefresh from '../hooks/useAutoRefresh.js';

function CurrencyValues({ values, field }) {
  if (!values.length) return <span>{money(0, { currency: 'INR' })}</span>;
  return (
    <span className="currency-values">
      {values.map((item) => (
        <span key={item.currency}>
          <small>{item.currency}</small>
          {money(item[field], { currency: item.currency })}
        </span>
      ))}
    </span>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const { workspace } = useWorkspace();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const hasLoadedRef = useRef(false);

  const load = useCallback(async () => {
    if (!hasLoadedRef.current) setLoading(true);
    try {
      const result = await api('/dashboard');
      hasLoadedRef.current = true;
      setData(result);
      setError('');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [workspace?.id]);

  useEffect(() => {
    hasLoadedRef.current = false;
    setData(null);
    load();
  }, [load]);
  useAutoRefresh(load);

  if (loading) return <div className="loading-grid"><div className="skeleton skeleton--hero" /><div className="skeleton skeleton--stat" /><div className="skeleton skeleton--stat" /><div className="skeleton skeleton--stat" /><div className="skeleton skeleton--stat" /></div>;
  if (!data) return <div className="empty-state"><h3>Couldn't load your overview</h3><p>{error}</p><button className="button button--primary" onClick={load}>Try again</button></div>;

  const { summary, categories_by_currency, recent_expenses, balances } = data;
  const currencyTotals = summary.by_currency || [];
  const firstName = user?.name?.split(' ')[0] || 'there';

  return (
    <div className="page-stack">
      {error && <div className="offline-banner" role="status">Could not sync the latest updates: {error}</div>}
      <section className="hero">
        <div className="hero__copy">
          <span className="eyebrow">Your money, in focus</span>
          <h2>Hi {firstName}, everything shared is finally clear.</h2>
          <p>One place for every group expense — and a smarter way to settle up.</p>
          <Link className="button button--primary" to="/groups?new=1">Create a group <ArrowRight size={17} /></Link>
        </div>
        <div className="hero__card">
          <span>Your net balance</span>
          <div className="dashboard-currency-values">
            {currencyTotals.length ? currencyTotals.map((item) => (
              <div key={item.currency}>
                <small>{item.currency}</small>
                <strong className={item.net_balance >= 0 ? 'positive' : 'negative'}>{item.net_balance >= 0 ? '+' : '−'}{money(Math.abs(item.net_balance), { currency: item.currency })}</strong>
                <small>{item.net_balance >= 0 ? 'coming back to you' : 'left to pay'}</small>
              </div>
            )) : <strong>{money(0, { currency: 'INR' })}</strong>}
          </div>
        </div>
      </section>

      <div className="stat-grid">
        <StatCard label="Total tracked" value={<CurrencyValues values={currencyTotals} field="total_spent" />} hint={`across ${summary.group_count} group${summary.group_count === 1 ? '' : 's'}`} icon={CircleDollarSign} tone="brand" />
        <StatCard label="Coming to you" value={<CurrencyValues values={currencyTotals} field="owed_to_you" />} hint="from other members" icon={Wallet} tone="green" />
        <StatCard label="You owe" value={<CurrencyValues values={currencyTotals} field="you_owe" />} hint="to other members" icon={Receipt} tone="orange" />
        <StatCard label="Expenses" value={summary.expense_count} hint={`${summary.member_count} group memberships`} icon={UsersRound} tone="purple" />
      </div>

      <div className="content-grid">
        <section className="card">
          <div className="card__head">
            <div><h3>Where you stand</h3><p>Your balance in each group</p></div>
            <Link to="/groups" className="text-link">All groups <ArrowRight size={15} /></Link>
          </div>
          {balances.length ? (
            <div className="balance-list">
              {balances.map((item) => (
                <Link to={`/groups/${item.group_id}`} className="balance-row" key={item.group_id}>
                  <span className="balance-row__dot" />
                  <strong>{item.group_name}</strong>
                  <span className={item.balance >= 0 ? 'positive' : 'negative'}>{item.balance >= 0 ? '+' : '−'}{money(Math.abs(item.balance), { currency: item.currency })}</span>
                  <ArrowRight size={16} />
                </Link>
              ))}
            </div>
          ) : (
            <div className="empty-state empty-state--small">Nothing pending — you're all settled up. 🎉</div>
          )}
        </section>

        <section className="card">
          <div className="card__head"><div><h3>Spending by category</h3><p>Where the money went</p></div></div>
          <div className="currency-category-list">
            {categories_by_currency.map((item) => (
              <div className="currency-category" key={item.currency}>
                <h4>{item.currency} spending</h4>
                <CategoryBars items={item.items} total={item.total_spent} currency={item.currency} />
              </div>
            ))}
            {!categories_by_currency.length && <div className="empty-state empty-state--small">Add an expense to see your spending breakdown.</div>}
          </div>
        </section>
      </div>

      <section className="card">
        <div className="card__head">
          <div><h3>Recent activity</h3><p>The latest shared expenses</p></div>
          <Link to="/groups" className="text-link">View groups <ArrowRight size={15} /></Link>
        </div>
        {recent_expenses.length ? (
          <div className="expense-list">
            {recent_expenses.map((expense) => <ExpenseRow key={expense.id} expense={expense} showGroup />)}
          </div>
        ) : (
          <div className="empty-state empty-state--small">No expenses yet. Create a group and add your first one.</div>
        )}
      </section>
    </div>
  );
}
