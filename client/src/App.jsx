import React, { useEffect, useState } from 'react';
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import Header from './components/Header.jsx';
import Home from './pages/Home.jsx';
import Demo from './pages/Demo.jsx';
import HowItWorks from './pages/HowItWorks.jsx';
import Login from './pages/Login.jsx';
import Signup from './pages/Signup.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import Dashboard from './pages/Dashboard.jsx';
import { api, getToken, setToken } from './lib/api.js';

export const AuthContext = React.createContext(null);

function Footer() {
  return (
    <footer className="footer">
      <div className="container">
        <p>
          Jobfinda AI chats with you, tailors your resume, scouts every major job board and
          applies live while you watch. You get 15 free credits when you sign up — each job
          application uses 5 credits.
        </p>
        <p className="small">© {new Date().getFullYear()} Jobfinda AI. All rights reserved.</p>
      </div>
    </footer>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const navigate = useNavigate();

  // Restore the session silently if a token exists. A single rejected token
  // never forces a logout here — the user stays signed in until they choose
  // Log out or the server says the session is gone.
  useEffect(() => {
    if (!getToken()) {
      setAuthChecked(true);
      return;
    }
    api.me()
      .then((data) => setUser(data.user || data))
      .catch(() => { /* keep guest state; do not force logout */ })
      .finally(() => setAuthChecked(true));
  }, []);

  const handleAuth = (data) => {
    if (data?.token) setToken(data.token);
    if (data?.user) setUser(data.user);
  };

  const handleLogout = async () => {
    try { await api.logout(); } catch { /* ignore */ }
    setToken(null);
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
          <Route path="/login" element={user ? <Navigate to="/dashboard" replace /> : <Login onAuth={handleAuth} />} />
          <Route path="/signup" element={user ? <Navigate to="/dashboard" replace /> : <Signup onAuth={handleAuth} />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/dashboard/*" element={user ? <Dashboard user={user} /> : <Navigate to="/login" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <Footer />
    </AuthContext.Provider>
  );
}
