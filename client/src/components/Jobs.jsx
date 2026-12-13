import React, { useEffect, useState } from 'react';
import { api, saveGuestState } from '../lib/api.js';

export const BOARDS = [
  'LinkedIn', 'Indeed', 'ZipRecruiter', 'Glassdoor', 'Monster',
  'SimplyHired', 'Snagajob', 'CareerBuilder', 'Dice', 'USAJOBS', 'Company pages',
];

const MAX_BULK = 10;
const CREDITS_PER_APPLICATION = 5;

// Fallback sample jobs shown only if the API is unreachable — clearly marked.
const FALLBACK_JOBS = [
  { id: 'sample-1', title: 'Registered Nurse — ICU', company: 'Mercy General Hospital', location: 'New York, NY', source: 'Indeed', match: 96, salary: '$85k–$105k', type: 'Full-time', needsOwnAccount: false },
  { id: 'sample-2', title: 'Registered Nurse — Emergency', company: 'St. Mary Medical Center', location: 'Brooklyn, NY', source: 'LinkedIn', match: 91, salary: '$82k–$100k', type: 'Full-time', needsOwnAccount: true },
  { id: 'sample-3', title: 'Registered Nurse — Pediatrics', company: 'City Children’s Hospital', location: 'Queens, NY', source: 'ZipRecruiter', match: 88, salary: '$80k–$98k', type: 'Full-time', needsOwnAccount: false },
];

export default function Jobs({ user, onApplied }) {
  const [query, setQuery] = useState('');
  const [jobs, setJobs] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [activeBoards, setActiveBoards] = useState(new Set(BOARDS));
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [usingFallback, setUsingFallback] = useState(false);

  const load = async (q = '') => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getJobs(q);
      const list = data.jobs || data || [];
      setJobs(list);
      setUsingFallback(false);
    } catch {
      setJobs(FALLBACK_JOBS);
      setUsingFallback(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const visible = jobs.filter((j) => activeBoards.has(j.source || j.board || 'Company pages'));

  const toggle = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_BULK) next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    if (selected.size === visible.length) setSelected(new Set());
    else setSelected(new Set(visible.slice(0, MAX_BULK).map((j) => j.id)));
  };

  const doApply = async () => {
    const ids = [...selected];
    setNotice('');
    setError('');
    try {
      const data = await api.apply(ids);
      setNotice(`✓ ${data.submitted?.length ?? ids.length} application(s) submitted. ${(data.submitted?.length ?? ids.length) * CREDITS_PER_APPLICATION} credits used — one confirmation email per submitted job.`);
      setSelected(new Set());
      setConfirming(false);
      saveGuestState({ lastApplied: ids });
      onApplied?.();
    } catch (err) {
      setError(err.message || 'Application failed. Please try again.');
      setConfirming(false);
    }
  };

  const selectedJobs = visible.filter((j) => selected.has(j.id));
  const needsAccount = selectedJobs.filter((j) => j.needsOwnAccount);
  const autoJobs = selectedJobs.filter((j) => !j.needsOwnAccount);

  return (
    <div>
      <h1>Matched jobs</h1>
      <p className="muted">Scouted across every major board. Duplicates across boards are merged into one listing.</p>

      <form
        className="toolbar"
        onSubmit={(e) => { e.preventDefault(); load(query); }}
      >
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search jobs — title, company or keyword"
          aria-label="Search jobs"
          style={{ flex: '1 1 220px', padding: '11px 14px', border: '1.5px solid var(--border)', borderRadius: 999 }}
        />
        <button type="submit" className="btn btn-sm" disabled={loading}>{loading ? 'Scanning…' : 'Scan boards'}</button>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={async () => {
            setLoading(true);
            try { await api.scanJobs({ query }); await load(query); }
            catch { await load(query); }
            finally { setLoading(false); }
          }}
        >
          Rescan all boards
        </button>
      </form>

      <div className="chip-row" style={{ marginBottom: 16 }} role="group" aria-label="Job boards">
        {BOARDS.map((board) => (
          <button
            key={board}
            type="button"
            className={`chip ${activeBoards.has(board) ? 'selected' : ''}`}
            onClick={() => setActiveBoards((prev) => {
              const next = new Set(prev);
              if (next.has(board)) next.delete(board);
              else next.add(board);
              return next;
            })}
          >
            {board}
          </button>
        ))}
      </div>

      {usingFallback && (
        <div className="success" style={{ marginBottom: 16 }}>
          Showing sample jobs — the live board scan is unavailable right now. Try “Rescan all boards” again in a moment.
        </div>
      )}
      {notice && <div className="success">{notice}</div>}
      {error && <div className="error">{error}</div>}

      <div className="toolbar">
        <button type="button" className="btn btn-outline btn-sm" onClick={selectAll}>
          {selected.size === visible.length && visible.length > 0 ? 'Deselect all' : 'Select all'}
        </button>
        <span className="small muted">{selected.size} selected · up to {MAX_BULK} at a time · {CREDITS_PER_APPLICATION} credits each</span>
        <span className="spacer" />
        <button
          type="button"
          className="btn btn-sm"
          disabled={selected.size === 0}
          onClick={() => setConfirming(true)}
        >
          Apply to selected ({selected.size})
        </button>
      </div>

      {confirming && (
        <div className="card" style={{ marginBottom: 20 }}>
          <h3>Confirm bulk application</h3>
          <p>
            Apply to <strong>{selected.size} job{selected.size === 1 ? '' : 's'}</strong> for{' '}
            <strong>{selected.size * CREDITS_PER_APPLICATION} credits</strong>
            {user ? ` (balance: ${user.credits ?? 0})` : ''}?
          </p>
          {autoJobs.length > 0 && (
            <p className="small">✓ {autoJobs.length} will be submitted automatically after review: {autoJobs.map((j) => j.title).join(', ')}</p>
          )}
          {needsAccount.length > 0 && (
            <p className="small">
              ⚠ {needsAccount.length} need your own board account, so Jobfinda will prepare the
              tailored packet for you to submit there instead: {needsAccount.map((j) => j.title).join(', ')}
            </p>
          )}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={doApply}>Confirm — apply now</button>
            <button type="button" className="btn btn-outline" onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        </div>
      )}

      {loading && jobs.length === 0 ? (
        <p className="muted">Scanning LinkedIn, Indeed, ZipRecruiter and more…</p>
      ) : visible.length === 0 ? (
        <p className="muted">No jobs match the selected boards. Try a different search or enable more boards.</p>
      ) : (
        visible.map((job) => (
          <div key={job.id} className="job-row">
            <input
              type="checkbox"
              checked={selected.has(job.id)}
              onChange={() => toggle(job.id)}
              aria-label={`Select ${job.title} at ${job.company}`}
            />
            <div className="job-meta">
              <strong>{job.title}</strong>
              <span className="small muted">{job.company} · {job.location} · {job.type || ''}</span>
              <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <span className="pill pill-green">{job.match ?? 90}% match</span>
                <span className="pill">{job.source || job.board || 'Company pages'}</span>
                {job.salary && <span className="pill pill-grey">{job.salary}</span>}
                {job.needsOwnAccount && <span className="pill pill-amber">Needs your board account</span>}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => { setSelected(new Set([job.id])); setConfirming(true); }}
            >
              Apply
            </button>
          </div>
        ))
      )}
    </div>
  );
}
