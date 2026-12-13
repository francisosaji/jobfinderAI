import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { ArrowLeftIcon, EyeIcon, EyeOffIcon } from '../lib/icons.jsx';

// Reset password — the page the forgot-password flow was missing: the user
// receives a 6-digit code by email (valid 15 minutes) and enters it here
// with a new password. Separate page, like login/signup/forgot-password.
export default function ResetPassword() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (password !== confirmPassword) {
      setError('Passwords do not match. Please re-enter them.');
      return;
    }
    setBusy(true);
    try {
      await api.reset({ email, code: code.trim(), newPassword: password });
      navigate('/login');
    } catch (err) {
      setError(err.message || 'Reset failed. Check the code and try again — codes expire after 15 minutes.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <Link to="/" className="back-link"><ArrowLeftIcon size={14} /> Back to home</Link>
      <div className="card">
        <h1>Reset password</h1>
        <p className="muted">Enter the 6-digit code emailed to you, then choose a new password.</p>
        {error && <div className="error" role="alert">{error}</div>}
        <form onSubmit={submit}>
          <div className="field">
            <label htmlFor="reset-email">Email</label>
            <input id="reset-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="you@example.com" />
          </div>
          <div className="field">
            <label htmlFor="reset-code">6-digit reset code</label>
            <input id="reset-code" type="text" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required minLength={6} maxLength={6} autoComplete="one-time-code" placeholder="123456" />
          </div>
          <div className="field">
            <label htmlFor="reset-password">New password</label>
            <div className="password-wrap">
              <input
                id="reset-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
                placeholder="At least 8 characters"
              />
              <button type="button" className="eye-btn" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword((v) => !v)}>
                {showPassword ? <EyeOffIcon /> : <EyeIcon />}
              </button>
            </div>
          </div>
          <div className="field">
            <label htmlFor="reset-password-confirm">Confirm new password</label>
            <div className="password-wrap">
              <input
                id="reset-password-confirm"
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
                placeholder="Re-enter your new password"
              />
            </div>
          </div>
          <button type="submit" className="btn btn-block" disabled={busy}>{busy ? 'Resetting…' : 'Reset password'}</button>
        </form>
        <div className="auth-links">
          <Link to="/forgot-password">Resend the code</Link>
          <span>Remembered it? <Link to="/login">Log in</Link></span>
        </div>
      </div>
    </div>
  );
}
