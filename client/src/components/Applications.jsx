import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

// Job History — every submitted application, with status, credits and posting link.
export default function Applications() {
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getHistory()
      .then((data) => setHistory(data.history || data.applications || data || []))
      .catch((err) => setError(err.message || 'Could not load Job History.'))
      .finally(() => setLoading(false));
  }, []);

  const submitted = history.filter((h) => h.status === 'submitted' || h.status === 'Submitted');
  const totalCredits = history.reduce((sum, h) => sum + (h.creditsUsed ?? h.credits ?? 0), 0);

  return (
    <div>
      <h1>Job History</h1>
      <p className="muted">Every application Jobfinda AI has submitted for you — and one confirmation email per submitted job.</p>

      <div className="stats-strip" style={{ justifyContent: 'flex-start' }}>
        <div className="stat"><strong>{history.length}</strong><span>applications</span></div>
        <div className="stat"><strong>{submitted.length}</strong><span>submitted</span></div>
        <div className="stat"><strong>{totalCredits}</strong><span>credits used</span></div>
      </div>

      {loading ? (
        <p className="muted">Loading your Job History…</p>
      ) : error ? (
        <div className="error">{error}</div>
      ) : history.length === 0 ? (
        <div className="card">
          <p style={{ marginBottom: 0 }}>No applications yet. Head to the <strong>Jobs</strong> tab, pick a role and apply — it will show up here.</p>
        </div>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Job</th><th>Date</th><th>Status</th><th>Credits</th><th>Posting</th></tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id || h.jobId || `${h.title}-${h.date}`}>
                    <td>
                      <strong>{h.title || h.jobTitle}</strong>
                      <br /><span className="small muted">{h.company} · {h.location || ''}</span>
                      {h.scheduled && <br />}
                      {h.scheduled && <span className="pill">Scheduled</span>}
                    </td>
                    <td>{h.date ? new Date(h.date).toLocaleDateString() : '—'}</td>
                    <td>
                      <span className={`pill ${h.status === 'submitted' || h.status === 'Submitted' ? 'pill-green' : 'pill-amber'}`}>
                        {h.status || 'Submitted'}
                      </span>
                    </td>
                    <td>{h.creditsUsed ?? h.credits ?? 5}</td>
                    <td>
                      {h.postingUrl || h.url ? (
                        <a href={h.postingUrl || h.url} target="_blank" rel="noreferrer">View posting ↗</a>
                      ) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
