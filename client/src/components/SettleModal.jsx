import { useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import Modal from './Modal.jsx';
import Avatar from './Avatar.jsx';
import { api } from '../lib/api.js';
import { minorUnitsText, money, toMinorUnits } from '../lib/format.js';
import { currencyFractionDigits } from '../../../shared/currencies.js';
import { useToast } from '../context/ToastContext.jsx';

export default function SettleModal({ group, suggestion, onClose, onCreated }) {
  const toast = useToast();
  const [fromId, setFromId] = useState(suggestion?.from_id || group.members[0]?.id);
  const [toId, setToId] = useState(suggestion?.to_id || group.members[1]?.id);
  const currency = group.currency || 'INR';
  const [amount, setAmount] = useState(suggestion ? minorUnitsText(suggestion.amount, currency) : '');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const suggestedAmount = suggestion?.amount || 0;
  const amountMinorUnits = toMinorUnits(amount, currency);
  const remainingAfterPayment = suggestedAmount > 0
    ? Math.max(0, suggestedAmount - amountMinorUnits)
    : 0;

  function choosePercentage(percent) {
    if (!suggestedAmount) return;
    const selected = percent === 100
      ? suggestedAmount
      : Math.round((suggestedAmount * percent) / 100);
    setAmount(minorUnitsText(selected, currency));
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (Number(fromId) === Number(toId)) return setError('Choose two different members.');
    if (toMinorUnits(amount, currency) <= 0) return setError('Enter an amount greater than zero.');

    setBusy(true);
    try {
      const result = await api(`/groups/${group.id}/settlements`, {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        body: { from_id: Number(fromId), to_id: Number(toId), amount: toMinorUnits(amount, currency), note: note.trim() },
      });
      toast(result.queued ? 'Payment saved offline and will sync when you reconnect' : 'Payment recorded');
      onCreated();
      onClose();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  const memberName = (id) => group.members.find((member) => member.id === Number(id))?.name || '';

  return (
    <Modal title="Record a payment" subtitle="Pay in full or record a partial payment. Balances update instantly." onClose={onClose} width={520}>
      <form onSubmit={submit} className="form">
        <div className="settle-preview">
          <div><Avatar name={memberName(fromId)} /><span>{memberName(fromId)}</span></div>
          <ArrowRight size={20} />
          <div><Avatar name={memberName(toId)} /><span>{memberName(toId)}</span></div>
        </div>
        <div className="form-grid form-grid--2">
          <label className="field">
            <span>Paid by</span>
            <select value={fromId} onChange={(event) => setFromId(Number(event.target.value))}>
              {group.members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Received by</span>
            <select value={toId} onChange={(event) => setToId(Number(event.target.value))}>
              {group.members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Amount ({currency})</span>
            <input
              type="number"
              min={10 ** -currencyFractionDigits(currency)}
              max={suggestedAmount ? minorUnitsText(suggestedAmount, currency) : undefined}
              step={10 ** -currencyFractionDigits(currency)}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="0"
              autoFocus
            />
          </label>
          <label className="field">
            <span>Note <em>(optional)</em></span>
            <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="UPI, cash, bank transfer…" />
          </label>
        </div>
        {suggestion && (
          <div className="partial-payment">
            <div className="partial-payment__summary">
              <div><span>Payment balance</span><strong>{money(suggestion.amount, { currency })}</strong></div>
              <div><span>Remaining after this payment</span><strong>{money(remainingAfterPayment, { currency })}</strong></div>
            </div>
            <div className="partial-payment__progress" aria-label="Payment progress">
              <span
                style={{
                  width: `${suggestedAmount ? Math.min(100, Math.max(0, ((suggestedAmount - remainingAfterPayment) / suggestedAmount) * 100)) : 0}%`,
                }}
              />
            </div>
            <div className="partial-payment__choices" aria-label="Choose payment amount">
              {[25, 50, 75, 100].map((percent) => (
                <button
                  type="button"
                  key={percent}
                  className="button button--tiny button--ghost"
                  onClick={() => choosePercentage(percent)}
                  disabled={busy}
                >
                  {percent === 100 ? 'Full amount' : `${percent}%`}
                </button>
              ))}
            </div>
          </div>
        )}
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="button button--ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button--primary" disabled={busy}><Check size={17} /> {busy ? 'Saving…' : 'Record payment'}</button>
        </div>
      </form>
    </Modal>
  );
}
