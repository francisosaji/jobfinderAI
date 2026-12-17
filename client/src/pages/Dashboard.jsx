import React, { useLayoutEffect, useContext, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import Sidebar, { DASH_TABS, ICONS } from '../components/Sidebar.jsx';
import Chat from '../components/Chat.jsx';
import Jobs from '../components/Jobs.jsx';
import Resume from '../components/Resume.jsx';
import Applications from '../components/Applications.jsx';
import Credits from '../components/Credits.jsx';
import Automation from '../components/Automation.jsx';
import Settings from '../components/Settings.jsx';
import SavedJobs from '../components/SavedJobs.jsx';
import Notifications from '../components/Notifications.jsx';
import NotFound from './NotFound.jsx';
import { AuthContext } from '../App.jsx';
import { api } from '../lib/api.js';

// Muse tab order: Agent, Jobs, Resume studio, Job History,
// Automation / Schedule, Credits, Settings. Counts are dynamic from the
// live account — never hard-coded.
const TABS = {
  agent: Chat,
  jobs: Jobs,
  resume: Resume,
  history: Applications,
  automation: Automation,
  credits: Credits,
  settings: Settings,
  saved: SavedJobs,
  notifications: Notifications,
  admin: Settings,
};

const PATH_TAB = {
  '': 'agent',
  agent: 'agent',
  jobs: 'jobs',
  resume: 'resume',
  history: 'history',
  applications: 'history',
  automation: 'automation',
  credits: 'credits',
  settings: 'settings',
  saved: 'saved',
  notifications: 'notifications',
  admin: 'admin',
};

function scheduleStatus(list) {
  const active = [...new Set(list.filter(s => s.status === 'active').map(s => s.mode))];
  if (active.includes('auto') && active.includes('smart')) return 'Auto + Smart';
  if (active.includes('smart')) return 'Smart Apply';
  if (active.includes('auto')) return 'Auto Apply';
  return active.length ? 'Review First' : '';
}

export default function Dashboard({ user }) {
  const themeKey = 'jobfinda.theme.' + (user?.id ?? 'local');
  const [theme, setTheme] = useState('light');
  useLayoutEffect(() => {
    const root = document.documentElement;
    const apply = value => {
      const next = value === 'dark' ? 'dark' : 'light';
      root.dataset.theme = next;
      setTheme(next);
    };
    try { apply(localStorage.getItem(themeKey)); } catch { apply('light'); }
    const sync = event => {
      if (event.key === themeKey || event.key === null) apply(event.newValue);
    };
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('storage', sync);
      delete root.dataset.theme;
    };
  }, [themeKey]);

  function chooseTheme(next) {
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try { localStorage.setItem(themeKey, next); } catch { /* Session only */ }
  }
  const themePicker = (
    <div className="theme-picker" role="group" aria-label="Dashboard theme">
      {['light', 'dark'].map(value => (
        <button key={value} type="button" aria-pressed={theme === value}
          onClick={() => chooseTheme(value)}>
          <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            {value === 'light' ? <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></> :
              <path d="M21 13A9 9 0 0 1 11 3a8 8 0 0 0 10 10Z"/>}
          </svg>
          {value === 'light' ? 'Light' : 'Dark'}
        </button>
      ))}
    </div>
  );
  const location = useLocation();
  const navigate = useNavigate();
  const [tab, setTab] = useState(() => {
    const seg = location.pathname.replace(/^\/dashboard\/?/, '').split('/')[0];
    if (!seg) return 'agent';
    return PATH_TAB[seg] || 'missing';
  });
  const [liveUser, setLiveUser] = useState(user);
  const [counts, setCounts] = useState({});
  const [banners, setBanners] = useState([]);
  const [verifyDismissed, setVerifyDismissed] = useState(() => {
    try { return sessionStorage.getItem('jobfinda_verify_banner_dismissed') === '1'; } catch { return false; }
  });
  const [verifyNote, setVerifyNote] = useState('');
  const [resending, setResending] = useState(false);
  const { handleLogout, setUser } = useContext(AuthContext);

  // Deep-link support: /dashboard/credits, /dashboard/settings, …
  useEffect(() => {
    const seg = location.pathname.replace(/^\/dashboard\/?/, '').split('/')[0];
    if (!seg) { setTab('agent'); return; }
    setTab(PATH_TAB[seg] || 'missing');
  }, [location.pathname]);

  const refreshUser = async () => {
    try {
      const data = await api.me();
      const fresh = data.user || data;
      setLiveUser(fresh);
      setCounts(old => ({ ...old, credits: fresh.credits ?? old.credits }));
      setUser(fresh);
      try { localStorage.setItem('jobfinda_user', JSON.stringify(fresh)); } catch { /* ignore */ }
    } catch { /* keep current user — a transient /me failure never logs out */ }
  };

  // Dynamic sidebar counts, loaded once per dashboard visit.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const next = {};
      try {
        const jobs = await api.getJobs({ limit: 50 });
        next.jobs = (jobs.jobs || jobs || []).length;
      } catch { /* leave count off */ }
      try {
        const h = await api.getHistory();
        const apps = h.applications || h.history || h || [];
        next.attention = apps.filter(a => !a.archived && ['needs_captcha','needs_live','needs_click','needs_answers','needs_verification','in_review'].includes(a.status)).length;
        next.history = apps.filter(a => !a.archived).length;
      } catch { /* leave count off */ }
      try {
        const a = await api.getAutomation();
        const list = a.automations || a.schedules || a || [];
        next.automationOn = scheduleStatus(list);
      } catch { /* leave count off */ }
      try {
        const c = await api.getCredits();
        if (c.balance != null) next.credits = c.balance;
      } catch { /* leave count off */ }
      if (!cancelled) setCounts(next);
    })();
    return () => { cancelled = true; };
  }, [tab]);

  // "Credits purchased" banners above the active tab (up to 3 unread).
  useEffect(() => {
    api.getNotifications()
      .then((data) => {
        const list = data.notifications || data || [];
        setBanners(list.filter((n) => !n.read_at && (/credit/i.test(`${n.type || ''} ${n.title || ''}`))).slice(0, 3));
      })
      .catch(() => {});
  }, [tab]);

  const dismissBanner = async (n) => {
    setBanners((b) => b.filter((x) => x.id !== n.id));
    try { await api.markNotificationRead(n.id); } catch { /* already dismissed locally */ }
  };

  const dismissVerify = () => {
    setVerifyDismissed(true);
    try { sessionStorage.setItem('jobfinda_verify_banner_dismissed', '1'); } catch { /* ignore */ }
  };

  const resendVerification = async () => {
    setResending(true);
    setVerifyNote('');
    try {
      await api.resendVerification();
      setVerifyNote('Verification email sent. It expires in 24 hours.');
    } catch (err) {
      setVerifyNote(err.message || 'Could not resend the verification email.');
    } finally {
      setResending(false);
    }
  };

  const selectTab = (next) => {
    setTab(next);
    navigate(`/dashboard/${next === 'agent' ? '' : next}`, { replace: true });
  };

  const TabComponent = TABS[tab] || Chat;
  const balance = liveUser?.credits ?? 0;

  return (
    <div className="dash">
      <Sidebar themePicker={themePicker} user={liveUser} activeTab={tab} onSelect={selectTab} counts={{ ...counts, credits: counts.credits ?? balance }} />
      <div className="dash-main">
        {themePicker}
        {tab === 'agent' && <section className="agent-overview" aria-label="Your job search">
          <button onClick={() => selectTab('jobs')}><strong>{counts.jobs ?? '…'}</strong>Job matches</button>
          <button onClick={() => selectTab('history')}><strong>{counts.attention ?? '…'}</strong>Review in history</button>
          <button onClick={() => selectTab('automation')}><strong>{counts.automationOn || 'Set up'}</strong>Schedule</button>
          <button onClick={() => selectTab('credits')}><strong>{Number(counts.credits ?? balance).toLocaleString()}</strong>Buy credits</button>
        </section>}
        {liveUser?.emailVerified === false && !verifyDismissed && (
          <div className="verify-banner" role="status">
            <div>
              <strong>Verify your email</strong>
              <p className="small">You can browse now. Verify before you submit applications or buy credits. Check your inbox for the link or 6-digit code (they expire in 24 hours).</p>
              {verifyNote ? <p className="small" style={{ marginTop: 6 }}>{verifyNote}</p> : null}
            </div>
            <div className="banner-actions">
              <button type="button" className="btn btn-sm" onClick={resendVerification} disabled={resending}>{resending ? 'Sending…' : 'Resend'}</button>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate('/verify-email')}>Enter code</button>
              <button type="button" className="btn-ghost btn-sm" onClick={dismissVerify}>Dismiss</button>
            </div>
          </div>
        )}
        {balance < 5 && (
          <div className="low-balance" role="alert">
            <strong>Your balance is {balance} credits</strong> — too low for a job application form (5 credits). Buy more credits to keep applying.
            <button type="button" className="btn btn-sm" onClick={() => selectTab('credits')}>Top up credits</button>
          </div>
        )}
        {banners.map((n) => (
          <div key={n.id} className="purchase-banner" role="status">
            <div>
              <strong>{n.title || 'Credits purchased'}</strong>
              {n.body ? <p className="small" style={{ margin: '2px 0 0' }}>{n.body}</p> : null}
            </div>
            <div className="banner-actions">
              <button type="button" className="btn btn-outline btn-sm" onClick={() => selectTab('credits')}>View in Credits</button>
              <button type="button" className="btn-ghost btn-sm" onClick={() => dismissBanner(n)}>Dismiss</button>
            </div>
          </div>
        ))}
        {tab === 'missing' ? <NotFound /> : (
        <TabComponent
          user={liveUser}
          onApplied={refreshUser}
          refreshUser={refreshUser}
          onSchedulesChange={list => setCounts(old => ({ ...old, automationOn: scheduleStatus(list) }))}
          onHistoryChange={apps => setCounts(old => ({ ...old,
            history: apps.filter(a => !a.archived).length,
            attention: apps.filter(a => !a.archived && a.status !== 'submitted').length
          }))}
          onLogout={handleLogout}
          onSelectTab={selectTab}
          mode={tab === 'admin' ? 'admin' : 'account'}
          guestQuery={location.state?.guestQuery}
        />
        )}
      </div>
      {/* Mobile bottom tab bar — replaces the sidebar below lg. */}
      <nav className="mobile-tabs" aria-label="Dashboard">
        {DASH_TABS.concat(['admin','super_admin'].includes(liveUser?.role) ? [{ id: 'admin', short: 'Admin' }] : []).map((t) => (
          <button
            key={t.id}
            type="button"
            className={tab === t.id ? 'active' : ''}
            onClick={() => selectTab(t.id)}
            aria-current={tab === t.id ? 'page' : undefined}
          >
            <span className="tab-icon" aria-hidden="true">{ICONS[t.id]}</span>
            {t.short}
          </button>
        ))}
      </nav>
    </div>
  );
}
