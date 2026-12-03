import { useState } from 'react';
import { Plus, ReceiptText } from 'lucide-react';
import Modal from './Modal.jsx';
import Avatar from './Avatar.jsx';
import { api } from '../lib/api.js';
import { CATEGORIES, minorUnitsText, money, toMinorUnits, today } from '../lib/format.js';
import { currencyFractionDigits } from '../../../shared/currencies.js';
import { useToast } from '../context/ToastContext.jsx';

const MODES = [
  { id: 'equal', label: 'Equally' },
  { id: 'amounts', label: 'Exact amounts' },
  { id: 'percent', label: 'Percentages' },
];

export default function ExpenseModal({ group, onClose, onCreated }) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('food');
  const [expenseDate, setExpenseDate] = useState(today());
  const [payerId, setPayerId] = useState(group.my_member_id || group.members[0]?.id);
  const [note, setNote] = useState('');
  const [mode, setMode] = useState('equal');
  const [selected, setSelected] = useState(() => new Set(group.members.map((member) => member.id)));
  const [values, setValues] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const currency = group.currency || 'INR';
  const totalMinorUnits = toMinorUnits(amount, currency);
  const chosenMembers = group.members.filter((member) => selected.has(member.id));
  const allocated = chosenMembers.reduce((sum, member) => sum + (mode === 'amounts' ? toMinorUnits(values[member.id], currency) : 0), 0);
  const percentTotal = chosenMembers.reduce((sum, member) => sum + (Number(values[member.id]) || 0), 0);
  const perPerson = chosenMembers.length ? Math.floor(totalMinorUnits / chosenMembers.length) : 0;

  function changeMode(nextMode) {
    setMode(nextMode);
    setError('');
    if (nextMode === 'equal') return;
    setValues((current) => {
      const nextValues = {};
      chosenMembers.forEach((member) => {
        nextValues[member.id] = current[member.id] ?? (nextMode === 'percent'
          ? String(Number((100 / chosenMembers.length).toFixed(2)))
          : minorUnitsText(Math.floor(totalMinorUnits / chosenMembers.length), currency));
      });
      return nextValues;
    });
  }

  function toggleMember(member) {
    const willSelect = !selected.has(member.id);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(member.id)) next.delete(member.id);
      else next.add(member.id);
      return next;
    });
    if (willSelect && mode !== 'equal') {
      const count = selected.size + 1;
      setValues((current) => ({
        ...current,
        [member.id]: mode === 'percent' ? String(Number((100 / count).toFixed(2))) : minorUnitsText(Math.floor(totalMinorUnits / count), currency),
      }));
    }
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (!title.trim()) return setError('Give this expense a short title.');
    if (totalMinorUnits <= 0) return setError('Enter an amount greater than zero.');
    if (!chosenMembers.length) return setError('Choose at least one person to split with.');
    if (mode === 'amounts' && allocated !== totalMinorUnits) {
      return setError(`Allocated ${money(allocated, { currency })} of ${money(totalMinorUnits, { currency })}. Adjust the amounts to match.`);
    }
    if (mode === 'percent' && Math.abs(percentTotal - 100) > 0.01) {
      return setError(`Percentages currently add up to ${percentTotal}% — they must total 100%.`);
    }

    const splits = chosenMembers.map((member) => {
      if (mode === 'equal') return { member_id: member.id };
      return {
        member_id: member.id,
        value: mode === 'amounts' ? toMinorUnits(values[member.id], currency) : Number(values[member.id]) || 0,
      };
    });

    setBusy(true);
    try {
      await api(`/groups/${group.id}/expenses`, {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        body: {
          title: title.trim(),
          amount: totalMinorUnits,
          category,
          expense_date: expenseDate,
          note: note.trim(),
          payer_id: Number(payerId),
          split_mode: mode,
          splits,
        },
      });
      toast('Expense added');
      onCreated();
      onClose();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Add an expense" subtitle="Who paid, and how should it be split?" onClose={onClose} width={620}>
      <form onSubmit={submit} className="form">
        <div className="form-grid form-grid--2">
          <label className="field field--wide">
            <span>What was it for?</span>
            <input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Dinner at the beach" maxLength={120} />
          </label>
          <label className="field">
            <span>Amount ({currency})</span>
            <input type="number" min={10 ** -currencyFractionDigits(currency)} step={10 ** -currencyFractionDigits(currency)} value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0" />
          </label>
          <label className="field">
            <span>Date</span>
            <input type="date" value={expenseDate} onChange={(event) => setExpenseDate(event.target.value)} />
          </label>
          <label className="field">
            <span>Category</span>
            <select value={category} onChange={(event) => setCategory(event.target.value)}>
              {CATEGORIES.map((item) => <option key={item.id} value={item.id}>{item.icon} {item.label}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Paid by</span>
            <select value={payerId} onChange={(event) => setPayerId(Number(event.target.value))}>
              {group.members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
            </select>
          </label>
          <label className="field field--wide">
            <span>Note <em>(optional)</em></span>
            <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Anything worth remembering" maxLength={500} />
          </label>
        </div>

        <div className="split-builder">
          <div className="split-builder__head">
            <div>
              <strong>Split between</strong>
              <span>Tap a name to include or exclude them</span>
            </div>
            <div className="segmented">
              {MODES.map((item) => (
                <button key={item.id} type="button" className={mode === item.id ? 'is-active' : ''} onClick={() => changeMode(item.id)}>
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="split-members">
            {group.members.map((member) => {
              const active = selected.has(member.id);
              return (
                <div className={`split-member${active ? ' split-member--on' : ''}`} key={member.id}>
                  <button type="button" onClick={() => toggleMember(member)} className="split-member__toggle">
                    <span className={`checkbox${active ? ' checkbox--checked' : ''}`}>{active ? '✓' : ''}</span>
                    <Avatar name={member.name} size="sm" />
                    <span>{member.name}</span>
                  </button>
                  {active && mode !== 'equal' && (
                    <div className="split-member__value">
                      <input
                        type="number"
                        min="0"
                        step={mode === 'percent' ? '0.01' : 10 ** -currencyFractionDigits(currency)}
                        value={values[member.id] ?? ''}
                        onChange={(event) => setValues((current) => ({ ...current, [member.id]: event.target.value }))}
                        aria-label={`${member.name} ${mode === 'percent' ? 'percentage' : 'amount'}`}
                      />
                      <span>{mode === 'percent' ? '%' : currency}</span>
                    </div>
                  )}
                  {active && mode === 'equal' && <strong className="split-member__share">{money(perPerson, { currency })}</strong>}
                </div>
              );
            })}
          </div>

          <div className="split-builder__summary">
            {mode === 'equal' && <span>{chosenMembers.length} {chosenMembers.length === 1 ? 'person' : 'people'} · {money(perPerson, { currency })} each</span>}
            {mode === 'amounts' && <span className={allocated === totalMinorUnits ? 'is-good' : 'is-warn'}>{money(allocated, { currency })} of {money(totalMinorUnits, { currency })} allocated</span>}
            {mode === 'percent' && <span className={Math.abs(percentTotal - 100) <= 0.01 ? 'is-good' : 'is-warn'}>{percentTotal}% of 100% allocated</span>}
          </div>
        </div>

        {error && <div className="form-error"><ReceiptText size={16} /> {error}</div>}
        <div className="form-actions">
          <button type="button" className="button button--ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button--primary" disabled={busy}>
            <Plus size={17} /> {busy ? 'Adding…' : 'Add expense'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
