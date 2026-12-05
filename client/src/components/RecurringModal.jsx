import { useState } from 'react';
import { Repeat } from 'lucide-react';
import Modal from './Modal.jsx';
import Avatar from './Avatar.jsx';
import { api } from '../lib/api.js';
import { CATEGORIES, minorUnitsText, money, toMinorUnits, today } from '../lib/format.js';
import { currencyFractionDigits } from '../../../shared/currencies.js';
import { useToast } from '../context/ToastContext.jsx';

const FREQUENCIES = [
  { id: 'weekly', label: 'Every week' },
  { id: 'monthly', label: 'Every month' },
  { id: 'yearly', label: 'Every year' },
];

export default function RecurringModal({ group, onClose, onCreated, initialValues = null }) {
  const toast = useToast();
  const [title, setTitle] = useState(initialValues?.title || '');
  const [amount, setAmount] = useState(initialValues ? minorUnitsText(initialValues.amount, group.currency || 'INR') : '');
  const [category, setCategory] = useState(initialValues?.category || 'bills');
  const [payerId, setPayerId] = useState(initialValues?.payer_id || group.my_member_id || group.members[0]?.id);
  const [frequency, setFrequency] = useState(initialValues?.frequency || 'monthly');
  const [startDate, setStartDate] = useState(initialValues?.start_date || today());
  const [endDate, setEndDate] = useState('');
  const [note, setNote] = useState('');
  const [selected, setSelected] = useState(() => new Set(group.members.map((member) => member.id)));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const currency = group.currency || 'INR';
  const totalMinorUnits = toMinorUnits(amount, currency);
  const chosenMembers = group.members.filter((member) => selected.has(member.id));
  const perPerson = chosenMembers.length ? Math.floor(totalMinorUnits / chosenMembers.length) : 0;

  function toggleMember(memberId) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(memberId)) next.delete(memberId);
      else next.add(memberId);
      return next;
    });
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (!title.trim()) return setError('Give this schedule a short title.');
    if (totalMinorUnits <= 0) return setError('Enter an amount greater than zero.');
    if (!chosenMembers.length) return setError('Choose at least one person to split with.');

    setBusy(true);
    try {
      await api(`/groups/${group.id}/recurring`, {
        method: 'POST',
        body: {
          title: title.trim(),
          amount: totalMinorUnits,
          category,
          payer_id: Number(payerId),
          member_ids: chosenMembers.map((member) => member.id),
          frequency,
          start_date: startDate,
          end_date: endDate || null,
          note: note.trim(),
        },
      });
      toast('Recurring expense scheduled');
      onCreated();
      onClose();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Schedule a recurring expense" subtitle="FairSplit will add this cost automatically on each date." onClose={onClose} width={620}>
      <form className="form" onSubmit={submit}>
        <div className="form-grid form-grid--2">
          <label className="field field--wide">
            <span>What is it for?</span>
            <input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Flat rent" maxLength={120} />
          </label>
          <label className="field">
            <span>Amount ({currency})</span>
            <input type="number" min={10 ** -currencyFractionDigits(currency)} step={10 ** -currencyFractionDigits(currency)} value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0" />
          </label>
          <label className="field">
            <span>Frequency</span>
            <select value={frequency} onChange={(event) => setFrequency(event.target.value)}>
              {FREQUENCIES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <label className="field">
            <span>First run</span>
            <input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} required />
          </label>
          <label className="field">
            <span>End date <em>(optional)</em></span>
            <input type="date" value={endDate} min={startDate} onChange={(event) => setEndDate(event.target.value)} />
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
              <strong>Split equally between</strong>
              <span>Tap a name to include or exclude them</span>
            </div>
            <span className="chip chip--soft">{chosenMembers.length} {chosenMembers.length === 1 ? 'person' : 'people'}</span>
          </div>
          <div className="split-members">
            {group.members.map((member) => {
              const active = selected.has(member.id);
              return (
                <div className={`split-member${active ? ' split-member--on' : ''}`} key={member.id}>
                  <button type="button" onClick={() => toggleMember(member.id)} className="split-member__toggle">
                    <span className={`checkbox${active ? ' checkbox--checked' : ''}`}>{active ? '✓' : ''}</span>
                    <Avatar name={member.name} size="sm" />
                    <span>{member.name}</span>
                  </button>
                  {active && <strong className="split-member__share">{money(perPerson, { currency })}</strong>}
                </div>
              );
            })}
          </div>
        </div>

        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="button button--ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button--primary" disabled={busy}>
            <Repeat size={17} /> {busy ? 'Scheduling…' : 'Schedule expense'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
