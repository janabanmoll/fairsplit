import { useCallback, useEffect, useState } from 'react';
import { Activity, ChevronDown, ChevronUp } from 'lucide-react';
import { api } from '../lib/api.js';
import { money } from '../lib/format.js';
import useAutoRefresh from '../hooks/useAutoRefresh.js';

function activityText(entry) {
  const metadata = entry.metadata;
  switch (entry.action) {
    case 'group.created': return 'created the group';
    case 'group.archived': return 'archived the group';
    case 'group.restored': return 'restored the group';
    case 'group.joined': return 'joined the group';
    case 'group.rejoined': return 'rejoined the group';
    case 'group.member_added': return `added ${metadata.name || 'a member'} to the group`;
    case 'group.member_reactivated': return `added ${metadata.name || 'a member'} back to the group`;
    case 'group.member_removed': return `removed ${metadata.name || 'a member'} from the group`;
    case 'expense.created': return `added expense “${metadata.title || entry.expense_title || 'Untitled'}”`;
    case 'expense.edited': return `edited expense “${metadata.title || entry.expense_title || 'Untitled'}”`;
    case 'expense.reversed': return `reversed expense “${metadata.title || entry.expense_title || 'Untitled'}”`;
    case 'expense.comment_added': return `commented on “${entry.expense_title || 'an expense'}”`;
    case 'expense.receipt_added': return `added a receipt to “${entry.expense_title || 'an expense'}”`;
    case 'expense.receipt_removed': return `removed the receipt from “${entry.expense_title || 'an expense'}”`;
    case 'settlement.created': return 'recorded a payment';
    case 'settlement.reversed': return 'reversed a payment';
    case 'settlement.reminder_sent': return 'sent a settlement reminder';
    case 'group_budget.saved': return `updated the ${metadata.category === 'all' ? 'overall' : metadata.category} budget`;
    case 'group_budget.deleted': return `removed the ${metadata.category === 'all' ? 'overall' : metadata.category} budget`;
    case 'recurring_expense.created': return `scheduled “${metadata.title || 'a recurring expense'}”`;
    case 'recurring_expense.paused': return `paused “${metadata.title || 'a recurring expense'}”`;
    case 'recurring_expense.resumed': return `resumed “${metadata.title || 'a recurring expense'}”`;
    case 'recurring_expense.deleted': return `removed “${metadata.title || 'a recurring expense'}”`;
    default: return entry.action.replaceAll('.', ' ');
  }
}

function activityDetails(entry, currency, members) {
  const { action, metadata } = entry;
  if (action === 'settlement.created' || action === 'settlement.reversed') {
    const from = members.find((member) => member.id === metadata.from_id)?.name;
    const to = members.find((member) => member.id === metadata.to_id)?.name;
    const parties = from && to ? ` · ${from} → ${to}` : '';
    return `${money(metadata.amount, { currency })}${parties}`;
  }
  if (['expense.created', 'expense.edited', 'group_budget.saved', 'recurring_expense.created'].includes(action)) {
    if (metadata.amount !== undefined) return money(metadata.amount, { currency });
  }
  if (action === 'expense.comment_added') return entry.comment_body;
  return '';
}

function formatDate(value) {
  return new Date(`${value.replace(' ', 'T')}Z`).toLocaleString();
}

export default function GroupActivityFeed({ group, members }) {
  const [activity, setActivity] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await api(`/groups/${group.id}/activity?limit=100`);
      setActivity(result.activity);
      setError('');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [group.id]);

  useEffect(() => {
    setActivity([]);
    setLoading(true);
    load();
  }, [load]);
  useAutoRefresh(load, 10000);

  const visibleActivity = expanded ? activity : activity.slice(0, 8);

  return (
    <section className="card">
      <div className="card__head">
        <div><h3>Group activity</h3><p>Recent changes and conversations</p></div>
        <Activity size={18} className="muted" />
      </div>
      {loading && activity.length === 0 ? <p className="muted">Loading activity…</p> : activity.length ? (
        <div className="activity-feed">
          {visibleActivity.map((entry) => {
            const details = activityDetails(entry, group.currency, members);
            return (
              <article className="activity-feed__item" key={entry.id}>
                <span className="activity-feed__icon"><Activity size={14} /></span>
                <div className="activity-feed__content">
                  <p><strong>{entry.actor_name}</strong> {activityText(entry)}</p>
                  {details && <small>{details}</small>}
                  <time dateTime={`${entry.created_at.replace(' ', 'T')}Z`}>{formatDate(entry.created_at)}</time>
                </div>
              </article>
            );
          })}
          {activity.length > 8 && (
            <button type="button" className="button button--tiny button--ghost activity-feed__toggle" onClick={() => setExpanded((value) => !value)}>
              {expanded ? <><ChevronUp size={14} /> Show less</> : <><ChevronDown size={14} /> Show all {activity.length}</>}
            </button>
          )}
        </div>
      ) : (
        <div className="empty-state empty-state--small">No group activity yet.</div>
      )}
      {error && <div className="form-error">{error}</div>}
    </section>
  );
}
