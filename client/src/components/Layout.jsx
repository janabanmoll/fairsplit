import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Bell, Building2, Check, ChevronDown, Download, LayoutDashboard, LogOut, Menu, Plus, Settings, UsersRound, Wallet, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useWorkspace } from '../context/WorkspaceContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { isNativeApp } from '../lib/runtime.js';
import {
  discardFailedOfflineQueue,
  getOfflineQueueStatus,
  retryOfflineQueue,
} from '../lib/api.js';
import Avatar from './Avatar.jsx';
import Modal from './Modal.jsx';

function pageTitle(pathname) {
  if (pathname === '/') return 'Overview';
  if (pathname.startsWith('/groups/')) return 'Group details';
  if (pathname.startsWith('/settings')) return 'Workspace settings';
  if (pathname.startsWith('/downloads')) return 'Get FairSplit';
  return 'Your groups';
}

export default function Layout() {
  const { user, logout } = useAuth();
  const { workspace, workspaces, unreadCount, select, createWorkspace } = useWorkspace();
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [workspaceName, setWorkspaceName] = useState('');
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [offlineQueue, setOfflineQueue] = useState(getOfflineQueueStatus());

  useEffect(() => setMenuOpen(false), [location.pathname]);
  useEffect(() => {
    const updateConnectivity = (event) => setOnline(event.detail.online);
    const updateQueue = () => setOfflineQueue(getOfflineQueueStatus());
    const updateAfterReplay = () => setOfflineQueue(getOfflineQueueStatus());
    window.addEventListener('fairsplit:connectivity', updateConnectivity);
    window.addEventListener('fairsplit:offline-queue', updateQueue);
    window.addEventListener('fairsplit:offline-replayed', updateAfterReplay);
    window.addEventListener('fairsplit:offline-replay-failed', updateAfterReplay);
    return () => {
      window.removeEventListener('fairsplit:connectivity', updateConnectivity);
      window.removeEventListener('fairsplit:offline-queue', updateQueue);
      window.removeEventListener('fairsplit:offline-replayed', updateAfterReplay);
      window.removeEventListener('fairsplit:offline-replay-failed', updateAfterReplay);
    };
  }, []);

  const linkClass = ({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`;

  async function createNewWorkspace(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const created = await createWorkspace(workspaceName.trim());
      toast(`${created.name} is ready`);
      setCreating(false);
      setWorkspaceName('');
      setSwitcherOpen(false);
      navigate('/');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function retryOfflineChanges() {
    try {
      await retryOfflineQueue();
      setOfflineQueue(getOfflineQueueStatus());
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  function discardFailedChanges() {
    if (!window.confirm('Discard the failed offline changes? This cannot be undone.')) return;
    discardFailedOfflineQueue();
    setOfflineQueue(getOfflineQueueStatus());
  }

  return (
    <div className="app-shell">
      {(!online || offlineQueue.pending > 0 || offlineQueue.failed > 0) && (
        <div className="offline-banner" role={offlineQueue.failed > 0 ? 'alert' : 'status'}>
          <strong>
            {offlineQueue.failed > 0
              ? `${offlineQueue.failed} change${offlineQueue.failed === 1 ? '' : 's'} need attention`
              : online ? 'Syncing offline changes' : 'You are offline'}
          </strong>
          <span>
            {offlineQueue.failed > 0
              ? offlineQueue.failures[0]?.error || 'A saved change could not be synced.'
              : offlineQueue.pending > 0
                ? `${offlineQueue.pending} change${offlineQueue.pending === 1 ? '' : 's'} waiting to sync`
                : 'Previously loaded groups and balances may still be available'}
          </span>
          {online && offlineQueue.pending + offlineQueue.failed > 0 && (
            <button type="button" className="button button--tiny button--ghost" onClick={retryOfflineChanges}>Retry sync</button>
          )}
          {online && offlineQueue.failed > 0 && (
            <button type="button" className="button button--tiny button--ghost" onClick={discardFailedChanges}>Discard failed</button>
          )}
        </div>
      )}
      {menuOpen && <div className="sidebar-scrim" onClick={() => setMenuOpen(false)} />}
      <aside className={`sidebar${menuOpen ? ' sidebar--open' : ''}`}>
        <div className="brand">
          <span className="brand__mark"><Wallet size={21} strokeWidth={2.2} /></span>
          <span className="brand__text">Fair<span>Split</span></span>
          <button type="button" className="icon-button sidebar__close" onClick={() => setMenuOpen(false)} aria-label="Close menu">
            <X size={18} />
          </button>
        </div>

        <p className="sidebar__label">Active workspace</p>
        <div className="workspace-switcher">
          <button type="button" className="workspace-switcher__button" onClick={() => setSwitcherOpen((open) => !open)}>
            <Building2 size={17} />
            <span>
              <strong>{workspace?.name || 'Loading…'}</strong>
              <small>{workspace?.role || 'member'}</small>
            </span>
            <ChevronDown size={16} className={switcherOpen ? 'rotate' : ''} />
          </button>
          {switcherOpen && (
            <div className="workspace-menu">
              {workspaces.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={item.id === workspace?.id ? 'workspace-menu__item workspace-menu__item--active' : 'workspace-menu__item'}
                  onClick={async () => { await select(item.id); setSwitcherOpen(false); navigate('/'); }}
                >
                  <span><strong>{item.name}</strong><small>{item.role}</small></span>
                  {item.id === workspace?.id && <Check size={15} />}
                </button>
              ))}
              <button type="button" className="workspace-menu__create" onClick={() => { setSwitcherOpen(false); setCreating(true); }}>
                <Plus size={15} /> New workspace
              </button>
            </div>
          )}
        </div>

        <p className="sidebar__label sidebar__label--spaced">Navigate</p>
        <nav className="sidebar__nav">
          <NavLink to="/" end className={linkClass}><LayoutDashboard size={18} /> Overview</NavLink>
          <NavLink to="/groups" className={linkClass}><UsersRound size={18} /> Your groups</NavLink>
          <button type="button" className="nav-link nav-link--button" onClick={() => navigate('/groups?new=1')}>
            <Plus size={18} /> New group
          </button>
          <NavLink to="/settings" className={linkClass}><Settings size={18} /> Workspace settings</NavLink>
          {!isNativeApp() && <NavLink to="/downloads" className={linkClass}><Download size={18} /> Get the app</NavLink>}
        </nav>

        <div className="sidebar__tip">
          <span className="sidebar__tip-icon">💡</span>
          <strong>Free for everyone</strong>
          <p>Every FairSplit feature is included.</p>
        </div>

        <div className="sidebar__user">
          <Avatar name={user?.name} />
          <div className="sidebar__user-info">
            <strong>{user?.name}</strong>
            <span>{user?.email}</span>
          </div>
          <button type="button" className="icon-button" onClick={logout} title="Sign out" aria-label="Sign out">
            <LogOut size={18} />
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar__left">
            <button type="button" className="icon-button topbar__menu" onClick={() => setMenuOpen(true)} aria-label="Open menu">
              <Menu size={21} />
            </button>
            <div>
              <h1>{pageTitle(location.pathname)}</h1>
              <p>{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
            </div>
          </div>
          <div className="topbar__right">
            <button type="button" className="icon-button notification-button" onClick={() => navigate('/settings?tab=notifications')} aria-label="Notifications">
              <Bell size={18} />
              {unreadCount > 0 && <span className="notification-dot">{unreadCount > 9 ? '9+' : unreadCount}</span>}
            </button>
            <Avatar name={user?.name} />
          </div>
        </header>
        <main className="page-content">
          <Outlet />
        </main>
      </div>

      {creating && (
        <Modal title="New workspace" subtitle="Keep separate teams, flats or events in their own tenant." onClose={() => setCreating(false)} width={460}>
          <form className="form" onSubmit={createNewWorkspace}>
            <label className="field"><span>Workspace name</span><input autoFocus value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} placeholder="Acme Travels" maxLength={80} /></label>
            <div className="form-actions"><button type="button" className="button button--ghost" onClick={() => setCreating(false)}>Cancel</button><button type="submit" className="button button--primary" disabled={busy}><Plus size={17} /> Create workspace</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}
