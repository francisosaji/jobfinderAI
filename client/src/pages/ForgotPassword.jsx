import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { ArrowLeftIcon } from '../lib/icons.jsx';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api.forgot(email);
      setSent(true);
    } catch (err) {
      setError(err.message || 'Could not send the reset email. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <Link to="/" className="back-link"><ArrowLeftIcon size={14} /> Back to home</Link>
      <div className="card">
        <h1>Forgot password</h1>
        <p className="muted">Enter the email you signed up with and we&apos;ll email you a 6-digit reset code (valid 15 minutes).</p>
        {sent ? (
          <div className="success" role="status">
            If an account exists for <strong>{email}</strong>, a 6-digit reset code is on its way.
            Check your inbox (and spam folder), then enter the code on the reset page.
            <div style={{ marginTop: 12 }}>
              <Link to="/reset-password" className="btn btn-sm">Enter your reset code</Link>
            </div>
          </div>
        ) : (
          <>
            {error && <div className="error" role="alert">{error}</div>}
            <form onSubmit={submit}>
              <div className="field">
                <label htmlFor="forgot-email">Email</label>
                <input id="forgot-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="you@example.com" />
              </div>
              <button type="submit" className="btn btn-block" disabled={busy}>{busy ? 'Sending…' : 'Send reset code'}</button>
            </form>
          </>
        )}
        <div className="auth-links">
          <Link to="/login">Back to Log in</Link>
          <span>New here? <Link to="/signup">Sign up</Link></span>
        </div>
      </div>
    </div>
  );
}
