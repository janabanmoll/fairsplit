import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Archive, ArrowLeft, ArrowRight, Bell, BarChart2, CalendarClock, Check, Copy, Download, ExternalLink, Pause, Play, Plus, ReceiptText, Repeat, RotateCcw, Ticket, Trash2, Upload, UserMinus, UserPlus, UsersRound } from 'lucide-react';
import { api } from '../lib/api.js';
import { CATEGORIES, dateLabel, money, today } from '../lib/format.js';
import { buildGroupCsv } from '../../../shared/groupCsv.js';
import { findRecurringSuggestions } from '../lib/recurringSuggestions.js';
import { useToast } from '../context/ToastContext.jsx';
import Avatar from '../components/Avatar.jsx';
import ExpenseRow from '../components/ExpenseRow.jsx';
import ExpenseModal from '../components/ExpenseModal.jsx';
import RecurringModal from '../components/RecurringModal.jsx';
import ReceiptModal from '../components/ReceiptModal.jsx';
import ExpenseCommentsModal from '../components/ExpenseCommentsModal.jsx';
import ExpenseHistoryModal from '../components/ExpenseHistoryModal.jsx';
import SettleModal from '../components/SettleModal.jsx';
import GroupBudgets from '../components/GroupBudgets.jsx';
import GroupActivityFeed from '../components/GroupActivityFeed.jsx';
import ExpenseImportModal from '../components/ExpenseImportModal.jsx';
import { useWorkspace } from '../context/WorkspaceContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { createUpiPaymentUri } from '../../../shared/upi.js';
import useAutoRefresh from '../hooks/useAutoRefresh.js';

