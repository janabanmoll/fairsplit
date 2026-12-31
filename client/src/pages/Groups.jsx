import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Archive, ArrowRight, CalendarDays, House, PartyPopper, Plus, Sparkles, Ticket, UsersRound } from 'lucide-react';
import { api } from '../lib/api.js';
import { CURRENCIES, money } from '../lib/format.js';
import { useWorkspace } from '../context/WorkspaceContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import Modal from '../components/Modal.jsx';
import { AvatarStack } from '../components/Avatar.jsx';
import useAutoRefresh from '../hooks/useAutoRefresh.js';

function groupIcon(name = '') {
  const text = name.toLowerCase();
  if (/trip|goa|travel|holiday/.test(text)) return '🧳';
  if (/home|house|flat|room/.test(text)) return '🏠';
  if (/food|dinner|lunch/.test(text)) return '🍽️';
  return '💸';
}

const GROUP_TEMPLATES = [
  {
    id: 'trip',
    name: 'Trip with friends',
    description: 'Travel, stays, meals and shared activities.',
    currency: 'INR',
    label: 'Trip',
    detail: 'Travel and shared plans',
    Icon: CalendarDays,
  },
  {
    id: 'household',
    name: 'Shared household',
    description: 'Rent, groceries, bills and home essentials.',
    currency: 'INR',
    label: 'Flat / household',
    detail: 'Bills and everyday costs',
    Icon: House,
  },
  {
    id: 'event',
    name: 'Group event',
    description: 'Food, venue and other event costs.',
    currency: 'INR',
    label: 'Event',
    detail: 'A party or special occasion',
    Icon: PartyPopper,
  },
  {
    id: 'blank',
    name: '',
    description: '',
    currency: 'INR',
    label: 'Start from scratch',
    detail: 'Choose your own details',
    Icon: Sparkles,
  },
];

