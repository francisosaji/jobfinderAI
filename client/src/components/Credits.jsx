import React, { useEffect, useState } from 'react';
import { BoltIcon, CheckIcon } from '../lib/icons.jsx';
import { api } from '../lib/api.js';
import { formatHistoryDate, formatHistoryDay } from '../lib/jobLabels.js';

const PACKS = [
  { id: 'starter', name: 'Starter', credits: 50, price: 19 },
  { id: 'pro', name: 'Pro', credits: 150, price: 49, popular: true },
  { id: 'max', name: 'Max', credits: 400, price: 99, best: true },
];

// Credits (Muse v34) — "Your credits" card, Top up packs, Notifications,
// "What credits pay for", Credit history, Payment history, Account emails.
export default function Credits({ user, refreshUser }) {
  const [balance, setBalance] = useState(user?.credits ?? 0);
  const [history, setHistory] = useState([]);
  const [payments, setPayments] = useState([]);
  const [emails, setEmails] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busyPack, setBusyPack] = useState(null);
  const [stripeMode, setStripeMode] = useState('unset');
  const [emailDelivery, setEmailDelivery] = useState(null);

  useEffect(() => {
    api.getCredits()
      .then((data) => {
        if (data.balance != null) setBalance(data.balance);
        if (data.stripeMode) setStripeMode(data.stripeMode);
        setHistory(data.transactions || data.history || []);
      })
      .catch(() => { /* keep the sidebar balance */ });
    api.getNotifications()
      .then((data) => setNotifications(data.notifications || data || []))
      .catch(() => {});
    api.getPayments()
      .then((data) => setPayments(data.payments || data || []))
      .catch(() => {});
    api.getEmails()
      .then((data) => {
        setEmails(data.emails || []);
        if (data.delivery) setEmailDelivery(data.delivery);
      })
      .catch(() => {});
    // Coming back from Stripe Checkout — verify the payment.
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get('session_id');
    if (params.get('checkout') === 'success' && sessionId) {
      api.verifyCheckout(sessionId)
        .then((data) => {
          if (data.status === 'paid') {
            setNotice(`Payment confirmed — ${data.credits} credits added.`);
            return api.getCredits();
          }
          setNotice(`Payment status: ${data.status}.`);
          return null;
        })
        .then((fresh) => {
          if (fresh?.balance != null) setBalance(fresh.balance);
          refreshUser?.();
        })
        .catch((err) => setError(err.message || 'Could not verify that payment.'));
      window.history.replaceState({}, '', '/dashboard/credits');
    }
  }, []);

  const topUp = async (pack) => {
    setBusyPack(pack.id);
    setNotice('');
    setError('');
    try {
      const data = await api.checkout(pack.id);
      if (data.url) {
        window.location.href = data.url;
        return;
      }
      setNotice("Credit packs aren't available yet.");
    } catch (err) {
      const message = err.message || '';
      if (err.status === 503 || /not available yet/i.test(message)) {
        setNotice("Credit packs aren't available yet.");
      } else {
        setError(message || 'Top-up failed. Please try again.');
      }
    } finally {
      setBusyPack(null);
    }
  };

  const dismissNotification = async (n) => {
    setNotifications((list) => list.filter((x) => x.id !== n.id));
    try { await api.markNotificationRead(n.id); } catch { /* already dismissed locally */ }
  };

  const checkPayment = async (p) => {
    setError('');
    setNotice('');
    if (!p.stripe_session_id) return;
    try {
      const data = await api.verifyCheckout(p.stripe_session_id);
      if (data.status === 'paid') {
        setNotice(`Payment confirmed — ${data.credits} credits added.`);
        const fresh = await api.getCredits();
        if (fresh.balance != null) setBalance(fresh.balance);
        refreshUser?.();
        const pay = await api.getPayments();
        setPayments(pay.payments || pay || []);
      } else {
        setNotice(`Payment status: ${data.status}. No credits added yet.`);
      }
    } catch (err) {
      setError(err.message || 'Could not check that payment.');
    }
  };

  const unread = notifications.filter((n) => !n.read_at);
  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';
  const needsVerify = user?.emailVerified === false;
  const packsAvailable = stripeMode === 'test' || stripeMode === 'live';

  return (
    <div>
      <h1>Your credits</h1>

      <div className="card" style={{ marginBottom: 20 }}>
        <p className="small muted" style={{ marginBottom: 4 }}>Your balance</p>
        <p style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--blue)', margin: 0 }}><BoltIcon size={26} /> {Number(balance).toLocaleString()} credits</p>
        <p className="small muted" style={{ marginBottom: 0 }}>
          Enough for {Math.floor(balance / 5)} job applications (5 credits each). Credits never expire, and scanning, tailoring and cover letters are included.
        </p>
      </div>

      {notice && <div className="success"><CheckIcon size={15} /> {notice}</div>}
      {error && <div className="error">{error}</div>}

      <h2>Top up credits</h2>
      {needsVerify && (
        <p>Verify your email before buying credits. Use Resend on your dashboard if you need a new link or code.</p>
      )}
      {!packsAvailable && !needsVerify && (
        <p>Credit packs aren't available yet. Your free credits still work for applications.</p>
      )}
      {isAdmin && !packsAvailable && (
        <p className="small muted">Admin only: Stripe keys are not on the server yet. Set STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, and the three STRIPE_PRICE_* ids when you are ready. Checkout will start working without another code change. The test card number is hidden from everyone until Stripe is in test mode.</p>
      )}
      {isAdmin && stripeMode === 'test' && (
        <p className="small muted">Admin only — Stripe is in test mode. Test card: <code>4242 4242 4242 4242</code>, any future date, any CVC.</p>
      )}
      <div className="grid-3" style={{ marginBottom: 20 }}>
        {PACKS.map((pack) => (
          <div key={pack.id} className={`card pack ${pack.popular ? 'popular' : ''}`}>
            {pack.popular && <span className="pill">Most popular</span>}
            {pack.best && <span className="pill pill-green">Best value</span>}
            <strong style={{ marginTop: 8 }}>{pack.name}</strong>
            <p className="small muted" style={{ margin: '4px 0' }}>{pack.credits} credits</p>
            <p className="price">${pack.price}</p>
            <p className="small muted">≈ {Math.floor(pack.credits / 5)} applications</p>
            <button type="button" className="btn btn-block" disabled={(!needsVerify && !packsAvailable) || busyPack === pack.id} onClick={() => topUp(pack)}>
              {busyPack === pack.id ? 'Processing…' : needsVerify ? 'Verify email to buy' : !packsAvailable ? 'Not available yet' : `Top up ${pack.credits} credits — $${pack.price}`}
            </button>
          </div>
        ))}
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <h3>Notifications {unread.length > 0 && <span className="pill">{unread.length} new</span>}</h3>
        {notifications.length === 0 ? (
          <p className="small muted">No notifications yet.</p>
        ) : (
          notifications.map((n) => (
            <div key={n.id} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', borderBottom: '1px solid var(--border)', padding: '10px 0' }}>
              <div style={{ flex: 1 }}>
                <strong>{n.title || n.type}</strong>
                {n.body && <p className="small muted" style={{ margin: '2px 0 0' }}>{n.body}</p>}
                {n.created_at && <p className="small muted" style={{ margin: '2px 0 0' }}>{new Date(n.created_at).toLocaleString()}</p>}
              </div>
              <button type="button" className="btn-ghost btn-sm" onClick={() => dismissNotification(n)}>Dismiss</button>
            </div>
          ))
        )}
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <h3>What credits pay for</h3>
        <ul className="small" style={{ paddingLeft: 18, margin: 0 }}>
          <li>Scanning job boards — <strong>Included</strong></li>
          <li>Tailoring your resume — <strong>Included</strong></li>
          <li>Writing your cover letter — <strong>Included</strong></li>
          <li>Each job application form the agent completes — <strong>5 credits</strong></li>
        </ul>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Credit history</h3>
          {history.length === 0 ? (
            <p className="small muted">No credit activity yet — your 15 welcome credits and any top-ups will show here.</p>
          ) : (
            <div className="table-wrap stacked-table">
              <table>
                <thead><tr><th>Date</th><th>Change</th><th>Reason</th></tr></thead>
                <tbody>
                  {history.map((h, i) => (
                    <tr key={h.id || i}>
                      <td data-label="Date">{formatHistoryDay(h.created_at)}</td>
                      <td data-label="Change">{h.amount > 0 ? `+${h.amount}` : h.amount}</td>
                      <td data-label="Reason">{h.reason || h.description || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <h3>Payment history</h3>
          {isAdmin && stripeMode === 'test' && (
            <p className="small muted"><span className="pill">Stripe test mode</span></p>
          )}
          {payments.length === 0 ? (
            <p className="small muted">No payments yet.</p>
          ) : (
            payments.map((p) => (
              <div key={p.id} style={{ borderBottom: '1px solid var(--border)', padding: '10px 0' }}>
                <strong>{p.pack} — {p.credits} credits · ${(p.amount_cents / 100).toFixed(2)}</strong>
                <p className="small muted" style={{ margin: '2px 0' }}>
                  {formatHistoryDate(p.created_at)}{' '}
                  <span className={`pill ${p.status === 'paid' ? 'pill-green' : 'pill-amber'}`}>
                    {p.status === 'paid' ? 'Paid — credits added' : p.status === 'pending' ? 'Awaiting payment' : p.status}
                  </span>
                </p>
                {p.status === 'pending' && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                    <button type="button" className="btn btn-sm" onClick={() => checkPayment(p)}>I&apos;ve paid — check payment</button>
                    <span className="small muted" style={{ alignSelf: 'center' }}>The Stripe Checkout link was shown when you started this top-up.</span>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 20 }}>
        <h3>Account emails</h3>
        <p className="small muted">You get an email when you sign up, log in, add credit, change or reset your password — and one email per completed application.</p>
        {isAdmin && emailDelivery && !emailDelivery.configured && (
          <p className="small muted">Admin only: {emailDelivery.reason} This is expected until those values are set. Nothing is shown as an error to other users.</p>
        )}
        {emails.length === 0 ? (
          <p className="small muted">No emails recorded yet.</p>
        ) : (
          <div className="table-wrap stacked-table">
            <table>
              <thead><tr><th>Date</th><th>Subject</th><th>Status</th></tr></thead>
              <tbody>
                {emails.map((e) => (
                  <tr key={e.id}>
                    <td data-label="Date">{formatHistoryDay(e.created_at)}</td>
                    <td data-label="Subject">{e.subject}</td>
                    <td data-label="Status">
                      <span className={`pill ${e.status === 'sent' ? 'pill-green' : 'pill-amber'}`}>{e.status}</span>
                      {isAdmin && e.error ? <span className="small muted"> {e.error}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
