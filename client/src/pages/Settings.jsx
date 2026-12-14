import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Bell, Check, Copy, CreditCard, Download, History, Mail, ShieldCheck, Trash2, UserPlus, UserRound, UsersRound } from 'lucide-react';
import { api } from '../lib/api.js';
import { dateLabel } from '../lib/format.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useWorkspace } from '../context/WorkspaceContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import Avatar from '../components/Avatar.jsx';
import { disablePushNotifications, enablePushNotifications, getPushPublicKey, getPushSubscription, pushSupported } from '../lib/pushNotifications.js';

const TABS = [
  { id: 'account', label: 'Account', icon: UserRound },
  { id: 'team', label: 'Team', icon: UsersRound },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'invitations', label: 'Invitations', icon: Mail },
  { id: 'audit', label: 'Audit log', icon: History },
  { id: 'security', label: 'Security', icon: ShieldCheck },
  { id: 'notifications', label: 'Notifications', icon: Bell },
];

export default function Settings() {
  const { user, logout } = useAuth();
  const { workspace, can, refresh } = useWorkspace();
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((item) => item.id === params.get('tab')) ? params.get('tab') : 'team';

  const [members, setMembers] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [outbox, setOutbox] = useState([]);
  const [audit, setAudit] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('member');
  const [inviteLink, setInviteLink] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [upiId, setUpiId] = useState('');
  const [busy, setBusy] = useState(false);
  const [sectionError, setSectionError] = useState('');
  const [security, setSecurity] = useState(null);
  const [twoFactorSetup, setTwoFactorSetup] = useState(null);
  const [enableCode, setEnableCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState([]);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [accountPassword, setAccountPassword] = useState('');
  const [accountCode, setAccountCode] = useState('');
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushConfigured, setPushConfigured] = useState(false);
  const [pushConfigLoading, setPushConfigLoading] = useState(false);
  const securityRequestId = useRef(0);

  const refreshSecurity = useCallback(async () => {
    const requestId = ++securityRequestId.current;
    const result = await api('/auth/2fa/status');
    if (requestId === securityRequestId.current) setSecurity(result);
    return result;
  }, []);

  useEffect(() => setWorkspaceName(workspace?.name || ''), [workspace?.name]);

  useEffect(() => {
    setSectionError('');
    if (tab === 'team') {
      api('/workspace/members').then((result) => setMembers(result.members)).catch((error) => setSectionError(error.message));
    }
    if (tab === 'payments') {
      api('/auth/payment-details')
        .then((result) => setUpiId(result.upi_id || ''))
        .catch((error) => setSectionError(error.message));
    }
    if (tab === 'invitations') {
      api('/workspace/invitations')
        .then((result) => setInvitations(result.invitations))
        .catch((error) => setSectionError(error.message));
      api('/workspace/outbox').then((result) => setOutbox(result.outbox)).catch(() => {});
    }
    if (tab === 'audit') {
      api('/workspace/audit?limit=100').then((result) => setAudit(result.events)).catch((error) => setSectionError(error.message));
    }
    if (tab === 'security' || tab === 'account') {
      let active = true;
      refreshSecurity().catch((error) => {
        if (active) setSectionError(error.message);
      });
      return () => {
        active = false;
        securityRequestId.current += 1;
      };
    }
    if (tab === 'notifications') {
      api('/notifications?limit=100')
        .then((result) => setNotifications(result.notifications))
        .catch((error) => setSectionError(error.message));
      getPushSubscription().then((subscription) => setPushEnabled(Boolean(subscription))).catch(() => setPushEnabled(false));
      if (pushSupported()) {
        setPushConfigLoading(true);
        getPushPublicKey()
          .then((key) => setPushConfigured(Boolean(key)))
          .catch((error) => setSectionError(error.message))
          .finally(() => setPushConfigLoading(false));
      }
    }
  }, [tab, workspace?.id, refreshSecurity]);

  async function renameWorkspace(event) {
    event.preventDefault();
    setBusy(true);
    try {
      await api('/workspace', { method: 'PATCH', body: { name: workspaceName.trim() } });
      await refresh();
      toast('Workspace renamed');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function savePaymentDetails(event) {
    event.preventDefault();
    setBusy(true);
    setSectionError('');
    try {
      const result = await api('/auth/payment-details', {
        method: 'PATCH',
        body: { upi_id: upiId },
      });
      setUpiId(result.upi_id);
      toast(result.upi_id ? 'UPI ID saved' : 'UPI ID removed');
    } catch (error) {
      setSectionError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function sendInvite(event) {
    event.preventDefault();
    setBusy(true);
    setSectionError('');
    try {
      const result = await api('/workspace/invitations', { method: 'POST', body: { email: inviteEmail.trim(), role: inviteRole } });
      setInviteLink(`${window.location.origin}/register?invite=${result.invitation.token}`);
      setInviteEmail('');
      const list = await api('/workspace/invitations');
      setInvitations(list.invitations);
      toast('Invitation created');
    } catch (error) {
      setSectionError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function copy(value, label = 'Copied') {
    try {
      await navigator.clipboard.writeText(value);
      toast(label);
    } catch {
      toast('Copy the text manually', 'error');
    }
  }

  async function updateRole(userId, role) {
    try {
      await api(`/workspace/members/${userId}`, { method: 'PATCH', body: { role } });
      setMembers((current) => current.map((member) => (member.user_id === userId ? { ...member, role } : member)));
      toast('Role updated');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function removeMember(userId) {
    if (!window.confirm('Remove this person from the workspace?')) return;
    try {
      await api(`/workspace/members/${userId}`, { method: 'DELETE' });
      setMembers((current) => current.filter((member) => member.user_id !== userId));
      toast('Member removed');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function markAllRead() {
    try {
      await api('/notifications/read-all', { method: 'PATCH' });
      setNotifications((current) => current.map((item) => ({ ...item, read_at: new Date().toISOString() })));
      await refresh();
      toast('All notifications marked as read');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function markRead(id) {
    try {
      await api(`/notifications/${id}/read`, { method: 'PATCH' });
      setNotifications((current) => current.map((item) => (item.id === id ? { ...item, read_at: new Date().toISOString() } : item)));
      await refresh();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function togglePushNotifications() {
    setPushBusy(true);
    try {
      if (pushEnabled) {
        await disablePushNotifications();
        setPushEnabled(false);
        toast('Push notifications disabled');
      } else {
        await enablePushNotifications();
        setPushEnabled(true);
        toast('Push notifications enabled');
      }
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setPushBusy(false);
    }
  }

  async function processOutboxQueue() {
    setBusy(true);
    try {
      const result = await api('/workspace/outbox/process', { method: 'POST', body: { limit: 50 } });
      const list = await api('/workspace/outbox');
      setOutbox(list.outbox);
      toast(`${result.delivery.sent} email${result.delivery.sent === 1 ? '' : 's'} delivered`);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function sendDigestNow() {
    setBusy(true);
    try {
      const result = await api('/workspace/digest/run', { method: 'POST', body: { force: true } });
      const list = await api('/workspace/outbox');
      setOutbox(list.outbox);
      toast(result.digest.queued ? `${result.digest.queued} digest email${result.digest.queued === 1 ? '' : 's'} queued` : 'No unread notifications to digest');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function startTwoFactor() {
    setBusy(true);
    setSectionError('');
    try {
      const result = await api('/auth/2fa/setup', { method: 'POST' });
      setTwoFactorSetup(result);
      setRecoveryCodes([]);
    } catch (error) {
      setSectionError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function enableTwoFactor(event) {
    event.preventDefault();
    setBusy(true);
    setSectionError('');
    try {
      const result = await api('/auth/2fa/enable', { method: 'POST', body: { code: enableCode.trim() } });
      setRecoveryCodes(result.recovery_codes);
      setTwoFactorSetup(null);
      setEnableCode('');
      setSecurity((current) => ({
        ...current,
        enabled: result.enabled,
        pending_setup: false,
        recovery_codes_remaining: result.recovery_codes.length,
      }));
      await refreshSecurity();
      toast('Two-factor authentication enabled');
    } catch (error) {
      setSectionError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function disableTwoFactor(event) {
    event.preventDefault();
    setBusy(true);
    setSectionError('');
    try {
      await api('/auth/2fa/disable', {
        method: 'POST',
        body: { password: disablePassword, code: disableCode.trim() },
      });
      setDisablePassword('');
      setDisableCode('');
      setRecoveryCodes([]);
      setSecurity((current) => ({
        ...current,
        enabled: false,
        enabled_at: null,
        pending_setup: false,
        recovery_codes_remaining: 0,
      }));
      await refreshSecurity();
      toast('Two-factor authentication disabled');
    } catch (error) {
      setSectionError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function regenerateRecoveryCodes(event) {
    event.preventDefault();
    setBusy(true);
    setSectionError('');
    try {
      const result = await api('/auth/2fa/recovery-codes', {
        method: 'POST',
        body: { password: disablePassword, code: disableCode.trim() },
      });
      setRecoveryCodes(result.recovery_codes);
      setDisablePassword('');
      setDisableCode('');
      await refreshSecurity();
      toast('New recovery codes generated');
    } catch (error) {
      setSectionError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function exportAccountData() {
    setBusy(true);
    setSectionError('');
    try {
      const data = await api('/auth/data-export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `fairsplit-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('Account data exported');
    } catch (error) {
      setSectionError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount(event) {
    event.preventDefault();
    setBusy(true);
    setSectionError('');
    try {
      await api('/auth/delete-account', {
        method: 'POST',
        body: {
          password: accountPassword,
          ...(security?.enabled ? { code: accountCode.trim() } : {}),
          confirmation: deleteConfirmation,
        },
      });
      logout();
      toast('Your account has been deleted');
      navigate('/login', { replace: true });
    } catch (error) {
      setSectionError(error.message);
      setBusy(false);
    }
  }

  return (
    <div className="page-stack">
      <div className="section-head">
        <div>
          <h2>{workspace?.name || 'Workspace'} settings</h2>
          <p>People, access and security for this workspace.</p>
        </div>
        <span className="chip chip--soft"><ShieldCheck size={14} /> {workspace?.role || 'member'} access</span>
      </div>

      <div className="tab-bar">
        {TABS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              type="button"
              key={item.id}
              className={tab === item.id ? 'tab tab--active' : 'tab'}
              onClick={() => setParams({ tab: item.id })}
            >
              <Icon size={16} /> {item.label}
            </button>
          );
        })}
      </div>

      {sectionError && <div className="form-error">{sectionError}</div>}

      {tab === 'account' && (
        <>
          <section className="card">
            <div className="card__head"><div><h3>Export your data</h3><p>Download your account details, workspace memberships, group records, receipts, and activity as JSON.</p></div><Download size={18} className="muted" /></div>
            <button type="button" className="button button--primary" disabled={busy} onClick={exportAccountData}><Download size={16} /> Download my data</button>
            <p className="hint" style={{ marginTop: 14 }}>Security credentials and active login tokens are never included.</p>
          </section>

          <section className="card">
            <div className="card__head"><div><h3>Delete account</h3><p>This permanently removes your login and personal details.</p></div><Trash2 size={18} className="negative" /></div>
            <div className="invite-notice">Shared group history is preserved when collaborators remain: ownership moves to a collaborator and your member identity is anonymized. Workspaces with no other members, including their groups and records, are permanently deleted. Receipts uploaded by you and your personal notifications are removed.</div>
            <form className="form" onSubmit={deleteAccount}>
              <label className="field"><span>Account password</span><input type="password" value={accountPassword} onChange={(event) => setAccountPassword(event.target.value)} autoComplete="current-password" required /></label>
              {security?.enabled && <label className="field"><span>Authenticator or recovery code</span><input value={accountCode} onChange={(event) => setAccountCode(event.target.value)} placeholder="123456" autoComplete="one-time-code" required /></label>}
              <label className="field"><span>Type DELETE to confirm</span><input value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} autoComplete="off" required /></label>
              <p className="hint">If you signed in with Google and don’t have an account password yet, <Link to="/forgot-password">set one using password recovery</Link> before deleting.</p>
              <div className="form-actions"><button type="submit" className="button button--danger" disabled={busy || deleteConfirmation !== 'DELETE'}><Trash2 size={16} /> Permanently delete account</button></div>
            </form>
          </section>
        </>
      )}

      {tab === 'team' && (
        <>
        <section className="card">
          <div className="card__head"><div><h3>Workspace details</h3><p>Owners and admins can rename the workspace.</p></div></div>
          <form className="inline-form" onSubmit={renameWorkspace}>
            <label className="field"><span>Name</span><input value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} maxLength={80} /></label>
            <label className="field"><span>Slug</span><input value={workspace?.slug || ''} disabled /></label>
            <button type="submit" className="button button--primary" disabled={busy || !can('owner', 'admin')}>Save</button>
          </form>
        </section>
        <section className="card">
          <div className="card__head"><div><h3>Workspace team</h3><p>Roles control what each person can do.</p></div><span className="chip chip--soft">{members.length} member{members.length === 1 ? '' : 's'}</span></div>
          <div className="member-table">
            {members.map((member) => (
              <div className="member-table__row" key={member.user_id}>
                <Avatar name={member.name} size="sm" />
                <div className="person-row__name"><strong>{member.name} {member.user_id === user?.id && <span className="you-tag">you</span>}</strong><small>{member.email}</small></div>
                {member.role === 'owner' ? (
                  <span className="chip chip--soft">owner</span>
                ) : (
                  <select value={member.role} disabled={!can('owner')} onChange={(event) => updateRole(member.user_id, event.target.value)}>
                    <option value="admin">admin</option>
                    <option value="member">member</option>
                    <option value="viewer">viewer</option>
                  </select>
                )}
                {can('owner') && member.user_id !== user?.id && (
                  <button type="button" className="icon-button icon-button--danger" onClick={() => removeMember(member.user_id)} title="Remove member"><Trash2 size={16} /></button>
                )}
              </div>
            ))}
          </div>
          {members.length === 0 && <div className="empty-state empty-state--small">No team members yet.</div>}
        </section>
        </>
      )}

      {tab === 'invitations' && (
        <>
          {can('owner', 'admin') ? (
            <section className="card">
              <div className="card__head"><div><h3>Invite a teammate</h3><p>They'll join with the role you choose. Invitation emails are delivered through the outbox.</p></div></div>
              <form className="inline-form" onSubmit={sendInvite}>
                <label className="field"><span>Email</span><input type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="teammate@example.com" required /></label>
                <label className="field"><span>Role</span><select value={inviteRole} onChange={(event) => setInviteRole(event.target.value)}><option value="member">member</option><option value="admin">admin</option><option value="viewer">viewer</option></select></label>
                <button type="submit" className="button button--primary" disabled={busy}><UserPlus size={17} /> Invite</button>
              </form>
              {inviteLink && (
                <div className="invite-link">
                  <span>{inviteLink}</span>
                  <button type="button" className="button button--tiny button--ghost" onClick={() => copy(inviteLink, 'Invite link copied')}><Copy size={14} /> Copy</button>
                </div>
              )}
            </section>
          ) : null}

          <section className="card">
            <div className="card__head"><div><h3>Pending invitations</h3><p>Links expire after seven days.</p></div></div>
            {invitations.length ? (
              <div className="mini-list">
                {invitations.map((invitation) => (
                  <div className="mini-row" key={invitation.id}>
                    <span><Mail size={14} /> {invitation.email} · {invitation.role}</span>
                    <button type="button" className="button button--tiny button--ghost" onClick={() => copy(`${window.location.origin}/register?invite=${invitation.token}`, 'Invite link copied')}><Copy size={14} /> Copy link</button>
                  </div>
                ))}
              </div>
            ) : <div className="empty-state empty-state--small">No pending invitations.</div>}
          </section>

          {outbox.length > 0 && (
            <section className="card">
              <div className="card__head">
                <div><h3>Notification outbox</h3><p>Queued emails are delivered by the background worker.</p></div>
                <div className="inline-actions">
                  <button type="button" className="button button--tiny button--ghost" disabled={busy} onClick={sendDigestNow}>Send weekly digest</button>
                  <button type="button" className="button button--tiny button--primary" disabled={busy} onClick={processOutboxQueue}>Deliver queued email</button>
                </div>
              </div>
              <div className="mini-list">
                {outbox.slice(0, 8).map((item) => <div className="mini-row" key={item.id}><span>{item.subject}</span><span className="chip chip--soft">{item.status}</span></div>)}
              </div>
            </section>
          )}
        </>
      )}

      {tab === 'payments' && (
        <section className="card">
          <div className="card__head">
            <div><h3>UPI payment details</h3><p>Let group members pay you using their UPI app.</p></div>
            <CreditCard size={18} className="muted" />
          </div>
          <form className="inline-form payment-details-form" onSubmit={savePaymentDetails}>
            <label className="field">
              <span>UPI ID</span>
              <input value={upiId} onChange={(event) => setUpiId(event.target.value)} placeholder="yourname@bank" maxLength={129} autoComplete="off" />
            </label>
            <button type="submit" className="button button--primary" disabled={busy}>Save</button>
          </form>
          <p className="hint" style={{ marginTop: 14 }}>
            Your UPI ID is shown only to members who owe you in INR groups. Payments happen in your UPI app; record them in FairSplit after they are complete.
          </p>
        </section>
      )}

      {tab === 'security' && (
        <>
          <section className="card">
            <div className="card__head">
              <div><h3>Two-factor authentication</h3><p>Protect your account with an authenticator app plus one-time recovery codes.</p></div>
              <span className="chip chip--soft">{security?.enabled ? 'Enabled' : 'Not enabled'}</span>
            </div>

            {recoveryCodes.length > 0 ? (
              <div className="form">
                <div className="invite-notice">Save these recovery codes somewhere safe. Each code can be used once.</div>
                <div className="recovery-grid">
                  {recoveryCodes.map((code) => <code key={code}>{code}</code>)}
                </div>
                <div className="form-actions">
                  <button type="button" className="button button--ghost" onClick={() => copy(recoveryCodes.join('\n'), 'Recovery codes copied')}><Copy size={15} /> Copy all</button>
                  <button type="button" className="button button--primary" onClick={() => setRecoveryCodes([])}>I saved them</button>
                </div>
              </div>
            ) : security?.enabled ? (
              <div className="form">
                <p className="hint"><ShieldCheck size={14} /> Enabled {security.enabled_at ? `on ${dateLabel(security.enabled_at.slice(0, 10))}` : ''} · {security.recovery_codes_remaining} recovery code{security.recovery_codes_remaining === 1 ? '' : 's'} remaining.</p>
                <form className="inline-form" onSubmit={disableTwoFactor}>
                  <label className="field"><span>Password</span><input type="password" value={disablePassword} onChange={(event) => setDisablePassword(event.target.value)} required /></label>
                  <label className="field"><span>Authenticator or recovery code</span><input value={disableCode} onChange={(event) => setDisableCode(event.target.value)} placeholder="123456" inputMode="numeric" required /></label>
                  <button type="submit" className="button button--ghost" disabled={busy}>Disable 2FA</button>
                  <button type="button" className="button button--ghost" disabled={busy} onClick={regenerateRecoveryCodes}>New recovery codes</button>
                </form>
              </div>
            ) : twoFactorSetup ? (
              <form className="form" onSubmit={enableTwoFactor}>
                <div className="invite-notice">
                  Add this secret to your authenticator app, then enter the current 6-digit code.
                </div>
                <label className="field"><span>Setup secret</span><input value={twoFactorSetup.secret} readOnly onFocus={(event) => event.target.select()} /></label>
                <div className="inline-actions">
                  <button type="button" className="button button--tiny button--ghost" onClick={() => copy(twoFactorSetup.secret, 'Setup secret copied')}><Copy size={14} /> Copy secret</button>
                  <button type="button" className="button button--tiny button--ghost" onClick={() => copy(twoFactorSetup.otpauth_url, 'Authenticator link copied')}><Copy size={14} /> Copy authenticator link</button>
                </div>
                <label className="field"><span>Code from your app</span><input value={enableCode} onChange={(event) => setEnableCode(event.target.value)} placeholder="123456" inputMode="numeric" maxLength={6} required autoFocus /></label>
                <div className="form-actions">
                  <button type="button" className="button button--ghost" onClick={() => setTwoFactorSetup(null)}>Cancel</button>
                  <button type="submit" className="button button--primary" disabled={busy}>Enable 2FA</button>
                </div>
              </form>
            ) : (
              <div className="form">
                <p className="muted">Use any TOTP authenticator app. You will also get single-use recovery codes.</p>
                <button type="button" className="button button--primary" disabled={busy || Boolean(security?.enabled)} onClick={startTwoFactor}>
                  <ShieldCheck size={16} /> Set up two-factor authentication
                </button>
              </div>
            )}
          </section>
        </>
      )}

      {tab === 'audit' && (
        <section className="card">
          <div className="card__head"><div><h3>Audit log</h3><p>An append-only record of important workspace actions.</p></div><History size={18} className="muted" /></div>
          {audit.length ? (
            <div className="audit-list">
              {audit.map((event) => (
                <div className="audit-row" key={event.id}>
                  <span className="audit-row__icon"><History size={15} /></span>
                  <div><strong>{event.action.replace(/\./g, ' ')}</strong><small>{event.actor_name || 'System'} · {event.target_type} #{event.target_id || '—'}</small></div>
                  <time>{dateLabel(event.created_at?.slice(0, 10))}</time>
                </div>
              ))}
            </div>
          ) : <div className="empty-state empty-state--small">No audit events for this workspace yet.</div>}
        </section>
      )}

      {tab === 'notifications' && (
        <>
        <section className="card">
          <div className="card__head"><div><h3>Browser push</h3><p>Receive alerts when FairSplit is closed or in the background.</p></div><Bell size={18} /></div>
          {!pushSupported() ? (
            <p className="hint">Push notifications are not supported by this browser or app installation.</p>
          ) : pushConfigLoading ? (
            <p className="hint">Checking push notification availability…</p>
          ) : !pushConfigured ? (
            <p className="hint">Push notifications are unavailable because this server has not been configured for Web Push. Contact the site administrator.</p>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
              <div>
                <strong>{pushEnabled ? 'Push notifications are on' : 'Push notifications are off'}</strong>
                <p className="hint" style={{ marginTop: 5 }}>Uses this browser profile on this device.</p>
              </div>
              <button type="button" className={pushEnabled ? 'button button--ghost' : 'button button--primary'} disabled={pushBusy} onClick={togglePushNotifications}>
                {pushBusy ? 'Updating…' : pushEnabled ? 'Disable' : 'Enable'}
              </button>
            </div>
          )}
        </section>
        <section className="card">
          <div className="card__head"><div><h3>Notifications</h3><p>In-app alerts from group activity.</p></div><button type="button" className="button button--tiny button--ghost" onClick={markAllRead}><Check size={14} /> Mark all read</button></div>
          {notifications.length ? (
            <div className="audit-list">
              {notifications.map((item) => {
                const data = typeof item.data === 'string' ? JSON.parse(item.data) : item.data;
                const groupId = item.type === 'expense_comment_mention' ? Number(data?.group_id) : null;
                return (
                  <div className={item.read_at ? 'audit-row' : 'audit-row audit-row--unread'} key={item.id}>
                    <span className="audit-row__icon"><Bell size={15} /></span>
                    <div><strong>{item.title}</strong><small>{item.body}</small></div>
                    {Number.isInteger(groupId) && groupId > 0 && <Link className="button button--tiny button--ghost" to={`/groups/${groupId}`}>Open group</Link>}
                    {!item.read_at && <button type="button" className="button button--tiny button--ghost" onClick={() => markRead(item.id)}>Mark read</button>}
                  </div>
                );
              })}
            </div>
          ) : <div className="empty-state empty-state--small">You're all caught up. 🎉</div>}
          <p className="hint" style={{ marginTop: 16 }}><ArrowRight size={13} /> Notifications also create rows in the outbox for delivery and weekly digests.</p>
        </section>
        </>
      )}
    </div>
  );
}
