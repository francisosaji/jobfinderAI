import React, { useContext, useState } from 'react';
import { useLocation } from 'react-router-dom';
import Sidebar from '../components/Sidebar.jsx';
import Chat from '../components/Chat.jsx';
import Jobs from '../components/Jobs.jsx';
import Resume from '../components/Resume.jsx';
import Applications from '../components/Applications.jsx';
import Credits from '../components/Credits.jsx';
import Automation from '../components/Automation.jsx';
import Settings from '../components/Settings.jsx';
import { AuthContext } from '../App.jsx';
import { api } from '../lib/api.js';

const TABS = {
  agent: Chat,
  jobs: Jobs,
  resume: Resume,
  applications: Applications,
  credits: Credits,
  automation: Automation,
  settings: Settings,
};

// Dashboard shell: left sidebar (name/email/credits live here only) + tab content.
// Mobile: the sidebar hides and the header hamburger stacks the nav instead.
export default function Dashboard({ user }) {
  const [tab, setTab] = useState('agent');
  const [liveUser, setLiveUser] = useState(user);
  const { handleLogout, setUser } = useContext(AuthContext);
  const location = useLocation();

  const refreshUser = async () => {
    try {
      const data = await api.me();
      const fresh = data.user || data;
      setLiveUser(fresh);
      setUser(fresh);
    } catch { /* keep current user */ }
  };

  const TabComponent = TABS[tab] || Chat;

  return (
    <div className="dash">
      <Sidebar user={liveUser} activeTab={tab} onSelect={setTab} />
      <div className="dash-main">
        {/* Tab switcher (also the mobile switcher — the sidebar hides under 860px) */}
        <div className="toolbar" style={{ marginBottom: 8 }}>
          {Object.entries({ agent: 'Agent', jobs: 'Jobs', resume: 'Resume', applications: 'Applications', credits: 'Credits', automation: 'Automation', settings: 'Settings' }).map(([id, label]) => (
            <button key={id} type="button" className={`chip ${tab === id ? 'selected' : ''}`} onClick={() => setTab(id)} style={{ display: 'inline-flex' }}>
              {label}
            </button>
          ))}
        </div>
        <TabComponent
          user={liveUser}
          onApplied={refreshUser}
          refreshUser={refreshUser}
          onLogout={handleLogout}
          guestQuery={location.state?.guestQuery}
        />
      </div>
    </div>
  );
}
