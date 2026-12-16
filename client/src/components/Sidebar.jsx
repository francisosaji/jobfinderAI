import React from 'react';
import { BoltIcon, BriefcaseIcon, CalendarIcon, ChatIcon, CoinsIcon, GearIcon, HistoryIcon, SparkleIcon, WalletIcon } from '../lib/icons.jsx';

// Muse v34 sidebar: sticky left column (248px), seven tab buttons with
// icons, active tab in a blue tint with a blue dot. Below the tabs, the user
// card — initial avatar, name, email, large credit balance, "5 credits per
// job application form", full-width blue "Top up credits" button with a
// wallet icon. The sidebar is the ONLY place name/email show.
export const ICONS = {
  agent: <ChatIcon />,
  jobs: <BriefcaseIcon />,
  resume: <SparkleIcon />,
  history: <HistoryIcon />,
  automation: <CalendarIcon />,
  credits: <CoinsIcon />,
  settings: <GearIcon />,
  admin: <BoltIcon />,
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

export default function Sidebar({ themePicker, user, activeTab, onSelect, counts = {} }) {
  const isSuperAdmin = user?.role === 'super_admin';
  const initial = (user?.name || user?.email || 'J').trim().charAt(0).toUpperCase();
  const labelFor = (tab) => {
    let label = tab.label;
    if (tab.id === 'jobs' && counts.jobs != null) label = `Jobs (${counts.jobs})`;
    if (tab.id === 'history' && counts.history != null) label = `Job History (${counts.history})`;
    if (tab.id === 'automation' && counts.automationOn) label = 'Automation · ' + counts.automationOn;
    if (tab.id === 'credits' && counts.credits != null) label = `Credits (${Number(counts.credits).toLocaleString()})`;
    if (tab.id === 'settings' && isSuperAdmin) label = 'Settings · Super Admin';
    return label;
  };

  return (
    <aside className="sidebar">
      {/* No brand block here — the user asked for the sidebar logo AND the
          "Jobfinda AI" text at the top of the sidebar to be removed entirely,
          so the sidebar starts directly with the Agent tab. The header logo
          (top bar) is untouched. */}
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
        {(user?.role === 'admin' || user?.role === 'super_admin') && (
          <button type="button" className={activeTab === 'admin' ? 'active' : ''} onClick={() => onSelect('admin')}>
            <span className="tab-icon" aria-hidden="true">{ICONS.settings}</span>
            <span className="tab-label">Admin</span>
            {activeTab === 'admin' && <span className="tab-dot" aria-hidden="true" />}
          </button>
        )}
      </nav>
      {themePicker}
      <div className="sidebar-user">
        <div className="sidebar-avatar" aria-hidden="true">{initial}</div>
        <strong>{user?.name || 'Job seeker'}</strong>
        <span>{user?.email || ''}</span>
        <div className="credits-line"><BoltIcon size={16} /> {Number(user?.credits ?? 0).toLocaleString()} credits</div>
        <p className="small muted" style={{ margin: '4px 0 10px' }}>5 credits per confirmed submission</p>
        <button type="button" className="btn btn-block btn-sm" onClick={() => onSelect('credits')}>
          <WalletIcon size={16} /> Top up credits
        </button>
      </div>
    </aside>
  );
}
