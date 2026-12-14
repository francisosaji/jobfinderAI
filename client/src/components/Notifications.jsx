import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

export default function Notifications() {
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getNotifications()
      .then((data) => setItems(data.notifications || []))
      .catch((err) => setError(err.message || 'Could not load notifications.'));
  }, []);

  const dismiss = async (n) => {
    setItems((list) => list.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x)));
    try { await api.markNotificationRead(n.id); } catch { /* keep the local mark */ }
  };

  return (
    <div>
      <h1>Notifications</h1>
      {error && <div className="error">{error}</div>}
      {items.length === 0 ? (
        <div className="card"><p style={{ marginBottom: 0 }}>No notifications yet.</p></div>
      ) : items.map((n) => (
        <div key={n.id} className="card" style={{ marginBottom: 12 }}>
          <strong>{n.title || n.type}</strong>
          {n.body && <p className="small" style={{ margin: '6px 0' }}>{n.body}</p>}
          <p className="small muted" style={{ marginBottom: 8 }}>{n.created_at ? new Date(n.created_at).toLocaleString() : ''}{n.read_at ? ' · Read' : ''}</p>
          {!n.read_at && <button type="button" className="btn btn-outline btn-sm" onClick={() => dismiss(n)}>Mark read</button>}
        </div>
      ))}
    </div>
  );
}
