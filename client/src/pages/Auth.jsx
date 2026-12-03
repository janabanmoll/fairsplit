import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck, Sparkles, UserRound, Wallet } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { api, setWorkspaceId } from '../lib/api.js';
import { useToast } from '../context/ToastContext.jsx';

export default function Auth({ mode }) {
  const isLogin = mode === 'login';
  const { login, register } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const inviteToken = new URLSearchParams(location.search).get('invite');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [totp, setTotp] = useState('');
  const [needsTotp, setNeedsTotp] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (!isLogin && password !== confirm) return setError('Passwords do not match.');

    setBusy(true);
    try {
      if (isLogin) {
        await login(email.trim(), password, needsTotp ? totp.trim() : undefined);
      } else {
        const result = await register(name.trim(), email.trim(), password);
        setNotice(result.message || 'Check your email for a verification link.');
        return;
      }

      if (inviteToken) {
        const accepted = await api(`/invitations/${inviteToken}/accept`, { method: 'POST' });
        setWorkspaceId(accepted.workspace.id);
        toast('Workspace invitation accepted');
      } else {
        toast(isLogin ? 'Welcome back!' : 'Your account is ready');
      }
      navigate(location.state?.from?.pathname || '/', { replace: true });
    } catch (requestError) {
      if (requestError.code === 'totp_required') {
        setNeedsTotp(true);
        setNotice('Enter the 6-digit code from your authenticator app, or a recovery code.');
        setError('');
        return;
      }
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <section className="auth-showcase">
        <div className="brand brand--light">
          <span className="brand__mark"><Wallet size={21} /></span>
          <span className="brand__text">Fair<span>Split</span></span>
        </div>
        <div className="auth-showcase__copy">
          <span className="eyebrow eyebrow--light"><Sparkles size={14} /> Shared costs, sorted</span>
          <h1>Split expenses,<br />not friendships.</h1>
          <p>Track what your group spends, see who owes what, and settle up with the fewest payments possible.</p>
          <ul>
            <li><CheckCircle2 size={18} /> Fair splits — equal, exact amounts or percentages</li>
            <li><CheckCircle2 size={18} /> Live balances for every member</li>
            <li><CheckCircle2 size={18} /> Smart settlement suggestions</li>
          </ul>
        </div>
        <div className="showcase-card">
          <span>Goa Trip 2026</span>
          <strong>You are owed ₹30,797.50</strong>
          <div className="showcase-card__row"><i /><i /><i /><small>4 members · 10 expenses</small></div>
        </div>
      </section>

      <section className="auth-form-panel">
        <div className="auth-card">
          <span className="eyebrow">{isLogin ? 'Welcome back' : 'Get started'}</span>
          <h2>{isLogin ? 'Sign in to FairSplit' : 'Create your account'}</h2>
          <p className="muted">{isLogin ? 'Pick up right where you left off.' : 'It takes less than a minute.'}</p>
          {inviteToken && <div className="invite-notice">You’ve been invited to a workspace — sign in to accept it.</div>}
          {notice && <div className="invite-notice" role="status">{notice}</div>}

          <form onSubmit={submit} className="form">
            {!isLogin && (
              <label className="field">
                <span>Your name</span>
                <div className="input-icon"><UserRound size={17} /><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Aarav Mehta" autoFocus /></div>
              </label>
            )}
            <label className="field">
              <span>Email address</span>
              <div className="input-icon"><Mail size={17} /><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" autoFocus={isLogin} required /></div>
            </label>
            <label className="field">
              <span>Password</span>
              <div className="input-icon">
                <LockKeyhole size={17} />
                <input type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 8 characters" required minLength={8} />
                <button type="button" className="input-icon__action" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </label>
            {!isLogin && (
              <label className="field">
                <span>Confirm password</span>
                <div className="input-icon"><LockKeyhole size={17} /><input type={showPassword ? 'text' : 'password'} value={confirm} onChange={(event) => setConfirm(event.target.value)} placeholder="Repeat your password" required /></div>
              </label>
            )}
            {isLogin && needsTotp && (
              <label className="field">
                <span>Authenticator or recovery code</span>
                <div className="input-icon"><ShieldCheck size={17} /><input value={totp} onChange={(event) => setTotp(event.target.value)} placeholder="123456" autoComplete="one-time-code" inputMode="numeric" maxLength={32} autoFocus /></div>
              </label>
            )}
            {error && <div className="form-error">{error}</div>}
            <button type="submit" className="button button--primary button--full" disabled={busy}>
              {busy ? 'One moment…' : isLogin ? 'Sign in' : 'Create account'} <ArrowRight size={17} />
            </button>
          </form>

          {isLogin && (
            <p className="auth-switch">
              <Link to="/forgot-password">Forgot your password?</Link>
            </p>
          )}

          <p className="auth-switch">
            {isLogin ? "Don't have an account? " : 'Already have an account? '}
            <Link to={isLogin ? '/register' : '/login'}>{isLogin ? 'Create one' : 'Sign in'}</Link>
          </p>
        </div>
      </section>
    </div>
  );
}
