import React from 'react';
import BrandLogo from '../lib/logo.jsx';

// Muse v34 sidebar: sticky left column (248px), "Jobfinda AI" with logo at
// top, seven tab buttons with icons, active tab in a blue tint with a blue
// dot. Below the tabs, the user card — initial avatar, name, email, large
// credit balance, "5 credits per job application form", full-width blue
// "Top up credits" button. The sidebar is the ONLY place name/email show.
const ICONS = {
  agent: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
  ),
  jobs: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
  ),
  resume: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></svg>
  ),
  history: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><polyline points="12 7 12 12 15 15" /></svg>
  ),
  automation: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg>
  ),
  credits: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><line x1="12" y1="6" x2="12" y2="12" /><line x1="12" y1="12" x2="16" y2="14" /></svg>
  ),
  settings: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
  ),
};

// Tab order and labels are Muse's, with dynamic counts from the live account.
export const DASH_TABS = [
  { id: 'agent', label: 'Agent', short: 'Agent' },
  { id: 'jobs', label: 'Jobs', short: 'Jobs' },
  { id: 'resume', label: 'Resume studio', short: 'Resume' },
  { id: 'history', label: 'Job History', short: 'History' },
  { id: 'automation', label: 'Automation / Schedule', short: 'Auto' },
  { id: 'credits', label: 'Credits', short: 'Credits' },
  { id: 'settings', label: 'Settings', short: 'Settings' },
];

export default function Sidebar({ user, activeTab, onSelect, counts = {} }) {
  const isSuperAdmin = user?.role === 'super_admin';
  const initial = (user?.name || user?.email || 'J').trim().charAt(0).toUpperCase();
  const labelFor = (tab) => {
    let label = tab.label;
    if (tab.id === 'jobs' && counts.jobs != null) label = `Jobs (${counts.jobs})`;
    if (tab.id === 'history' && counts.history != null) label = `Job History (${counts.history})`;
    if (tab.id === 'automation' && counts.automationOn) label = 'Automation · On';
    if (tab.id === 'credits' && counts.credits != null) label = `Credits (${Number(counts.credits).toLocaleString()})`;
    if (tab.id === 'settings' && isSuperAdmin) label = 'Settings · Super Admin';
    return label;
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <BrandLogo size={34} showTagline={false} />
        <strong>Jobfinda AI</strong>
      </div>
      <nav aria-label="Dashboard">
        {DASH_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={activeTab === tab.id ? 'active' : ''}
            onClick={() => onSelect(tab.id)}
            aria-current={activeTab === tab.id ? 'page' : undefined}
          >
            <span className="tab-icon" aria-hidden="true">{ICONS[tab.id]}</span>
            <span className="tab-label">{labelFor(tab)}</span>
            {activeTab === tab.id && <span className="tab-dot" aria-hidden="true" />}
          </button>
        ))}
      </nav>
      <div className="sidebar-user">
        <div className="sidebar-avatar" aria-hidden="true">{initial}</div>
        <strong>{user?.name || 'Job seeker'}</strong>
        <span>{user?.email || ''}</span>
        <div className="credits-line">⚡ {Number(user?.credits ?? 0).toLocaleString()} credits</div>
        <p className="small muted" style={{ margin: '4px 0 10px' }}>5 credits per job application form</p>
        <button type="button" className="btn btn-block btn-sm" onClick={() => onSelect('credits')}>
          Top up credits
        </button>
      </div>
    </aside>
  );
}
