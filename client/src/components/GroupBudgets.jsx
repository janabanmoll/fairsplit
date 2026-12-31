import { useState } from 'react';
import { Gauge, Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { CATEGORIES, money, toMinorUnits } from '../lib/format.js';
import { currencyFractionDigits } from '../../../shared/currencies.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useWorkspace } from '../context/WorkspaceContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

function categoryName(category) {
  if (category === 'all') return 'Total group spending';
  return CATEGORIES.find((item) => item.id === category)?.label || category;
}

export default function GroupBudgets({ group, budgets, month, onUpdated }) {
  const { user } = useAuth();
  const { can } = useWorkspace();
  const toast = useToast();
  const [formOpen, setFormOpen] = useState(false);
  const [category, setCategory] = useState('all');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const canManage = !group.archived_at && !can('viewer') && (group.owner_id === user?.id || can('owner', 'admin'));
  const currency = group.currency || 'INR';

  async function saveBudget(event) {
    event.preventDefault();
    const minorAmount = toMinorUnits(amount, currency);
    if (minorAmount <= 0) {
      toast('Enter a monthly budget greater than zero', 'error');
      return;
    }

    setBusy(true);
    try {
      await api(`/groups/${group.id}/budgets`, {
        method: 'PUT',
        body: { category, amount: minorAmount },
      });
      setAmount('');
      setFormOpen(false);
      toast('Monthly budget saved');
      onUpdated();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function deleteBudget(budget) {
    if (!window.confirm(`Remove the ${categoryName(budget.category).toLowerCase()} budget?`)) return;
    try {
      await api(`/groups/${group.id}/budgets/${encodeURIComponent(budget.category)}`, { method: 'DELETE' });
      toast('Budget removed');
      onUpdated();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  return (
    <section className="card">
      <div className="card__head">
        <div><h3>Monthly budgets</h3><p>Spending progress for {month}</p></div>
        {canManage && (
          <button type="button" className="icon-button" onClick={() => setFormOpen((open) => !open)} title="Set a budget" aria-label="Set a budget">
            <Plus size={17} />
          </button>
        )}
      </div>

      {formOpen && canManage && (
        <form className="budget-form" onSubmit={saveBudget}>
          <label className="field">
            <span>Budget for</span>
            <select value={category} onChange={(event) => setCategory(event.target.value)}>
              <option value="all">Total group spending</option>
              {CATEGORIES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Monthly limit ({currency})</span>
            <input
              type="number"
              min={10 ** -currencyFractionDigits(currency)}
              step={10 ** -currencyFractionDigits(currency)}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              required
            />
          </label>
          <div className="form-actions">
            <button type="button" className="button button--ghost button--tiny" onClick={() => setFormOpen(false)}>Cancel</button>
            <button type="submit" className="button button--primary button--tiny" disabled={busy}>{busy ? 'Saving…' : 'Save budget'}</button>
          </div>
        </form>
      )}

      {budgets.length ? (
        <div className="budget-list">
          {budgets.map((budget) => {
            const percent = Math.max(0, budget.percent);
            const over = budget.spent >= budget.amount;
            return (
              <div className="budget-item" key={budget.id}>
                <div className="budget-item__head">
                  <span><Gauge size={15} /> {categoryName(budget.category)}</span>
                  <strong className={over ? 'negative' : percent >= 80 ? 'budget-warning' : ''}>
                    {money(budget.spent, { currency })} / {money(budget.amount, { currency })}
                  </strong>
                </div>
                <div className="budget-progress" role="progressbar" aria-label={`${categoryName(budget.category)} budget`} aria-valuenow={percent} aria-valuemin="0" aria-valuemax="100">
                  <span className={over ? 'budget-progress__fill budget-progress__fill--over' : percent >= 80 ? 'budget-progress__fill budget-progress__fill--warning' : 'budget-progress__fill'} style={{ width: `${Math.min(percent, 100)}%` }} />
                </div>
                <div className="budget-item__foot">
                  <span>{over ? `${percent}% used · over budget` : `${percent}% used · ${money(budget.remaining, { currency })} left`}</span>
                  {canManage && (
                    <button type="button" className="icon-button icon-button--danger" onClick={() => deleteBudget(budget)} title={`Remove ${categoryName(budget.category)} budget`} aria-label={`Remove ${categoryName(budget.category)} budget`}>
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="empty-state empty-state--small">
          <Gauge size={22} />
          <p>No monthly budgets set for this group.</p>
        </div>
      )}
    </section>
  );
}
