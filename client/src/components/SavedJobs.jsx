import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { sourceLabel } from '../lib/jobLabels.js';
import { ExternalIcon } from '../lib/icons.jsx';

export default function SavedJobs({ onSelectTab }) {
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    api.getSavedJobs()
      .then((data) => setJobs(data.jobs || []))
      .catch((err) => setError(err.message || 'Could not load saved jobs.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const unsave = async (job) => {
    setJobs((prev) => prev.filter((j) => j.id !== job.id));
    try {
      await api.unsaveJob(job.id);
    } catch (err) {
      setError(err.message || 'Could not remove that job.');
      load();
    }
  };

  return (
    <div>
      <h1>Saved jobs</h1>
      <p className="muted">Jobs you saved from a search. This list is separate from Job History.</p>
      {error && <div className="error">{error}</div>}
      {loading ? <p className="muted">Loading saved jobs…</p> : jobs.length === 0 ? (
        <div className="card">
          <p>No saved jobs yet.</p>
          <button type="button" className="btn btn-sm" onClick={() => onSelectTab?.('jobs')}>Scan for jobs</button>
        </div>
      ) : jobs.map((job) => (
        <div key={job.id} className="job-row">
          <div className="job-meta">
            <strong>{job.title}</strong>
            <span className="small muted">{[job.company, job.location].filter(Boolean).join(' · ')}</span>
            <div style={{ marginTop: 6 }}><span className="pill">{sourceLabel(job.source)}</span></div>
          </div>
          <div className="job-actions">
            <button type="button" className="btn btn-outline btn-sm" onClick={() => unsave(job)}>Remove</button>
            {job.url && <a className="btn-ghost btn-sm" href={job.listingUrl || job.url} target="_blank" rel="noreferrer">View posting <ExternalIcon size={14} /></a>}
            {job.applyUrl && job.applyUrl !== (job.listingUrl || job.url) && <a className="btn-ghost btn-sm" href={job.applyUrl} target="_blank" rel="noreferrer">Open application form <ExternalIcon size={14} /></a>}
          </div>
        </div>
      ))}
    </div>
  );
}
