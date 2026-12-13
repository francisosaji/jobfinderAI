import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import BrandLogo from '../lib/logo.jsx';

export default function Header({ user, onLogout }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const navigate = useNavigate();

  const close = () => setMenuOpen(false);

  // NOTE: the user's name and email are NEVER shown in this header or in the
  // mobile menu — they appear only in the left sidebar of the dashboard.
  return (
    <header className="site-header">
      <div className="container header-inner">
        <Link to="/" onClick={close} aria-label="Jobfinda AI home" style={{ display: 'inline-flex' }}>
          <BrandLogo size={38} />
        </Link>

        <nav className="header-nav" aria-label="Primary">
          <Link to="/how-it-works">How it works</Link>
          {user ? (
            <>
              <button type="button" className="pill" onClick={() => navigate('/dashboard/credits')} title="Credit balance — top up">
                ⚡ {user.credits ?? 0} credits · Top up
              </button>
              <Link to="/dashboard/settings">Settings</Link>
              <button type="button" onClick={onLogout}>Log out</button>
            </>
          ) : (
            <>
              <Link to="/login" className="btn btn-outline btn-sm">👤 Log in</Link>
              <Link to="/signup" className="btn btn-sm" style={{ color: '#fff' }}>✦ Sign up</Link>
            </>
          )}
        </nav>

        <button
          type="button"
          className="hamburger"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
        >
          {menuOpen ? '✕' : '☰'}
        </button>
      </div>

      <nav className={`mobile-menu ${menuOpen ? 'open' : ''}`} aria-label="Mobile">
        <Link to="/how-it-works" onClick={close}>How it works</Link>
        {user ? (
          <>
            <button type="button" onClick={() => { close(); navigate('/dashboard/credits'); }}>
              ⚡ {user.credits ?? 0} credits · Top up
            </button>
            <Link to="/dashboard/settings" onClick={close}>Settings</Link>
            <button type="button" onClick={() => { close(); onLogout(); }}>Log out</button>
          </>
        ) : (
          <>
            <Link to="/login" className="btn btn-outline btn-sm" onClick={close}>👤 Log in</Link>
            <Link to="/signup" className="btn btn-sm" onClick={close}>✦ Sign up</Link>
          </>
        )}
      </nav>
    </header>
  );
}
