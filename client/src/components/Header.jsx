import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import BrandLogo from '../lib/logo.jsx';
import { BoltIcon, CloseIcon, GearIcon, LogInIcon, LogOutIcon, MenuIcon, UserPlusIcon } from '../lib/icons.jsx';

// Header (Muse v34): "Jobfinda AI" with the tagline "Your AI agent for job
// applications" underneath. Log in is PLAIN TEXT with an arrow icon — never
// an outlined blue button. Sign up is solid blue with a user-plus icon.
// Both icons are present on desktop and in the mobile menu.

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
                <BoltIcon /> {user.credits ?? 0} credits · Top up
              </button>
              <button
                type="button"
                aria-label={user.role === 'super_admin' ? 'Settings — Super Admin' : 'Settings'}
                onClick={() => navigate('/dashboard/settings')}
              >
                <GearIcon /> Settings{user.role === 'super_admin' ? ' · Super Admin' : ''}
              </button>
              <button type="button" onClick={onLogout}><LogOutIcon /> Log out</button>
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
          {menuOpen ? <CloseIcon /> : <MenuIcon />}
        </button>
      </div>

      <nav className={`mobile-menu ${menuOpen ? 'open' : ''}`} aria-label="Mobile">
        <Link to="/how-it-works" onClick={close}>How it works</Link>
        {user ? (
          <>
            <button type="button" onClick={() => { close(); navigate('/dashboard/credits'); }}>
              <BoltIcon /> {user.credits ?? 0} credits · Top up
            </button>
            <button type="button" onClick={() => { close(); navigate('/dashboard/settings'); }}>
              <GearIcon /> Settings{user.role === 'super_admin' ? ' · Super Admin' : ''}
            </button>
            <button type="button" onClick={() => { close(); onLogout(); }}><LogOutIcon /> Log out</button>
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
