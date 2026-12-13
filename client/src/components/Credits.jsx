import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

const PACKS = [
  { id: 'starter', name: 'Starter', credits: 50, price: 19 },
  { id: 'pro', name: 'Pro', credits: 150, price: 49, popular: true },
  { id: 'max', name: 'Max', credits: 400, price: 99 },
];

// Credits — balance, top-up packs (Stripe test mode), credit/payment/
// notification history and account emails.
export default function Credits({ user, refreshUser }) {
  const [balance, setBalance] = useState(user?.credits ?? 0);
  const [history, setHistory] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busyPack, setBusyPack] = useState(null);

  useEffect(() => {
    api.getCredits()
      .then((data) => {
        if (data.balance != null) setBalance(data.balance);
        setHistory(data.history || data.transactions || []);
      })
      .catch(() => { /* keep the sidebar balance */ });
    api.getNotifications()
      .then((data) => setNotifications(data.notifications || data || []))
      .catch(() => {});
  }, []);

  const topUp = async (pack) => {
    setBusyPack(pack.id);
    setNotice('');
    setError('');
    try {
      const data = await api.checkout({ pack: pack.id });
      if (data.checkoutUrl) {
        // Stripe Checkout (test mode) — completes in Stripe, then verify.
        window.location.href = data.checkoutUrl;
        return;
      }
      if (data.sessionId) {
        await api.verifyCheckout({ sessionId: data.sessionId });
      }
      setNotice(`✓ ${pack.credits} credits added — ${pack.name} pack ($${pack.price}). A confirmation email and dashboard notification were sent.`);
      const fresh = await api.getCredits();
      if (fresh.balance != null) setBalance(fresh.balance);
      refreshUser?.();
    } catch (err) {
      setError(err.message || 'Top-up failed. Please try again.');
    } finally {
      setBusyPack(null);
    }
  };

  return (
    <div>
      <h1>Credits</h1>
      <p className="muted">15 free credits on signup · 5 credits per job application.</p>

      <div className="card" style={{ marginBottom: 20 }}>
        <p className="small muted" style={{ marginBottom: 4 }}>Your balance</p>
        <p style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--blue)', margin: 0 }}>⚡ {balance} credits</p>
        <p className="small muted" style={{ marginBottom: 0 }}>That&apos;s about {Math.floor(balance / 5)} more applications.</p>
      </div>

      {notice && <div className="success">{notice}</div>}
      {error && <div className="error">{error}</div>}

      <h2>Top up credits</h2>
      <p className="small muted">Payments run through Stripe (test mode for now). Test card: <code>4242 4242 4242 4242</code>, any future date, any CVC.</p>
      <div className="grid-3" style={{ marginBottom: 20 }}>
        {PACKS.map((pack) => (
          <div key={pack.id} className={`card pack ${pack.popular ? 'popular' : ''}`}>
            {pack.popular && <span className="pill">Most popular</span>}
            <strong style={{ marginTop: 8 }}>{pack.name}</strong>
            <p className="small muted" style={{ margin: '4px 0' }}>{pack.credits} credits</p>
            <p className="price">${pack.price}</p>
            <p className="small muted">≈ {Math.floor(pack.credits / 5)} applications</p>
            <button type="button" className="btn btn-block" disabled={busyPack === pack.id} onClick={() => topUp(pack)}>
              {busyPack === pack.id ? 'Processing…' : `Buy ${pack.name}`}
            </button>
          </div>
        ))}
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Credit history</h3>
          {history.length === 0 ? (
            <p className="small muted">No credit activity yet — your 15 welcome credits and any top-ups will show here.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Date</th><th>Change</th><th>Reason</th></tr></thead>
                <tbody>
                  {history.map((h, i) => (
                    <tr key={h.id || i}>
                      <td>{h.date ? new Date(h.date).toLocaleDateString() : '—'}</td>
                      <td>{h.amount > 0 ? `+${h.amount}` : h.amount}</td>
                      <td>{h.reason || h.description || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <h3>Notifications &amp; emails</h3>
          <p className="small muted">You get an email when you sign up, log in, add credit, change or reset your password — and one email per completed application.</p>
          {notifications.length === 0 ? (
            <p className="small muted">No notifications yet.</p>
          ) : (
            <ul className="small" style={{ paddingLeft: 18 }}>
              {notifications.map((n, i) => (
                <li key={n.id || i}>
                  <strong>{n.title || n.type}</strong> — {n.message || n.body || ''}
                  {n.date && <span className="muted"> ({new Date(n.date).toLocaleDateString()})</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
