import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, setToken } from '../lib/api.js';

// Settings — profile, close account, and (admins only) the admin section:
// invite/manage admins, user list, suspend, manual credit, all-users Job History.
export default function Settings({ user, onLogout }) {
  const [name, setName] = useState(user?.name || '');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [users, setUsers] = useState([]);
  const [adminError, setAdminError] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('admin');
  const [closing, setClosing] = useState(false);
  const navigate = useNavigate();

  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';
  const isSuperAdmin = user?.role === 'super_admin';

  useEffect(() => {
    if (!isAdmin) return;
    api.getAdminUsers()
      .then((data) => setUsers(data.users || data || []))
      .catch((err) => setAdminError(err.message || 'Could not load users.'));
  }, [isAdmin]);

  const saveProfile = async (e) => {
    e.preventDefault();
    setNotice('');
    setError('');
    try {
      await api.me();
      setNotice('✓ Profile updated.');
    } catch (err) {
      setError(err.message || 'Could not save your profile.');
    }
  };

  const invite = async (e) => {
    e.preventDefault();
    setAdminError('');
    try {
      await api.adminInvite({ email: inviteEmail, role: inviteRole });
      setNotice(`✓ Admin invite sent to ${inviteEmail} (${inviteRole}).`);
      setInviteEmail('');
      const data = await api.getAdminUsers();
      setUsers(data.users || data || []);
    } catch (err) {
      setAdminError(err.message || 'Invite failed.');
    }
  };

  const creditUser = async (target) => {
    const amount = Number(window.prompt(`How many credits to add to ${target.email}?`, '50'));
    if (!amount) return;
    try {
      await api.adminCredit({ userId: target.id, credits: amount });
      setNotice(`✓ ${amount} credits added to ${target.email}.`);
    } catch (err) {
      setAdminError(err.message || 'Could not add credits.');
    }
  };

  const suspendUser = async (target) => {
    if (!window.confirm(`Suspend ${target.email}? They will not be able to log in.`)) return;
    try {
      await api.adminSuspend({ userId: target.id, suspend: true });
      setNotice(`✓ ${target.email} suspended.`);
      const data = await api.getAdminUsers();
      setUsers(data.users || data || []);
    } catch (err) {
      setAdminError(err.message || 'Could not suspend that user.');
    }
  };

  const closeAccount = async () => {
    if (!window.confirm('Close your account? This cannot be undone. Your data and Job History will be removed.')) return;
    setClosing(true);
    try {
      await fetch('/api/me', { method: 'DELETE', headers: { Authorization: `Bearer ${localStorage.getItem('jobfinda_token') || ''}` } });
      setToken(null);
      onLogout?.();
      navigate('/');
    } catch {
      setError('Could not close your account. Please try again or contact support.');
      setClosing(false);
    }
  };

  return (
    <div>
      <h1>Settings</h1>

      {notice && <div className="success">{notice}</div>}
      {error && <div className="error">{error}</div>}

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
          <button type="submit" className="btn btn-sm">Save profile</button>
        </form>
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <h3>Session</h3>
        <p className="small muted">You stay logged in unless there has been 12 hours of inactivity.</p>
        <button type="button" className="btn btn-outline btn-sm" onClick={onLogout}>Log out</button>
      </div>

      {isAdmin && (
        <div className="card" style={{ marginBottom: 20 }}>
          <h3>Admin — {isSuperAdmin ? 'Super Admin' : 'Admin'}</h3>
          {adminError && <div className="error">{adminError}</div>}

          <h4 style={{ marginTop: 16 }}>Invite an admin</h4>
          <form onSubmit={invite} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="admin@example.com"
              required
              style={{ flex: '1 1 200px', padding: '11px 14px', border: '1.5px solid var(--border)', borderRadius: 10 }}
            />
            <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} style={{ padding: '11px 14px', border: '1.5px solid var(--border)', borderRadius: 10 }}>
              <option value="admin">Admin</option>
              {isSuperAdmin && <option value="super_admin">Super Admin</option>}
            </select>
            <button type="submit" className="btn btn-sm">Send invite</button>
          </form>

          <h4 style={{ marginTop: 24 }}>All users</h4>
          {users.length === 0 ? (
            <p className="small muted">No users loaded yet.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>User</th><th>Role</th><th>Credits</th><th>Actions</th></tr></thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id || u.email}>
                      <td><strong>{u.name || '—'}</strong><br /><span className="small muted">{u.email}</span></td>
                      <td>{u.role || 'user'}</td>
                      <td>{u.credits ?? 0}</td>
                      <td>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => creditUser(u)} style={{ marginRight: 6 }}>+ Credits</button>
                        {u.role !== 'super_admin' && (
                          <button type="button" className="btn-ghost btn-sm" onClick={() => suspendUser(u)}>Suspend</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="small muted" style={{ marginTop: 12 }}>
            Admins can view all users&apos; Job History in the Applications tab. Only a Super Admin
            can remove an admin or manually credit other admins.
          </p>
        </div>
      )}

      <div className="card" style={{ borderColor: '#f5c6c2' }}>
        <h3 style={{ color: 'var(--red)' }}>Close account</h3>
        <p className="small muted">Closing your account removes your data and Job History. This cannot be undone.</p>
        <button type="button" className="btn btn-sm" style={{ background: 'var(--red)' }} onClick={closeAccount} disabled={closing}>
          {closing ? 'Closing…' : 'Close my account'}
        </button>
      </div>
    </div>
  );
}
