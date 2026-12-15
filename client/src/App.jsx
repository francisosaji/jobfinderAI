import React, { useEffect, useState } from 'react';
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { Link } from 'react-router-dom';
import Header from './components/Header.jsx';
import BrandLogo from './lib/logo.jsx';
import Home from './pages/Home.jsx';
import Demo from './pages/Demo.jsx';
import HowItWorks from './pages/HowItWorks.jsx';
import Login from './pages/Login.jsx';
import Signup from './pages/Signup.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import ResetPassword from './pages/ResetPassword.jsx';
import VerifyEmail from './pages/VerifyEmail.jsx';
import Chat from './components/Chat.jsx';
import { useLocation } from 'react-router-dom';

function GuestChat() {
  const navigate = useNavigate();
  const location = useLocation();
  return <div className="container"><Chat guestQuery={location.state?.guestQuery} onSelectTab={() => navigate('/signup')} /></div>;
}

import Dashboard from './pages/Dashboard.jsx';
import Pricing from './pages/Pricing.jsx';
import About from './pages/About.jsx';
import Privacy from './pages/Privacy.jsx';
import Terms from './pages/Terms.jsx';
import NotFound from './pages/NotFound.jsx';
import JobsLanding from './pages/JobsLanding.jsx';
import { api, getToken, setToken } from './lib/api.js';

export const AuthContext = React.createContext(null);

const CACHED_USER_KEY = 'jobfinda_user';

function loadCachedUser() {
  try {
    return JSON.parse(localStorage.getItem(CACHED_USER_KEY) || 'null');
  } catch {
    return null;
  }
}

// Muse footer: small and centred — J logo + "Jobfinda AI" and a "How it
// works" link only. No long paragraph, no copyright line.
function Footer() {
  return (
    <footer className="footer">
      <div className="container footer-inner">
        <span className="footer-brand"><BrandLogo size={26} showWordmark={false} /> <strong>Jobfinda AI</strong></span>
        <Link to="/how-it-works">How it works</Link>
        <Link to="/pricing">Pricing</Link>
        <Link to="/privacy">Privacy</Link>
        <Link to="/terms">Terms</Link>
      </div>
    </footer>
  );
}

export default function App() {
  const [user, setUser] = useState(() => (getToken() ? loadCachedUser() : null));
  const [authChecked, setAuthChecked] = useState(false);
  const navigate = useNavigate();

  // Resilient session restore.
  //
  // The 1-minute logout (2026-12-12): after login the user stayed signed in
  // until the page remounted (~1 min in, in the embedded webview), then App
  // called api.me() — which pointed at a nonexistent /api/me endpoint, so it
  // always failed — and user stayed null, so /dashboard redirected to /login.
  // Two fixes: (1) api.me() now calls the real /api/auth/me endpoint, and
  // (2) restore is optimistic + retried: the last known user is shown from
  // localStorage immediately, /me is retried on transient failure, and the
  // session is only cleared when the server explicitly says it is invalid or
  // expired (401 "invalid or expired session" / "account unavailable") or the
  // token is gone. A network blip, a 429 or a server restart never logs
  // anyone out. Only 12h of inactivity or explicit Log out ends a session.
  useEffect(() => {
    if (!getToken()) {
      setAuthChecked(true);
      return;
    }
    let cancelled = false;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const restore = async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const data = await api.me();
          if (cancelled) return;
          const fresh = data.user || data;
          setUser(fresh);
          try { localStorage.setItem(CACHED_USER_KEY, JSON.stringify(fresh)); } catch { /* ignore */ }
          setAuthChecked(true);
          return;
        } catch (err) {
          if (cancelled) return;
          const gone = err && err.status === 401 &&
            /invalid or expired session|account unavailable|invalid credentials/i.test(err.message || '');
          if (gone) {
            // The server explicitly ended this session — clear it and stick.
            setToken(null);
            try { localStorage.removeItem(CACHED_USER_KEY); } catch { /* ignore */ }
            setUser(null);
            setAuthChecked(true);
            return;
          }
          // Transient failure (network, 429, 5xx, server restarting): keep
          // the cached user visible and retry. Never drop to login for this.
          if (attempt < 2) await sleep(1500 * (attempt + 1));
        }
      }
      // Still no answer from the server, but the token is not known-bad:
      // stay signed in with the cached user. The next navigation / refresh
      // will verify again.
      setAuthChecked(true);
    };
    restore();
    return () => { cancelled = true; };
  }, []);

  const handleAuth = (data) => {
    if (data?.token) setToken(data.token);
    if (data?.user) {
      setUser(data.user);
      try { localStorage.setItem(CACHED_USER_KEY, JSON.stringify(data.user)); } catch { /* ignore */ }
    }
  };

  const handleLogout = async () => {
    try { await api.logout(); } catch { /* ignore */ }
    setToken(null);
    try { localStorage.removeItem(CACHED_USER_KEY); } catch { /* ignore */ }
    setUser(null);
    navigate('/');
  };

  if (!authChecked) return <div className="container" style={{ padding: 40 }}>Loading Jobfinda AI…</div>;

  return (
    <AuthContext.Provider value={{ user, setUser, handleAuth, handleLogout }}>
      <Header user={user} onLogout={handleLogout} />
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/demo" element={<Demo />} />
          <Route path="/how-it-works" element={<HowItWorks />} />
          <Route path="/pricing" element={<Pricing user={user} />} />
          <Route path="/about" element={<About />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/jobs" element={<JobsLanding />} />
          <Route path="/login" element={user ? <Navigate to="/dashboard" replace /> : <Login onAuth={handleAuth} />} />
          <Route path="/signup" element={user ? <Navigate to="/dashboard" replace /> : <Signup onAuth={handleAuth} />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/chat" element={user ? <Navigate to="/dashboard" replace /> : <GuestChat />} />
          <Route path="/dashboard/*" element={user ? <Dashboard user={user} /> : <Navigate to="/login" replace />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      <Footer />
    </AuthContext.Provider>
  );
}