export default function Groups() {
  const toast = useToast();
  const navigate = useNavigate();
  const { select } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();
  const [groups, setGroups] = useState([]);
  const [showArchived, setShowArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [selectedTemplate, setSelectedTemplate] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const hasLoadedRef = useRef(false);

  const load = useCallback(async () => {
    if (!hasLoadedRef.current) setLoading(true);
    try {
      const data = await api(`/groups${showArchived ? '?archived=true' : ''}`);
      hasLoadedRef.current = true;
      setGroups(data.groups);
      setError('');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [showArchived]);

  useEffect(() => {
    load();
  }, [load]);
  useAutoRefresh(load);

  useEffect(() => {
    if (searchParams.get('new') === '1') {
      setSelectedTemplate('blank');
      setCreating(true);
    }
  }, [searchParams]);

  function openCreate(templateId = 'blank') {
    const template = GROUP_TEMPLATES.find((item) => item.id === templateId) || GROUP_TEMPLATES[3];
    setSelectedTemplate(template.id);
    setName(template.name);
    setDescription(template.description);
    setCurrency(template.currency);
    setFormError('');
    setCreating(true);
  }

  function chooseTemplate(template) {
    setSelectedTemplate(template.id);
    setName(template.name);
    setDescription(template.description);
    setCurrency(template.currency);
    setFormError('');
  }

  function closeCreate() {
    setCreating(false);
    setSelectedTemplate('');
    if (searchParams.has('new')) setSearchParams({}, { replace: true });
  }

  async function createGroup(event) {
    event.preventDefault();
    setFormError('');
    setBusy(true);
    try {
      const data = await api('/groups', {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        body: { name, description, currency },
      });
      toast('Group created — invite your people!');
      closeCreate();
      navigate(`/groups/${data.group.id}`);
    } catch (requestError) {
      setFormError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function joinGroup(event) {
    event.preventDefault();
    setFormError('');
    setBusy(true);
    try {
      const data = await api('/groups/join', { method: 'POST', body: { code } });
      await select(data.workspace_id);
      toast('You joined the group');
      setJoining(false);
      navigate(`/groups/${data.group.id}`);
    } catch (requestError) {
      setFormError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-stack">
      <div className="section-head">
        <div><h2>Your groups</h2><p>Every trip, household or project that shares costs.</p></div>
        <div className="section-head__actions">
          <button type="button" className="button button--ghost" onClick={() => { setFormError(''); setJoining(true); }}><Ticket size={17} /> Join with code</button>
          <button type="button" className="button button--primary" onClick={() => openCreate()}><Plus size={17} /> New group</button>
        </div>
      </div>

      <div className="group-view-tabs" role="tablist" aria-label="Group status">
        <button type="button" role="tab" aria-selected={!showArchived} className={!showArchived ? 'group-view-tabs__tab group-view-tabs__tab--active' : 'group-view-tabs__tab'} onClick={() => setShowArchived(false)}>
          Active groups
        </button>
        <button type="button" role="tab" aria-selected={showArchived} className={showArchived ? 'group-view-tabs__tab group-view-tabs__tab--active' : 'group-view-tabs__tab'} onClick={() => setShowArchived(true)}>
          <Archive size={15} /> Archived
        </button>
      </div>

      {error && <div className="empty-state"><h3>Couldn't load groups</h3><p>{error}</p></div>}
      {loading && <div className="group-grid"><div className="skeleton skeleton--card" /><div className="skeleton skeleton--card" /><div className="skeleton skeleton--card" /></div>}
      {!loading && !error && groups.length === 0 && (
        <div className="empty-state">
          <span className="empty-state__icon">{showArchived ? <Archive size={30} /> : '🧳'}</span>
          <h3>{showArchived ? 'No archived groups' : 'No groups yet'}</h3>
          <p>{showArchived ? 'Groups you archive will stay here until you restore them.' : 'Create a group for a trip, a flat, or anything you share with friends.'}</p>
          {!showArchived && <button type="button" className="button button--primary" onClick={() => openCreate()}><Plus size={17} /> Create your first group</button>}
        </div>
      )}

      <div className="group-grid">
        {groups.map((group) => (
          <Link to={`/groups/${group.id}`} className="group-card" key={group.id}>
            <div className="group-card__top">
              <span className="group-card__icon">{groupIcon(group.name)}</span>
              <span className="group-card__badges">
                {group.archived_at && <span className="chip chip--archive"><Archive size={12} /> Archived</span>}
                <span className="chip chip--soft">{group.currency}</span>
              </span>
            </div>
            <h3>{group.name}</h3>
            <p>{group.description || 'Shared expenses live here.'}</p>
            <div className="group-card__members">
              <AvatarStack members={group.members} />
              <span><UsersRound size={14} /> {group.member_count} member{group.member_count === 1 ? '' : 's'}</span>
            </div>
            <div className="group-card__stats">
              <div><span>Total spent</span><strong>{money(group.total_spent, { currency: group.currency })}</strong></div>
              <div><span>Your balance</span><strong className={group.my_balance >= 0 ? 'positive' : 'negative'}>{group.my_balance >= 0 ? '+' : '−'}{money(Math.abs(group.my_balance), { currency: group.currency })}</strong></div>
            </div>
            <div className="group-card__footer">Open group <ArrowRight size={16} /><span className="group-card__invite">{group.invite_code}</span></div>
          </Link>
        ))}
      </div>

      {creating && (
        <Modal title="Create a group" subtitle="Start with a template or make your own." onClose={closeCreate} width={620}>
          <form className="form" onSubmit={createGroup}>
            <div className="group-template-grid" role="group" aria-label="Group templates">
              {GROUP_TEMPLATES.map(({ Icon, ...template }) => (
                <button
                  type="button"
                  key={template.id}
                  className={`group-template${selectedTemplate === template.id ? ' group-template--selected' : ''}`}
                  aria-pressed={selectedTemplate === template.id}
                  onClick={() => chooseTemplate(template)}
                >
                  <Icon size={19} aria-hidden="true" />
                  <span><strong>{template.label}</strong><small>{template.detail}</small></span>
                </button>
              ))}
            </div>
            <label className="field"><span>Group name</span><input autoFocus required value={name} onChange={(event) => setName(event.target.value)} placeholder="Goa Trip 2026" maxLength={80} /></label>
            <label className="field"><span>Description <em>(optional)</em></span><input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="A week of sun, sand and seafood" maxLength={240} /></label>
            <label className="field">
              <span>Group currency <em>(used for all group amounts)</em></span>
              <select value={currency} onChange={(event) => setCurrency(event.target.value)}>
                {CURRENCIES.map((item) => <option key={item.code} value={item.code}>{item.code} — {item.name}</option>)}
              </select>
            </label>
            {formError && <div className="form-error">{formError}</div>}
            <div className="form-actions"><button type="button" className="button button--ghost" onClick={closeCreate}>Cancel</button><button type="submit" className="button button--primary" disabled={busy}><Plus size={17} /> Create group</button></div>
          </form>
        </Modal>
      )}

      {joining && (
        <Modal title="Join a group" subtitle="Enter the 6-character code a friend shared with you." onClose={() => setJoining(false)} width={460}>
          <form className="form" onSubmit={joinGroup}>
            <label className="field"><span>Invite code</span><input autoFocus required minLength={6} value={code} onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))} placeholder="GOA202" maxLength={6} autoComplete="off" className="code-input" /></label>
            {formError && <div className="form-error">{formError}</div>}
            <div className="form-actions"><button type="button" className="button button--ghost" onClick={() => setJoining(false)}>Cancel</button><button type="submit" className="button button--primary" disabled={busy}>Join group <ArrowRight size={17} /></button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}
