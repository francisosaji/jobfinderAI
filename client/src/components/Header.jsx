import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import BrandLogo from '../lib/logo.jsx';

// Header (Muse v34): "Jobfinda AI" with the tagline "Your AI agent for job
// applications" underneath. Log in is PLAIN TEXT with an arrow icon — never
// an outlined blue button. Sign up is solid blue with a user-plus icon.
// Both icons are present on desktop and in the mobile menu.
const LogInIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
    <polyline points="10 17 15 12 10 7" />
    <line x1="15" y1="12" x2="3" y2="12" />
  </svg>
);

const UserPlusIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <line x1="19" y1="8" x2="19" y2="14" />
    <line x1="22" y1="11" x2="16" y2="11" />
  </svg>
);

export default function Header({ user, onLogout }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const navigate = useNavigate();

  const close = () => setMenuOpen(false);

  // NOTE: the user's name and email are NEVER shown in this header or in the
  // mobile menu — they appear only in the left sidebar of the dashboard.
  return (
    <header className="site-header">
      <div className="container header-inner">
        <Link to="/" onClick={close} aria-label="Jobfinda AI home" style={{ display: 'inline-flex', textDecoration: 'none' }}>
          <BrandLogo size={38} showTagline />
        </Link>

        <nav className="header-nav" aria-label="Primary">
          <Link to="/how-it-works">How it works</Link>
          {user ? (
            <>
              <button type="button" className="pill" onClick={() => navigate('/dashboard/credits')} title="Credit balance — top up">
                ⚡ {user.credits ?? 0} credits · Top up
              </button>
              <button
                type="button"
                aria-label={user.role === 'super_admin' ? 'Settings — Super Admin' : 'Settings'}
                onClick={() => navigate('/dashboard/settings')}
              >
                Settings{user.role === 'super_admin' ? ' · Super Admin' : ''}
              </button>
              <button type="button" onClick={onLogout}>Log out</button>
            </>
          ) : (
            <>
              <Link to="/login" className="login-link"><LogInIcon /> Log in</Link>
              <Link to="/signup" className="btn btn-sm"><UserPlusIcon /> Sign up</Link>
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
            <button type="button" onClick={() => { close(); navigate('/dashboard/settings'); }}>
              Settings{user.role === 'super_admin' ? ' · Super Admin' : ''}
            </button>
            <button type="button" onClick={() => { close(); onLogout(); }}>Log out</button>
          </>
        ) : (
          <>
            <Link to="/login" className="login-link" onClick={close}><LogInIcon /> Log in</Link>
            <Link to="/signup" className="btn btn-sm" onClick={close}><UserPlusIcon /> Sign up</Link>
          </>
        )}
      </nav>
    </header>
  );
}
