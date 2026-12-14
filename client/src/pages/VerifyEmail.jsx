import React, { useContext, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { ArrowLeftIcon } from '../lib/icons.jsx';
import { AuthContext } from '../App.jsx';

// Confirm the address from the signup email: a one-click link (?token=)
// or the 6-digit code. Both expire in 24 hours.
export default function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const [token] = useState(() => searchParams.get('token') || '');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const auth = useContext(AuthContext);

  const finish = (data) => {
    setDone(true);
    setError('');
    if (data?.user && auth?.setUser) {
      auth.setUser(data.user);
      try { localStorage.setItem('jobfinda_user', JSON.stringify(data.user)); } catch { /* ignore */ }
    }
  };

  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    setBusy(true);
    api.verifyEmail({ token })
      .then((data) => { if (!cancelled) finish(data); })
      .catch((err) => { if (!cancelled) setError(err.message || 'That verification link is invalid or has expired.'); })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [token]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await api.verifyEmail({ email: email.trim(), code: code.trim() });
      finish(data);
    } catch (err) {
      setError(err.message || 'That verification code is invalid or has expired.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <Link to="/" className="back-link"><ArrowLeftIcon size={14} /> Back to home</Link>
      <div className="card">
        <h1>Verify your email</h1>
        {done ? (
          <div className="success" role="status">
            Your email is verified. You can submit applications and buy credits.
            <div style={{ marginTop: 12 }}>
              <button type="button" className="btn btn-sm" onClick={() => navigate('/dashboard')}>Go to dashboard</button>
            </div>
          </div>
        ) : (
          <>
            <p className="muted">
              {token && !error
                ? 'Confirming the link from your email…'
                : 'Enter the 6-digit code from your verification email. It expires in 24 hours.'}
            </p>
            {error && <div className="error" role="alert">{error}</div>}
            {(error || !token) && (
            <form onSubmit={submit}>
              <div className="field">
                <label htmlFor="verify-email">Email</label>
                <input id="verify-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required={!token} autoComplete="email" placeholder="you@example.com" />
              </div>
              <div className="field">
                <label htmlFor="verify-code">6-digit code</label>
                <input id="verify-code" type="text" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required minLength={6} maxLength={6} autoComplete="one-time-code" placeholder="123456" />
              </div>
              <button type="submit" className="btn btn-block" disabled={busy}>{busy ? 'Checking…' : 'Verify email'}</button>
            </form>
            )}
          </>
        )}
        <div className="auth-links">
          <Link to="/login">Log in</Link>
          <span>Need a new code? Open your dashboard and choose Resend.</span>
        </div>
      </div>
    </div>
  );
}