export default function GroupDetail() {
  const { id } = useParams();
  const toast = useToast();
  const { can } = useWorkspace();
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [ledger, setLedger] = useState([]);
  const [recurring, setRecurring] = useState([]);
  const [budgets, setBudgets] = useState([]);
  const [budgetMonth, setBudgetMonth] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [csvImportOpen, setCsvImportOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  const [duplicatingExpense, setDuplicatingExpense] = useState(null);
  const [recurringOpen, setRecurringOpen] = useState(false);
  const [recurringDraft, setRecurringDraft] = useState(null);
  const [receiptExpense, setReceiptExpense] = useState(null);
  const [commentsExpense, setCommentsExpense] = useState(null);
  const [historyExpense, setHistoryExpense] = useState(null);
  const [settlement, setSettlement] = useState(undefined);
  const [addingMember, setAddingMember] = useState(false);
  const [memberName, setMemberName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [reminderSending, setReminderSending] = useState('');
  const [removingMemberId, setRemovingMemberId] = useState(null);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const hasLoadedRef = useRef(false);

  const load = useCallback(async () => {
    if (!hasLoadedRef.current) setLoading(true);
    try {
      const [groupData, ledgerData, recurringData, budgetData] = await Promise.all([
        api(`/groups/${id}`),
        api(`/groups/${id}/ledger`),
        api(`/groups/${id}/recurring`),
        api(`/groups/${id}/budgets?month=${today().slice(0, 7)}`),
      ]);
      hasLoadedRef.current = true;
      setData(groupData);
      setLedger(ledgerData.ledger);
      setRecurring(recurringData.recurring || []);
      setBudgets(budgetData.budgets || []);
      setBudgetMonth(budgetData.month);
      setError('');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    hasLoadedRef.current = false;
    setData(null);
    load();
  }, [load]);
  useAutoRefresh(load);
  useEffect(() => {
    window.addEventListener('fairsplit:offline-replayed', load);
    return () => window.removeEventListener('fairsplit:offline-replayed', load);
  }, [load]);

  if (loading && !data) return <div className="loading-grid"><div className="skeleton skeleton--hero" /><div className="skeleton skeleton--card" /><div className="skeleton skeleton--card" /></div>;
  if (!data) return <div className="empty-state"><h3>Group unavailable</h3><p>{error || 'This group could not be found.'}</p><Link className="button button--primary" to="/groups">Back to groups</Link></div>;

  const { group, members, expenses, balances_list: balances, suggestions, settlements, stats } = data;
  const isArchived = Boolean(group.archived_at);
  const canArchive = group.owner_id === user?.id || can('owner', 'admin');
  const myBalance = balances.find((member) => member.id === group.my_member_id)?.balance || 0;
  const recurringSuggestions = findRecurringSuggestions(expenses, recurring);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(group.invite_code);
      toast('Invite code copied');
    } catch {
      toast('Select and copy the code manually', 'error');
    }
  }

  async function exportCsv() {
    let csv;
    try {
      csv = buildGroupCsv({ group, members, expenses, settlements });
    } catch (exportError) {
      toast(exportError.message, 'error');
      return;
    }

    const groupSlug = group.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || `group-${group.id}`;
    const filename = `fairsplit-${groupSlug}-${today()}.csv`;
    const file = typeof File === 'undefined' ? null : new File([csv], filename, { type: 'text/csv;charset=utf-8' });
    let sharingBlocked = false;

    if (file && navigator.share) {
      try {
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: `${group.name} expense export`,
          });
          return;
        }
      } catch (exportError) {
        if (exportError.name === 'AbortError') return;
        sharingBlocked = true;
      }
    }

    try {
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(sharingBlocked ? 'File sharing was blocked; CSV downloaded instead' : 'Group CSV downloaded');
    } catch (exportError) {
      toast(exportError.message || 'Could not download the CSV file', 'error');
    }
  }

  async function deleteExpense(expense) {
    if (!window.confirm(`Reverse "${expense.title}"? The original entry stays in the ledger.`)) return;
    try {
      const result = await api(`/expenses/${expense.id}`, { method: 'DELETE' });
      toast(result.queued ? 'Expense reversal queued for sync' : 'Expense reversed — history preserved');
      load();
    } catch (requestError) {
      toast(requestError.message, 'error');
    }
  }

  async function reverseSettlement(settlement) {
    if (!window.confirm(`Reverse the payment of ${money(settlement.amount, { currency: group.currency })}?`)) return;
    try {
      const result = await api(`/settlements/${settlement.id}`, { method: 'DELETE' });
      toast(result.queued ? 'Payment reversal queued for sync' : 'Payment reversed — history preserved');
      load();
    } catch (requestError) {
      toast(requestError.message, 'error');
    }
  }

  async function toggleSchedule(schedule) {
    try {
      await api(`/recurring/${schedule.id}`, { method: 'PATCH', body: { active: !schedule.active } });
      toast(schedule.active ? 'Recurring schedule paused' : 'Recurring schedule resumed');
      load();
    } catch (requestError) {
      toast(requestError.message, 'error');
    }
  }

  async function deleteSchedule(schedule) {
    if (!window.confirm(`Delete the recurring schedule "${schedule.title}"? Existing expenses stay.`)) return;
    try {
      await api(`/recurring/${schedule.id}`, { method: 'DELETE' });
      toast('Recurring schedule deleted');
      load();
    } catch (requestError) {
      toast(requestError.message, 'error');
    }
  }

  async function runRecurring() {
    try {
      const result = await api('/workspace/recurring/run', { method: 'POST', body: {} });
      toast(result.run.created ? `${result.run.created} recurring expense${result.run.created === 1 ? '' : 's'} added` : 'No schedules were due');
      load();
    } catch (requestError) {
      toast(requestError.message, 'error');
    }
  }

  async function sendSettlementReminder(suggestion) {
    const key = `${suggestion.from_id}-${suggestion.to_id}`;
    setReminderSending(key);
    try {
      await api(`/groups/${group.id}/settlement-reminders`, {
        method: 'POST',
        body: { from_id: suggestion.from_id, to_id: suggestion.to_id },
      });
      toast(`Reminder sent to ${suggestion.from_name}`);
    } catch (requestError) {
      toast(requestError.message, 'error');
    } finally {
      setReminderSending('');
    }
  }

  async function addMember(event) {
    event.preventDefault();
    setBusy(true);
    try {
      await api(`/groups/${group.id}/members`, { method: 'POST', body: { name: memberName, email: memberEmail } });
      toast('Member added to the group');
      setMemberName('');
      setMemberEmail('');
      setAddingMember(false);
      load();
    } catch (requestError) {
      toast(requestError.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function removeMember(member) {
    if (!window.confirm(`Remove ${member.name} from this group? Their expense and payment history will be kept.`)) return;
    setRemovingMemberId(member.id);
    try {
      await api(`/groups/${group.id}/members/${member.id}`, { method: 'DELETE' });
      toast(`${member.name} removed from the group`);
      load();
    } catch (requestError) {
      toast(requestError.message, 'error');
    } finally {
      setRemovingMemberId(null);
    }
  }

  async function toggleArchived() {
    const action = isArchived ? 'restore' : 'archive';
    const prompt = isArchived
      ? `Restore "${group.name}" to active groups?`
      : `Archive "${group.name}" for everyone? Members can still view its history, but it will be read-only.`;
    if (!window.confirm(prompt)) return;
    setArchiveBusy(true);
    try {
      await api(`/groups/${group.id}/${action}`, { method: 'POST' });
      toast(isArchived ? 'Group restored' : 'Group archived');
      await load();
    } catch (requestError) {
      toast(requestError.message, 'error');
    } finally {
      setArchiveBusy(false);
    }
  }

  const filteredExpenses = expenses.filter((expense) => {
    const matchesCategory = categoryFilter === 'all' || expense.category === categoryFilter;
    const text = `${expense.title} ${expense.payer_name} ${expense.note}`.toLowerCase();
    return matchesCategory && text.includes(query.toLowerCase());
  });

  return (
    <div className="page-stack">
      {error && <div className="offline-banner" role="status">Could not sync the latest updates: {error}</div>}
      <Link to="/groups" className="back-link"><ArrowLeft size={16} /> All groups</Link>

      <section className="group-header">
        <div className="group-header__main">
          <span className="group-header__icon">🧳</span>
          <div>
            <h2>{group.name}</h2>
            <p>{group.description || 'Shared expenses live here.'}</p>
            {isArchived && <span className="chip chip--archive"><Archive size={12} /> Archived · view only</span>}
          </div>
        </div>
        <div className="group-header__meta">
          <button type="button" className="invite-code" onClick={copyCode} title="Copy invite code"><Ticket size={15} /> {group.invite_code} <Copy size={14} /></button>
          <span>Started {dateLabel(group.created_at?.slice(0, 10))}</span>
        </div>
        <div className="group-header__actions">
          {canArchive && (
            <button type="button" className="button button--ghost" onClick={toggleArchived} disabled={archiveBusy}>
              {isArchived ? <RotateCcw size={17} /> : <Archive size={17} />}
              {archiveBusy ? 'Saving…' : isArchived ? 'Restore group' : 'Archive group'}
            </button>
          )}
          <Link to={`/groups/${group.id}/analytics`} className="button button--ghost"><BarChart2 size={17} /> Analytics</Link>
          {!isArchived && <button type="button" className="button button--ghost" onClick={() => setAddingMember((value) => !value)}><UserPlus size={17} /> Add member</button>}
          {!isArchived && <button type="button" className="button button--ghost" onClick={() => { setRecurringDraft(null); setRecurringOpen(true); }}><Repeat size={17} /> Recurring</button>}
          {!isArchived && <button type="button" className="button button--ghost" onClick={() => setSettlement(suggestions[0] || null)}><Check size={17} /> Settle up</button>}
          <button type="button" className="button button--ghost" onClick={exportCsv} title="Export active expenses, settlements, and member shares"><Download size={17} /> Export CSV</button>
          {!isArchived && !can('viewer') && <button type="button" className="button button--ghost" onClick={() => setCsvImportOpen(true)} title="Import expenses from a FairSplit CSV export"><Upload size={17} /> Import CSV</button>}
          {!isArchived && <button type="button" className="button button--primary" onClick={() => setExpenseOpen(true)}><Plus size={17} /> Add expense</button>}
        </div>
      </section>

      {isArchived && <div className="archive-readonly-banner" role="status">This group is archived and read-only. Restore it to add expenses, record payments, or make changes.</div>}

      {addingMember && !isArchived && (
        <form className="inline-form card" onSubmit={addMember}>
          <label className="field"><span>Name</span><input value={memberName} onChange={(event) => setMemberName(event.target.value)} placeholder="Friend's name" required /></label>
          <label className="field"><span>Email <em>(optional — links their account)</em></span><input type="email" value={memberEmail} onChange={(event) => setMemberEmail(event.target.value)} placeholder="friend@example.com" /></label>
          <button type="submit" className="button button--primary" disabled={busy}>Add</button>
        </form>
      )}

      <div className={`balance-banner ${myBalance >= 0 ? 'balance-banner--positive' : 'balance-banner--negative'}`}>
        <div>
          <span>Your balance in this group</span>
          <strong>{money(Math.abs(myBalance), { currency: group.currency })}</strong>
          <small>{myBalance > 0 ? 'is owed to you' : myBalance < 0 ? 'you owe to the group' : 'all settled up'}</small>
        </div>
        <div className="balance-banner__stats">
          <div><span>Group spending</span><strong>{money(stats.total_spent, { currency: group.currency })}</strong></div>
          <div><span>Expenses</span><strong>{stats.expense_count}</strong></div>
          <div><span>Members</span><strong>{members.length}</strong></div>
        </div>
      </div>

      <div className="detail-grid">
        <section className="card">
          <div className="card__head">
            <div><h3>Expenses</h3><p>Every shared cost in this group</p></div>
          </div>
          <div className="filter-row">
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search expenses…" />
            <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
              <option value="all">All categories</option>
              {CATEGORIES.map((category) => <option key={category.id} value={category.id}>{category.icon} {category.label}</option>)}
            </select>
          </div>
          {filteredExpenses.length ? (
            <div className="expense-list">
              {filteredExpenses.map((expense) => <ExpenseRow key={expense.id} expense={expense} currency={group.currency} onEdit={isArchived ? undefined : setEditingExpense} onDuplicate={isArchived ? undefined : setDuplicatingExpense} onDelete={isArchived ? undefined : deleteExpense} onReceipt={setReceiptExpense} onComments={setCommentsExpense} onHistory={setHistoryExpense} />)}
            </div>
          ) : (
            <div className="empty-state empty-state--small">
              <ReceiptText size={22} />
              <p>{expenses.length ? 'No expenses match your filters.' : 'No expenses yet — add the first one.'}</p>
              {!expenses.length && <button type="button" className="button button--primary button--tiny" onClick={() => setExpenseOpen(true)}>Add expense</button>}
            </div>
          )}
        </section>

        <aside className="detail-side">
          <GroupBudgets group={group} budgets={budgets} month={budgetMonth} onUpdated={load} />
          <GroupActivityFeed group={group} members={members} />

          <section className="card">
            <div className="card__head"><div><h3>Balances</h3><p>Positive means they get money back</p></div></div>
            <div className="balance-list">
              {balances.map((member) => (
                <div className="person-row" key={member.id}>
                  <Avatar name={member.name} size="sm" />
                  <div className="person-row__name">
                    <strong>{member.name} {member.id === group.my_member_id && <span className="you-tag">you</span>}</strong>
                    <small>{member.email || 'Group member'}</small>
                  </div>
                  <strong className={member.balance > 0 ? 'positive' : member.balance < 0 ? 'negative' : ''}>
                    {member.balance > 0 ? '+' : member.balance < 0 ? '−' : ''}{money(Math.abs(member.balance), { currency: group.currency })}
                  </strong>
                </div>
              ))}
            </div>
          </section>

          <section className="card">
            <div className="card__head"><div><h3>Suggested payments</h3><p>Pay externally, then record the payment here.</p></div></div>
            {suggestions.length ? (
              <div className="suggestion-list">
                {suggestions.map((suggestion, index) => {
                  const paymentUri = suggestion.to_upi_id && group.currency === 'INR'
                    ? createUpiPaymentUri({
                      upiId: suggestion.to_upi_id,
                      payeeName: suggestion.to_name,
                      amountMinorUnits: suggestion.amount,
                      note: `FairSplit settlement - ${group.name}`,
                    })
                    : '';
                  return (
                    <div className="suggestion" key={`${suggestion.from_id}-${suggestion.to_id}-${index}`}>
                      <div><strong>{suggestion.from_name}</strong><ArrowRight size={14} /><strong>{suggestion.to_name}</strong></div>
                      <span>{money(suggestion.amount, { currency: group.currency })}</span>
                      {!isArchived && paymentUri && (
                        <a
                          className="button button--tiny button--ghost"
                          href={paymentUri}
                          title="Open your UPI app, then record the payment in FairSplit"
                        >
                          <ExternalLink size={13} /> Pay via UPI
                        </a>
                      )}
                      {!isArchived && suggestion.to_id === group.my_member_id
                        && (suggestion.from_user_id || members.find((member) => member.id === suggestion.from_id)?.email)
                        && can('owner', 'admin', 'member') && (
                          <button
                            type="button"
                            className="button button--tiny button--ghost"
                            onClick={() => sendSettlementReminder(suggestion)}
                            disabled={reminderSending === `${suggestion.from_id}-${suggestion.to_id}`}
                          >
                            <Bell size={13} /> {reminderSending === `${suggestion.from_id}-${suggestion.to_id}` ? 'Sending…' : 'Remind'}
                          </button>
                        )}
                      {!isArchived && <button type="button" className="button button--tiny button--ghost" onClick={() => setSettlement(suggestion)}>Settle</button>}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="empty-state empty-state--small">🎉 Everyone is square. No payments needed.</div>
            )}
          </section>

          <section className="card">
            <div className="card__head"><div><h3>Recurring expenses</h3><p>{isArchived ? 'Paused while this group is archived' : 'Added automatically on schedule'}</p></div>{!isArchived && <button type="button" className="icon-button" onClick={runRecurring} title="Run due schedules" aria-label="Run due schedules"><Play size={15} /></button>}</div>
            {recurring.length ? (
              <div className="mini-list">
                {recurring.map((schedule) => (
                  <div className="mini-row" key={schedule.id}>
                    <span><CalendarClock size={14} /> {schedule.title}<small className="muted"> · {schedule.frequency} · next {dateLabel(schedule.next_run_date)}</small></span>
                    <strong>{money(schedule.amount, { currency: group.currency })}</strong>
                    {!isArchived && <button type="button" className="icon-button" onClick={() => toggleSchedule(schedule)} title={schedule.active ? 'Pause schedule' : 'Resume schedule'} aria-label={schedule.active ? 'Pause schedule' : 'Resume schedule'}>
                      {schedule.active ? <Pause size={14} /> : <Play size={14} />}
                    </button>}
                    {!isArchived && <button type="button" className="icon-button icon-button--danger" onClick={() => deleteSchedule(schedule)} title="Delete schedule" aria-label="Delete schedule"><Trash2 size={14} /></button>}
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty-state empty-state--small">
                <Repeat size={22} />
                <p>No recurring expenses yet.</p>
                {!isArchived && <button type="button" className="button button--primary button--tiny" onClick={() => setRecurringOpen(true)}>Schedule one</button>}
              </div>
            )}
            {recurring.some((schedule) => schedule.last_error) && (
              <p className="hint">{recurring.filter((schedule) => schedule.last_error).map((schedule) => `${schedule.title}: ${schedule.last_error}`).join(' · ')}</p>
            )}
          </section>

          {recurringSuggestions.length > 0 && (
            <section className="card">
              <div className="card__head"><div><h3>Recurring suggestions</h3><p>Repeated expenses you could schedule</p></div><Repeat size={17} className="muted" /></div>
              <div className="mini-list">
                {recurringSuggestions.map((item) => (
                  <div className="recurring-suggestion" key={`${item.title}-${item.category}`}>
                    <div><strong>{item.title}</strong><small>{item.frequency} · {money(item.amount, { currency: group.currency })}</small></div>
                    {!isArchived && <button type="button" className="button button--tiny button--ghost" onClick={() => { setRecurringDraft(item); setRecurringOpen(true); }}>Set up</button>}
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="card">
            <div className="card__head"><div><h3>Members</h3><p>{members.length} people in this group</p></div><UsersRound size={18} className="muted" /></div>
            <div className="member-list">
              {members.map((member) => {
                const balance = balances.find((item) => item.id === member.id)?.balance || 0;
                return (
                  <div className="person-row" key={member.id}>
                    <Avatar name={member.name} size="sm" />
                    <div className="person-row__name"><strong>{member.name}</strong><small>{member.email || 'Invited member'}</small></div>
                    {!isArchived && (group.owner_id === user?.id || can('owner', 'admin')) && member.user_id !== group.owner_id && (
                      <button
                        type="button"
                        className="icon-button icon-button--danger"
                        onClick={() => removeMember(member)}
                        disabled={balance !== 0 || removingMemberId === member.id}
                        title={balance !== 0 ? 'Settle this member’s balance before removing them' : 'Remove member'}
                        aria-label={`Remove ${member.name}`}
                      >
                        <UserMinus size={14} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="card">
            <div className="card__head"><div><h3>Immutable ledger</h3><p>Changes are appended, never overwritten</p></div><span className="chip chip--soft">{ledger.length} entries</span></div>
            {ledger.length ? (
              <div className="ledger-list">
                {ledger.slice(0, 10).map((entry) => (
                  <div className="ledger-row" key={entry.id}>
                    <span className={`ledger-row__sign ledger-row__sign--${entry.direction}`}>{entry.direction === 'credit' ? '+' : '−'}</span>
                    <div className="person-row__name"><strong>{entry.member_name}</strong><small>{entry.description}{entry.reverses_entry_id ? ' · reversal' : ''}</small></div>
                    <span className={entry.direction === 'credit' ? 'positive' : 'negative'}>{money(entry.amount, { currency: group.currency })}</span>
                  </div>
                ))}
              </div>
            ) : <div className="empty-state empty-state--small">No ledger entries yet.</div>}
          </section>

          {settlements.length > 0 && (
            <section className="card">
              <div className="card__head"><div><h3>Recent payments</h3><p>Already settled</p></div></div>
              <div className="mini-list">
                {settlements.slice(0, 5).map((item) => (
                  <div className="mini-row" key={item.id}>
                    <span>{item.from_name} <ArrowRight size={13} /> {item.to_name}</span>
                    <strong>{money(item.amount, { currency: group.currency })}</strong>
                    {!isArchived && <button type="button" className="icon-button icon-button--danger" onClick={() => reverseSettlement(item)} title="Reverse payment" aria-label="Reverse payment"><RotateCcw size={14} /></button>}
                  </div>
                ))}
              </div>
            </section>
          )}
        </aside>
      </div>

      {expenseOpen && <ExpenseModal group={{ ...group, members }} onClose={() => setExpenseOpen(false)} onCreated={load} />}
      {csvImportOpen && <ExpenseImportModal group={group} members={members} expenses={expenses} onClose={() => setCsvImportOpen(false)} onImported={load} />}
      {editingExpense && <ExpenseModal group={{ ...group, members }} expense={editingExpense} onClose={() => setEditingExpense(null)} onCreated={load} />}
      {duplicatingExpense && <ExpenseModal group={{ ...group, members }} expense={duplicatingExpense} duplicate onClose={() => setDuplicatingExpense(null)} onCreated={load} />}
      {recurringOpen && <RecurringModal key={recurringDraft ? `${recurringDraft.title}-${recurringDraft.start_date}` : 'new'} group={{ ...group, members }} initialValues={recurringDraft} onClose={() => setRecurringOpen(false)} onCreated={load} />}
      {receiptExpense && <ReceiptModal expense={receiptExpense} group={group} readOnly={isArchived} onClose={() => setReceiptExpense(null)} onUpdated={load} />}
      {commentsExpense && <ExpenseCommentsModal expense={commentsExpense} members={members} readOnly={isArchived} onClose={() => setCommentsExpense(null)} />}
      {historyExpense && <ExpenseHistoryModal expense={{ ...historyExpense, currency: group.currency }} onClose={() => setHistoryExpense(null)} />}
      {settlement !== undefined && <SettleModal group={{ ...group, members }} suggestion={settlement} onClose={() => setSettlement(undefined)} onCreated={load} />}
    </div>
  );
}
