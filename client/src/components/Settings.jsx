import ApplicantDetails from './ApplicantDetails.jsx';
import StructuredProfile from './StructuredProfile.jsx';
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BanIcon, CheckIcon, CoinsIcon, GearIcon, SendIcon, ShieldCheckIcon, TrashIcon, UserPlusIcon, WalletIcon } from '../lib/icons.jsx';
import { api, setToken } from '../lib/api.js';
import { sourceLabel, statusLabel, formatHistoryDate } from '../lib/jobLabels.js';

// Settings (Muse v34) — for a Super Admin: "Settings · Admin dashboard" with
// the Super Admin badge, full-access line, four admin stat cards, and the
// "Invite & manage admins" card (invite by email, level radios, permission
// checkboxes, invite link, Stripe test-mode explainer, admin list with level
// badges, permission pills, manual credit, resend / make Super Admin /
// remove). Below: all-users Job History (admins with the permission),
// profile, session and close account.
const PERMISSIONS = [
  { id: 'manage_admins', label: 'Manage admins' },
  { id: 'view_applicants', label: 'View applicants' },
  { id: 'manage_credits', label: 'Manage credits' },
  { id: 'view_emails', label: 'View account emails' },
  { id: 'view_all_history', label: "View all users' Job History" },
];

export default function Settings({ user, onLogout, onSelectTab, refreshUser, mode = 'account' }) {
  const [name, setName] = useState(user?.name || '');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [users, setUsers] = useState([]);
  const [stats, setStats] = useState(null);
  const [allHistory, setAllHistory] = useState([]);
  const [adminError, setAdminError] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('admin');
  const [invitePerms, setInvitePerms] = useState([]);
  const [inviteLink, setInviteLink] = useState(() => {
    try { return localStorage.getItem('jobfinda_invite_link') || `${window.location.origin}/signup`; } catch { return '/signup'; }
  });
  const [closing, setClosing] = useState(false);
  // Board logins — one per job board, so the agent can continue applying
  // to jobs that need the applicant's own board account. Passwords are
  // never shown back here; the server only ever returns board + username.
  const [boardLogins, setBoardLogins] = useState([]);
  const [blError, setBlError] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [prefs, setPrefs] = useState({ emailLogin: true, emailApplications: true, emailCredits: true });
  // Build identity for the footer, so support can tell which code this
  // account is running (version + git commit from the server).
  const [version, setVersion] = useState(null);
  useEffect(() => {
    api.getVersion().then((data) => setVersion(data)).catch(() => {});
  }, []);
  const navigate = useNavigate();

  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';
  const isSuperAdmin = user?.role === 'super_admin';

  const loadAdmin = () => {
    if (!isAdmin) return;
    api.getAdminUsers()
      .then((data) => setUsers(data.users || data || []))
      .catch((err) => setAdminError(err.message || 'Could not load users.'));
    api.getAdminStats()
      .then((data) => setStats(data))
      .catch(() => {});
    api.getAdminHistory()
      .then((data) => setAllHistory(data.applications || data || []))
      .catch(() => { /* permission-gated; hidden when not allowed */ });
  };

  useEffect(() => { if (mode === 'admin') loadAdmin(); }, [isAdmin, mode]);

  const loadBoardLogins = () => {
    api.getBoardLogins().then((d) => setBoardLogins(d.logins || [])).catch(() => {});
  };
  useEffect(() => {
    if (mode === 'admin') return;
    loadBoardLogins();
    api.getPreferences().then((data) => { if (data.preferences) setPrefs(data.preferences); }).catch(() => {});
  }, [mode]);

  const removeBoardLogin = async (board) => {
    try {
      await api.deleteBoardLogin(board);
      setNotice(`${sourceLabel(board)} login removed.`);
      loadBoardLogins();
    } catch (err) {
      setBlError(err.message || 'Could not remove the login.');
    }
  };

  const saveProfile = async (e) => {
    e.preventDefault();
    setNotice('');
    setError('');
    try {
      const data = await api.updateProfile({ name });
      if (data.user) refreshUser?.();
      setNotice('Profile updated.');
    } catch (err) {
      setError(err.message || 'Could not save your profile.');
    }
  };

  const savePassword = async (e) => {
    e.preventDefault();
    setNotice('');
    setError('');
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setNotice('Password updated.');
    } catch (err) {
      setError(err.message || 'Could not change your password.');
    }
  };

  const savePrefs = async (e) => {
    e.preventDefault();
    setNotice('');
    setError('');
    try {
      const data = await api.savePreferences(prefs);
      if (data.preferences) setPrefs(data.preferences);
      setNotice('Notification preferences saved.');
    } catch (err) {
      setError(err.message || 'Could not save notification preferences.');
    }
  };

  const invite = async (e) => {
    e.preventDefault();
    setAdminError('');
    try {
      await api.adminInvite({ email: inviteEmail, role: inviteRole, permissions: invitePerms });
      setNotice(`Admin invite sent to ${inviteEmail} (${inviteRole === 'super_admin' ? 'Super Admin' : 'Admin'}).`);
      setInviteEmail('');
      setInvitePerms([]);
      loadAdmin();
    } catch (err) {
      setAdminError(err.message || 'Invite failed.');
    }
  };

  const creditUser = async (target) => {
    const amount = Number(window.prompt(`How many credits to add to ${target.email}?`, '50'));
    if (!amount) return;
    try {
      await api.adminCredit({ userId: target.id, credits: amount });
      setNotice(`${amount} credits added to ${target.email}.`);
      loadAdmin();
    } catch (err) {
      setAdminError(err.message || 'Could not add credits.');
    }
  };

  const suspendUser = async (target, suspend) => {
    if (suspend && !window.confirm(`Suspend ${target.email}? They will not be able to log in.`)) return;
    try {
      await api.adminSuspend({ userId: target.id, suspend });
      setNotice(`${target.email} ${suspend ? 'suspended' : 'unsuspended'}.`);
      loadAdmin();
    } catch (err) {
      setAdminError(err.message || 'Could not change that account.');
    }
  };

  const togglePermission = async (target, permission, granted) => {
    try {
      await api.adminSetPermission(target.id, permission, granted);
      loadAdmin();
    } catch (err) {
      setAdminError(err.message || 'Could not change that permission.');
    }
  };

  const makeSuperAdmin = async (target) => {
    if (!window.confirm(`Make ${target.email} a Super Admin? They will have full access.`)) return;
    try {
      await api.adminSetRole(target.id, 'super_admin');
      setNotice(`${target.email} is now a Super Admin.`);
      loadAdmin();
    } catch (err) {
      setAdminError(err.message || 'Could not change that level.');
    }
  };

  const removeAdmin = async (target) => {
    if (!window.confirm(`Remove ${target.email} as an admin? They will become a regular user.`)) return;
    try {
      await api.adminRemove(target.id);
      setNotice(`${target.email} is no longer an admin.`);
      loadAdmin();
    } catch (err) {
      setAdminError(err.message || 'Could not remove that admin.');
    }
  };

  const resendInvite = async (target) => {
    setAdminError('');
    try {
      await api.adminInvite({ email: target.email, role: target.role === 'super_admin' ? 'super_admin' : 'admin', permissions: target.permissions || [] });
      setNotice(`Invite email resent to ${target.email}.`);
    } catch (err) {
      setAdminError(err.message || 'Resend failed.');
    }
  };

  const saveInviteLink = () => {
    try { localStorage.setItem('jobfinda_invite_link', inviteLink); } catch { /* ignore */ }
    setNotice('Invite link saved. It will be included in admin invite emails.');
  };

  const closeAccount = async () => {
    if (!window.confirm('Close your account? This cannot be undone. Your data and Job History will be removed.')) return;
    setClosing(true);
    try {
      const res = await fetch('/api/auth/close-account', { method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('jobfinda_token') || ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: window.prompt('Enter your password to confirm closing your account:') || '' }) });
      if (!res.ok) throw new Error('Close account failed — check your password and try again.');
      setToken(null);
      onLogout?.();
      navigate('/');
    } catch (err) {
      setError(err.message || 'Could not close your account. Please try again or contact support.');
      setClosing(false);
    }
  };

  const admins = users.filter((u) => u.role === 'admin' || u.role === 'super_admin');
  const activeAdmins = admins.filter((a) => a.status === 'active' || !a.status).length;
  const invitedWaiting = users.filter((u) => u.invitedRole && u.role === 'user').length;

  return (
    <div>
      {/* Muse: small-caps "SETTINGS · ADMIN DASHBOARD" label with a gear icon,
          then the admin's name as the heading with the solid blue
          Super Admin badge beside it. */}
      {mode === 'admin' && (
        <p className="how-eyebrow" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><GearIcon size={14} /> Admin</p>
      )}
      {mode === 'admin' && isSuperAdmin ? (
        <>
          <h1>{user?.name || 'Super Admin'} <span className="pill pill-blue"><ShieldCheckIcon size={14} /> Super Admin</span></h1>
          <p className="muted">
            {user?.email} · {Number(user?.credits ?? 0).toLocaleString()} credits · Super Admin level: full access — you invite and manage other admins, change admin levels, manually credit any user, and suspend or unsuspend accounts here.
          </p>
        </>
      ) : mode === 'admin' && isAdmin ? (
        <>
          <h1>{user?.name || 'Admin'} <span className="pill">Admin</span></h1>
          <p className="muted">
            {user?.email} · {Number(user?.credits ?? 0).toLocaleString()} credits
          </p>
        </>
      ) : (
        <h1>Settings</h1>
      )}

      {notice && <div className="success"><CheckIcon size={15} /> {notice}</div>}
      {error && <div className="error">{error}</div>}

      <div style={{ marginBottom: 20, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {mode !== 'admin' && <button type="button" className="btn btn-sm" onClick={() => onSelectTab?.('credits')}><WalletIcon size={15} /> Top up credits</button>}
        {mode !== 'admin' && isAdmin && <button type="button" className="btn btn-outline btn-sm" onClick={() => onSelectTab?.('admin')}>Open admin tools</button>}
      </div>

      {mode === 'admin' && isAdmin && stats && (
        <div className="grid-4" style={{ marginBottom: 20 }}>
          <div className="card stat-card"><strong>{stats.users}</strong><span>User accounts</span></div>
          <div className="card stat-card"><strong>{stats.guestSessions}</strong><span>Guest sessions</span></div>
          <div className="card stat-card"><strong>{stats.admins}</strong><span>Admins</span></div>
          <div className="card stat-card"><strong>{stats.submittedApplications}</strong><span>Submitted applications</span></div>
        </div>
      )}

      {mode === 'admin' && isSuperAdmin && (
        <div className="card" style={{ marginBottom: 20 }}>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}><ShieldCheckIcon size={18} /> Invite &amp; manage admins</h3>
          <p className="muted">
            Two levels: <strong>Super Admin</strong> has full access and is the only level that can invite and manage other admins, change admin levels, remove admins, and suspend accounts. <strong>Admin</strong> is the lower level, with only the permissions you give them. Invite by email — they receive an email notification with the sign-up / log-in link, the level attaches when they sign up or log in with that email, and they land on the dashboard. {activeAdmins} active · {invitedWaiting} invited, waiting to join.
          </p>
          {adminError && <div className="error">{adminError}</div>}

          <form onSubmit={invite}>
            <div className="field">
              <label htmlFor="invite-email">Admin&apos;s email to invite</label>
              <input id="invite-email" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="admin@example.com" required />
            </div>
            <div className="field">
              <label>Level</label>
              <div className="chip-row" role="radiogroup" aria-label="Admin level">
                <button type="button" className={`chip ${inviteRole === 'admin' ? 'selected' : ''}`} onClick={() => setInviteRole('admin')} aria-checked={inviteRole === 'admin'} role="radio">Admin</button>
                <button type="button" className={`chip ${inviteRole === 'super_admin' ? 'selected' : ''}`} onClick={() => setInviteRole('super_admin')} aria-checked={inviteRole === 'super_admin'} role="radio">Super Admin</button>
              </div>
              <p className="small muted">Admins only get the permissions you choose below. Super Admins get full access.</p>
            </div>
            {inviteRole === 'admin' && (
              <div className="field">
                <label>Permissions for this Admin</label>
                <div className="chip-row">
                  {PERMISSIONS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`chip ${invitePerms.includes(p.id) ? 'selected' : ''}`}
                      onClick={() => setInvitePerms((prev) => prev.includes(p.id) ? prev.filter((x) => x !== p.id) : [...prev, p.id])}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <button type="submit" className="btn btn-sm"><UserPlusIcon size={15} /> {inviteRole === 'super_admin' ? 'Invite Super Admin' : 'Invite Admin'}</button>
          </form>

          <div className="field" style={{ marginTop: 20 }}>
            <label htmlFor="invite-link">Jobfinda AI sign-up / log-in link for invite emails</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input id="invite-link" type="text" value={inviteLink} onChange={(e) => setInviteLink(e.target.value)} style={{ flex: '1 1 240px', padding: '11px 14px', border: '1.5px solid var(--border)', borderRadius: 10 }} />
              <button type="button" className="btn btn-outline btn-sm" onClick={saveInviteLink}><CheckIcon size={15} /> Save invite link</button>
            </div>
          </div>

          <div className="card" style={{ marginTop: 16, background: 'var(--section)' }}>
            <strong>Stripe and email</strong>
            <p className="small muted" style={{ margin: '4px 0 0' }}>Neither is configured on the server yet, and that is expected. Buy buttons tell people credit packs are not available yet. Sign-in emails stay queued. Add the Stripe and SMTP variables when you are ready — the code already uses them. The test card number is not shown to normal users.</p>
          </div>

          <h4 style={{ marginTop: 24 }}>Admins</h4>
          {admins.length === 0 ? (
            <p className="small muted">No admins yet.</p>
          ) : (
            admins.map((a) => (
              <div key={a.id} className="card" style={{ marginBottom: 12, padding: 16 }}>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                  <div style={{ flex: '1 1 200px' }}>
                    <strong>{a.name || '—'}</strong> <span className={`pill ${a.role === 'super_admin' ? 'pill-blue' : 'pill-grey'}`}>{a.role === 'super_admin' ? 'Super Admin' : 'Admin'}</span>{' '}
                    <span className={`pill ${a.status === 'active' ? 'pill-green' : 'pill-amber'}`}>{a.status === 'active' ? 'Active' : a.status}</span>
                    {a.invitedRole && a.role === 'user' && <span className="pill pill-amber">Invited — waiting to join</span>}
                    <p className="small muted" style={{ margin: '4px 0 0' }}>{a.email} · {a.credits ?? 0} credits</p>
                    <div className="chip-row" style={{ marginTop: 8 }}>
                      {PERMISSIONS.map((p) => {
                        const granted = a.role === 'super_admin' || (a.permissions || []).includes(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className={`chip ${granted ? 'selected' : ''}`}
                            disabled={a.role === 'super_admin'}
                            title={a.role === 'super_admin' ? 'Super Admins have all permissions' : 'Toggle permission'}
                            onClick={() => togglePermission(a, p.id, !granted)}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => creditUser(a)}><CoinsIcon size={15} /> Add credits</button>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => resendInvite(a)}><SendIcon size={15} /> Resend invite email</button>
                    {a.role === 'admin' && <button type="button" className="btn btn-outline btn-sm" onClick={() => makeSuperAdmin(a)}><GearIcon size={15} /> Make Super Admin</button>}
                    {a.role === 'admin' && <button type="button" className="btn-ghost btn-sm" onClick={() => removeAdmin(a)}><TrashIcon size={15} /> Remove</button>}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {mode === 'admin' && isAdmin && (
        <div className="card" style={{ marginBottom: 20 }}>
          <h3>All users</h3>
          {users.length === 0 ? (
            <p className="small muted">No users loaded yet.</p>
          ) : (
            <div className="table-wrap stacked-table">
              <table>
                <thead><tr><th>User</th><th>Role</th><th>Credits</th><th>Actions</th></tr></thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id || u.email}>
                      <td data-label="User"><strong>{u.name || '—'}</strong><br /><span className="small muted">{u.email}</span></td>
                      <td data-label="Role">{u.role || 'user'}</td>
                      <td data-label="Credits">{u.credits ?? 0}</td>
                      <td data-label="Actions">
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => creditUser(u)}><CoinsIcon size={15} /> Credits</button>
                          {u.role !== 'super_admin' && u.status === 'active' && (
                            <button type="button" className="btn-ghost btn-sm" onClick={() => suspendUser(u, true)}><BanIcon size={15} /> Suspend</button>
                          )}
                          {u.status === 'suspended' && (
                            <button type="button" className="btn-ghost btn-sm" onClick={() => suspendUser(u, false)}><CheckIcon size={15} /> Unsuspend</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="small muted" style={{ marginTop: 12 }}>
            Admins can view all users&apos; Job History below. Only a Super Admin
            can remove an admin or manually credit other admins.
          </p>
        </div>
      )}

      {mode === 'admin' && isAdmin && allHistory.length > 0 && (
        <div className="card" style={{ marginBottom: 20 }}>
          <h3>Job History — all users</h3>
          <div className="table-wrap stacked-table">
            <table>
              <thead><tr><th>User</th><th>Job</th><th>Date</th><th>Status</th><th>Credits</th></tr></thead>
              <tbody>
                {allHistory.map((h) => (
                  <tr key={h.id}>
                    <td data-label="User">{h.user_email || h.userEmail || '—'}</td>
                    <td data-label="Job"><strong>{h.job_title || h.job?.title}</strong><br /><span className="small muted">{h.job_company || h.job?.company}</span></td>
                    <td data-label="Date">{formatHistoryDate(h.submitted_at || h.created_at)}</td>
                    <td data-label="Status">{statusLabel(h.status)}</td>
                    <td data-label="Credits">{h.credits_charged ?? h.creditsCharged ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {mode !== 'admin' && (
      <>
      <div className="card" style={{ marginBottom: 20 }}>
        <h3>Job board passwords</h3>
        <p className="small muted">
          Jobfinda no longer collects LinkedIn, Indeed, or other board passwords. LinkedIn and Indeed do not allow an agent to apply for you.
          The agent prepares your packet and you approve it before anything is submitted. For board postings, you open the site and submit it yourself.
        </p>
        {boardLogins.length > 0 && (
          <ul style={{ listStyle: 'none', margin: '0 0 12px', padding: 0 }}>
            {boardLogins.map((l) => (
              <li key={l.board} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                <span style={{ flex: '1 1 auto', minWidth: 0 }}><strong>{sourceLabel(l.board)}</strong> <span className="small muted">· saved earlier · not used for new applications</span></span>
                <button type="button" className="btn-ghost btn-sm" style={{ whiteSpace: 'nowrap', flexShrink: 0 }} onClick={() => removeBoardLogin(l.board)}>
                  <TrashIcon size={14} /> Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        {blError && <div className="error">{blError}</div>}
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <h3>Profile</h3>
        <form onSubmit={saveProfile}>
          <div className="field">
            <label htmlFor="settings-name">Full name</label>
            <input id="settings-name" type="text" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="settings-email">Email</label>
            <input id="settings-email" type="email" value={user?.email || ''} disabled />
          </div>
          <button type="submit" className="btn btn-sm"><CheckIcon size={15} /> Save profile</button>
        </form>
      </div>

      <ApplicantDetails />
      <StructuredProfile />
      <div className="card" style={{ marginBottom: 20 }}>
        <h3>Password</h3>
        <form onSubmit={savePassword}>
          <div className="field">
            <label htmlFor="settings-current-password">Current password</label>
            <input id="settings-current-password" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="settings-new-password">New password</label>
            <input id="settings-new-password" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
          </div>
          <button type="submit" className="btn btn-sm">Update password</button>
        </form>
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <h3>Notification preferences</h3>
        <form onSubmit={savePrefs}>
          <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
            <input type="checkbox" checked={!!prefs.emailApplications} onChange={(e) => setPrefs((p) => ({ ...p, emailApplications: e.target.checked }))} />
            Email me when an application is submitted
          </label>
          <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
            <input type="checkbox" checked={!!prefs.emailCredits} onChange={(e) => setPrefs((p) => ({ ...p, emailCredits: e.target.checked }))} />
            Email me when credits are added
          </label>
          <button type="submit" className="btn btn-sm">Save notification preferences</button>
        </form>
        <p className="small muted" style={{ marginBottom: 0 }}>Security emails are always sent: email verification, password reset, password changes, new-device sign-in alerts, and account closed. Application and credit emails follow the choices above.</p>
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <h3>Session</h3>
        <p className="small muted">You stay logged in unless there has been 12 hours of inactivity.</p>
        <button type="button" className="btn btn-outline btn-sm" onClick={onLogout}>Log out</button>
      </div>

      <div className="card" style={{ borderColor: '#f5c6c2' }}>
        <h3 style={{ color: 'var(--red)' }}>Close account</h3>
        <p className="small muted">Closing your account removes your data and Job History. This cannot be undone.</p>
        <button type="button" className="btn btn-sm" style={{ background: 'var(--red)' }} onClick={closeAccount} disabled={closing}>
          {closing ? 'Closing…' : 'Close my account'}
        </button>
      </div>
      </>
      )}
      {mode === 'admin' && !isAdmin && (
        <div className="card"><p style={{ marginBottom: 0 }}>Admin tools are only available to admin accounts.</p></div>
      )}
      <p className="small muted" style={{ marginTop: 24, textAlign: 'center' }}>
        Jobfinda AI{version?.version ? ` v${version.version}` : ''}{version?.commit ? ` · commit ${version.commit}` : ' · version unavailable'}
      </p>
    </div>
  );
}
