import { useCallback, useEffect, useState } from 'react';
import Modal from './Modal.jsx';
import { api } from '../lib/api.js';
import { money } from '../lib/format.js';
import useAutoRefresh from '../hooks/useAutoRefresh.js';

const HISTORY_FIELDS = [
  ['title', 'Title'],
  ['amount', 'Amount'],
  ['category', 'Category'],
  ['expense_date', 'Date'],
  ['note', 'Note'],
  ['payer', 'Paid by'],
  ['splits', 'Split'],
  ['tax_amount', 'Tax'],
  ['tip_amount', 'Tip'],
  ['items', 'Items'],
];

function formatValue(field, value, currency) {
  if (value === null || value === undefined || value === '') return '—';
  if (['amount', 'tax_amount', 'tip_amount'].includes(field)) return money(value, { currency });
  if (field === 'payer') return value.name;
  if (field === 'splits') {
    return value.map((split) => `${split.member_name}: ${money(split.amount, { currency })}`).join('\n') || 'No split';
  }
  if (field === 'items') {
    return value.map((item) => {
      const shares = item.shares.map((share) => `${share.member_name} ${money(share.amount, { currency })}`).join(', ');
      return `${item.description} · ${money(item.amount, { currency })}${shares ? ` (${shares})` : ''}`;
    }).join('\n') || 'No itemized items';
  }
  return String(value);
}

function changedFields(entry) {
  return HISTORY_FIELDS.filter(([field]) => (
    JSON.stringify(entry.before[field]) !== JSON.stringify(entry.after[field])
  ));
}

function formatDate(value) {
  return new Date(`${value.replace(' ', 'T')}Z`).toLocaleString();
}

export default function ExpenseHistoryModal({ expense, onClose }) {
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const result = await api(`/expenses/${expense.id}/history`);
      setHistory(result.history);
      setError('');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [expense.id]);

  useEffect(() => {
    load();
  }, [load]);
  useAutoRefresh(load);

  return (
    <Modal
      title={`Edit history · ${expense.title}`}
      subtitle="Changes to this expense are recorded with who made them."
      onClose={onClose}
      width={680}
    >
      <div className="expense-history">
        {loading && history.length === 0 ? <p className="muted">Loading history…</p> : history.length ? (
          history.map((entry) => (
            <article className="expense-history__entry" key={entry.id}>
              <header>
                <strong>{entry.editor_name}</strong>
                <time dateTime={`${entry.created_at.replace(' ', 'T')}Z`}>{formatDate(entry.created_at)}</time>
              </header>
              <div className="expense-history__changes">
                {changedFields(entry).map(([field, label]) => (
                  <div className="expense-history__change" key={field}>
                    <strong>{label}</strong>
                    <div>
                      <del>{formatValue(field, entry.before[field], expense.currency)}</del>
                      <span aria-hidden="true">→</span>
                      <span>{formatValue(field, entry.after[field], expense.currency)}</span>
                    </div>
                  </div>
                ))}
                {changedFields(entry).length === 0 && <p className="muted">No field values changed.</p>}
              </div>
            </article>
          ))
        ) : (
          <div className="empty-state empty-state--small">
            <p>No edit history yet. New edits will appear here; changes made before this feature was added cannot be reconstructed.</p>
          </div>
        )}
        {error && <div className="form-error">{error}</div>}
      </div>
    </Modal>
  );
}
