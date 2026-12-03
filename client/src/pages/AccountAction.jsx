import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';

export default function AccountAction({ mode }) {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setMessage('');
    if (mode === 'reset' && password !== confirm) {
      setError('Passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'verify') {
        await api('/auth/verify-email', { method: 'POST', body: { token } });
        setMessage('Email verified. You can now sign in.');
      } else if (mode === 'forgot') {
        const result = await api('/auth/forgot-password', { method: 'POST', body: { email } });
        setMessage(result.message);
      } else if (mode === 'resend') {
        const result = await api('/auth/resend-verification', { method: 'POST', body: { email } });
        setMessage(result.message);
      } else {
        await api('/auth/reset-password', { method: 'POST', body: { token, password } });
        setMessage('Password updated. Please sign in with your new password.');
      }
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  const title = mode === 'verify'
    ? 'Verify your email'
    : mode === 'forgot'
      ? 'Reset your password'
      : mode === 'resend'
        ? 'Resend verification email'
        : 'Choose a new password';
  const description = mode === 'verify'
    ? 'Confirm your email address to activate your account.'
    : mode === 'forgot'
      ? 'Enter your email and we’ll send a reset link if an account exists.'
      : mode === 'resend'
        ? 'Enter your email and we’ll send a verification link if your account needs one.'
        : 'Use a new password with at least 8 characters.';

  return (
    <div className="auth-page">
      <section className="auth-form-panel">
        <div className="auth-card">
          <span className="eyebrow">FairSplit account</span>
          <h2>{title}</h2>
          <p className="muted">{description}</p>
          {!message && (
            <form onSubmit={submit} className="form">
              {(mode === 'forgot' || mode === 'resend') && (
                <label className="field">
                  <span>Email address</span>
                  <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required autoComplete="email" />
                </label>
              )}
              {mode === 'reset' && (
                <>
                  <label className="field">
                    <span>New password</span>
                    <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} maxLength={128} required autoComplete="new-password" />
                  </label>
                  <label className="field">
                    <span>Confirm new password</span>
                    <input type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} minLength={8} maxLength={128} required autoComplete="new-password" />
                  </label>
                </>
              )}
              {error && <div className="form-error" role="alert">{error}</div>}
              <button type="submit" className="button button--primary button--full" disabled={busy || (mode !== 'forgot' && mode !== 'resend' && !token)}>
                {busy ? 'One moment…' : mode === 'verify' ? 'Verify email' : mode === 'forgot' ? 'Send reset link' : mode === 'resend' ? 'Send verification link' : 'Update password'}
              </button>
            </form>
          )}
          {message && <div className="invite-notice" role="status">{message}</div>}
          <p className="auth-switch"><Link to="/login">Back to sign in</Link></p>
        </div>
      </section>
    </div>
  );
}
