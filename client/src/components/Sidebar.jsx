import React from 'react';

const TABS = [
  { id: 'agent', label: 'Agent' },
  { id: 'jobs', label: 'Jobs' },
  { id: 'resume', label: 'Resume' },
  { id: 'applications', label: 'Applications' },
  { id: 'credits', label: 'Credits' },
  { id: 'automation', label: 'Automation' },
  { id: 'settings', label: 'Settings' },
];

// The left sidebar is the ONLY place the user's name and email are shown.
export default function Sidebar({ user, activeTab, onSelect }) {
  return (
    <aside className="sidebar">
      <div className="sidebar-user">
        <strong>{user?.name || 'Job seeker'}</strong>
        <span>{user?.email || ''}</span>
        <div className="credits-line">⚡ {user?.credits ?? 0} credits</div>
      </div>
      <nav aria-label="Dashboard">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={activeTab === tab.id ? 'active' : ''}
            onClick={() => onSelect(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>
    </aside>
  );
}
