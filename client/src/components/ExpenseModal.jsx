import { useState } from 'react';
import { Plus, ReceiptText, Trash2 } from 'lucide-react';
import Modal from './Modal.jsx';
import Avatar from './Avatar.jsx';
import { api } from '../lib/api.js';
import { CATEGORIES, minorUnitsText, money, toMinorUnits, today } from '../lib/format.js';
import { calculateItemizedSplits } from '../../../shared/itemizedSplits.js';
import { currencyFractionDigits } from '../../../shared/currencies.js';
import { useToast } from '../context/ToastContext.jsx';

const MODES = [
  { id: 'equal', label: 'Equally' },
  { id: 'amounts', label: 'Exact amounts' },
  { id: 'percent', label: 'Percentages' },
  { id: 'items', label: 'By items' },
];

const MAX_EXPENSE_MINOR = 100_000_000_000;

function createItem(members) {
  return {
    key: crypto.randomUUID(),
    description: '',
    amount: '',
    member_ids: members.map((member) => member.id),
  };
}

export default function ExpenseModal({ group, expense, duplicate = false, onClose, onCreated }) {
  const toast = useToast();
  const editing = Boolean(expense) && !duplicate;
  const currency = group.currency || 'INR';
  const initialSplitMode = expense && expense.splits?.length
    ? (expense.splits.every((split) => split.amount === expense.splits[0]?.amount) ? 'equal' : 'amounts')
    : 'equal';
  const [title, setTitle] = useState(expense?.title || '');
  const [amount, setAmount] = useState(expense && !expense.items?.length ? minorUnitsText(expense.amount, currency) : '');
  const [category, setCategory] = useState(expense?.category || 'food');
  const [expenseDate, setExpenseDate] = useState(duplicate ? today() : expense?.expense_date || today());
  const [payerId, setPayerId] = useState(expense?.payer_id || group.my_member_id || group.members[0]?.id);
  const [note, setNote] = useState(expense?.note || '');
  const [mode, setMode] = useState(expense?.items?.length ? 'items' : initialSplitMode);
  const [selected, setSelected] = useState(() => new Set(expense?.splits?.map((split) => split.member_id) || group.members.map((member) => member.id)));
  const [values, setValues] = useState(() => Object.fromEntries(
    (expense?.splits || []).map((split) => [split.member_id, minorUnitsText(split.amount, currency)]),
  ));
  const [items, setItems] = useState(() => expense?.items?.length
    ? expense.items.map((item) => ({
      key: crypto.randomUUID(),
      description: item.description,
      amount: minorUnitsText(item.amount, currency),
      member_ids: item.shares.map((share) => share.member_id),
    }))
    : [createItem(group.members)]);
  const [tax, setTax] = useState(expense?.tax_amount ? minorUnitsText(expense.tax_amount, currency) : '');
  const [tip, setTip] = useState(expense?.tip_amount ? minorUnitsText(expense.tip_amount, currency) : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const itemAmounts = items.map((item) => toMinorUnits(item.amount, currency));
  const itemSubtotal = itemAmounts.reduce((sum, itemAmount) => sum + itemAmount, 0);
  const taxMinor = toMinorUnits(tax, currency);
  const tipMinor = toMinorUnits(tip, currency);
  const itemizedAmount = itemSubtotal + taxMinor + tipMinor;
  const totalMinorUnits = mode === 'items' ? itemizedAmount : toMinorUnits(amount, currency);
  const chosenMembers = group.members.filter((member) => selected.has(member.id));
  const allocated = chosenMembers.reduce((sum, member) => sum + (mode === 'amounts' ? toMinorUnits(values[member.id], currency) : 0), 0);
  const percentTotal = chosenMembers.reduce((sum, member) => sum + (Number(values[member.id]) || 0), 0);
  const perPerson = chosenMembers.length ? Math.floor(totalMinorUnits / chosenMembers.length) : 0;
  const itemizedReady = items.length > 0
    && items.every((item, index) => (
      item.description.trim()
      && Number.isSafeInteger(itemAmounts[index])
      && itemAmounts[index] > 0
      && itemAmounts[index] <= MAX_EXPENSE_MINOR
      && item.member_ids.length > 0
      && new Set(item.member_ids).size === item.member_ids.length
    ))
    && Number.isSafeInteger(taxMinor)
    && taxMinor >= 0
    && Number.isSafeInteger(tipMinor)
    && tipMinor >= 0
    && itemizedAmount <= MAX_EXPENSE_MINOR;
  const itemizedPreview = mode === 'items' && itemizedReady
    ? calculateItemizedSplits(
      items.map((item, index) => ({
        description: item.description.trim(),
        amount: itemAmounts[index],
        member_ids: item.member_ids,
      })),
      taxMinor,
      tipMinor,
    )
    : null;

  function changeMode(nextMode) {
    setMode(nextMode);
    setError('');
    if (nextMode === 'equal' || nextMode === 'items') return;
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

  function updateItem(itemKey, field, value) {
    setItems((current) => current.map((item) => (item.key === itemKey ? { ...item, [field]: value } : item)));
  }

  function toggleItemMember(itemKey, memberId) {
    setItems((current) => current.map((item) => {
      if (item.key !== itemKey) return item;
      const memberIds = item.member_ids.includes(memberId)
        ? item.member_ids.filter((id) => id !== memberId)
        : [...item.member_ids, memberId];
      return { ...item, member_ids: memberIds };
    }));
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (!title.trim()) return setError('Give this expense a short title.');
    if (totalMinorUnits <= 0) return setError('Enter an amount greater than zero.');
    if (mode !== 'items' && !chosenMembers.length) return setError('Choose at least one person to split with.');
    if (mode === 'amounts' && allocated !== totalMinorUnits) {
      return setError(`Allocated ${money(allocated, { currency })} of ${money(totalMinorUnits, { currency })}. Adjust the amounts to match.`);
    }
    if (mode === 'percent' && Math.abs(percentTotal - 100) > 0.01) {
      return setError(`Percentages currently add up to ${percentTotal}% — they must total 100%.`);
    }

    let itemizedItems;
    let splits;
    if (mode === 'items') {
      if (!itemizedReady) return setError('Enter each item, its amount, and at least one person sharing it.');
      itemizedItems = items.map((item, index) => ({
        description: item.description.trim(),
        amount: itemAmounts[index],
        member_ids: item.member_ids,
      }));
    } else {
      splits = chosenMembers.map((member) => {
        if (mode === 'equal') return { member_id: member.id };
        return {
          member_id: member.id,
          value: mode === 'amounts' ? toMinorUnits(values[member.id], currency) : Number(values[member.id]) || 0,
        };
      });
    }

    setBusy(true);
    try {
      const payload = {
        title: title.trim(),
        amount: totalMinorUnits,
        category,
        expense_date: expenseDate,
        note: note.trim(),
        payer_id: Number(payerId),
        split_mode: mode,
        ...(mode === 'items'
          ? { items: itemizedItems, tax_amount: taxMinor, tip_amount: tipMinor }
          : { splits }),
      };
      const result = await api(editing ? `/expenses/${expense.id}` : `/groups/${group.id}/expenses`, {
        method: editing ? 'PATCH' : 'POST',
        idempotencyKey: editing ? undefined : crypto.randomUUID(),
        body: payload,
      });
      toast(result.queued
        ? 'Expense saved offline and will sync when you reconnect'
        : editing ? 'Expense updated' : 'Expense added');
      onCreated();
      onClose();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={duplicate ? 'Duplicate expense' : editing ? 'Edit expense' : 'Add an expense'}
      subtitle={duplicate ? 'Review the copied details, make any changes, then add it as a new expense.' : 'Who paid, and how should it be split?'}
      onClose={onClose}
      width={620}
    >
      <form onSubmit={submit} className="form">
        <div className="form-grid form-grid--2">
          <label className="field field--wide">
            <span>What was it for?</span>
            <input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Dinner at the beach" maxLength={120} />
          </label>
          {mode === 'items' ? (
            <label className="field">
              <span>Calculated total ({currency})</span>
              <strong className="field-output">{money(totalMinorUnits, { currency })}</strong>
            </label>
          ) : (
            <label className="field">
              <span>Amount ({currency})</span>
              <input type="number" min={10 ** -currencyFractionDigits(currency)} step={10 ** -currencyFractionDigits(currency)} value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0" />
            </label>
          )}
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
            <strong>{mode === 'items' ? 'Itemized split' : 'Split between'}</strong>
            <span>{mode === 'items' ? 'Choose who shared each item; tax and tip are split proportionally.' : 'Tap a name to include or exclude them'}</span>
            </div>
            <div className="segmented">
              {MODES.map((item) => (
                <button key={item.id} type="button" className={mode === item.id ? 'is-active' : ''} onClick={() => changeMode(item.id)}>
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {mode === 'items' ? (
            <div className="itemized-editor">
              {items.map((item, index) => (
                <div className="itemized-entry" key={item.key}>
                  <div className="itemized-entry__fields">
                    <label className="field">
                      <span>Item {index + 1}</span>
                      <input value={item.description} onChange={(event) => updateItem(item.key, 'description', event.target.value)} placeholder="e.g. Shared pizza" maxLength={120} />
                    </label>
                    <label className="field">
                      <span>Amount ({currency})</span>
                      <input type="number" min={10 ** -currencyFractionDigits(currency)} step={10 ** -currencyFractionDigits(currency)} value={item.amount} onChange={(event) => updateItem(item.key, 'amount', event.target.value)} placeholder="0" />
                    </label>
                    <button type="button" className="icon-button icon-button--danger" onClick={() => setItems((current) => current.filter((entry) => entry.key !== item.key))} title={`Remove item ${index + 1}`} aria-label={`Remove item ${index + 1}`}>
                      <Trash2 size={16} />
                    </button>
                  </div>
                  <span className="itemized-entry__label">Shared by</span>
                  <div className="itemized-entry__members">
                    {group.members.map((member) => {
                      const active = item.member_ids.includes(member.id);
                      return (
                        <button
                          key={member.id}
                          type="button"
                          className={`itemized-member${active ? ' itemized-member--active' : ''}`}
                          aria-pressed={active}
                          onClick={() => toggleItemMember(item.key, member.id)}
                        >
                          <Avatar name={member.name} size="sm" />
                          {member.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}

              <button type="button" className="button button--ghost button--tiny itemized-add" onClick={() => setItems((current) => [...current, createItem(group.members)])} disabled={items.length >= 50}>
                <Plus size={15} /> Add item
              </button>

              <div className="form-grid form-grid--2 itemized-extras">
                <label className="field">
                  <span>Tax ({currency}) <em>(optional)</em></span>
                  <input type="number" min="0" step={10 ** -currencyFractionDigits(currency)} value={tax} onChange={(event) => setTax(event.target.value)} placeholder="0" />
                </label>
                <label className="field">
                  <span>Tip ({currency}) <em>(optional)</em></span>
                  <input type="number" min="0" step={10 ** -currencyFractionDigits(currency)} value={tip} onChange={(event) => setTip(event.target.value)} placeholder="0" />
                </label>
              </div>

              {itemizedPreview && (
                <div className="itemized-summary">
                  <div><span>Items subtotal</span><strong>{money(itemizedPreview.subtotal, { currency })}</strong></div>
                  <div><span>Tax · split by item subtotal</span><strong>{money(taxMinor, { currency })}</strong></div>
                  <div><span>Tip · split by item subtotal</span><strong>{money(tipMinor, { currency })}</strong></div>
                  <div className="itemized-summary__total"><span>Total</span><strong>{money(itemizedPreview.amount, { currency })}</strong></div>
                  <div className="itemized-summary__shares">
                    <span>Each person's share</span>
                    {itemizedPreview.splits.map((split) => (
                      <strong key={split.member_id}>
                        {group.members.find((member) => member.id === split.member_id)?.name}: {money(split.amount, { currency })}
                      </strong>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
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
            </>
          )}
        </div>

        {error && <div className="form-error"><ReceiptText size={16} /> {error}</div>}
        <div className="form-actions">
          <button type="button" className="button button--ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button--primary" disabled={busy}>
            <Plus size={17} /> {busy ? (editing ? 'Saving…' : 'Adding…') : (editing ? 'Save changes' : 'Add expense')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
