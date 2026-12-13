import React, { useEffect, useState } from 'react';
import { api, saveGuestState } from '../lib/api.js';
import { sourceLabel, workTypeLabel } from '../lib/jobLabels.js';
import { AlertIcon, CheckIcon, ExternalIcon, PlayIcon, SearchIcon } from '../lib/icons.jsx';

export const BOARDS = [
  'LinkedIn', 'Indeed', 'ZipRecruiter', 'Glassdoor', 'Monster',
  'SimplyHired', 'Snagajob', 'CareerBuilder', 'Dice', 'USAJOBS', 'Company pages',
];

const MAX_BULK = 10;
const CREDITS_PER_APPLICATION = 5;

// Fallback sample jobs shown only if the API is unreachable — clearly marked.
const FALLBACK_JOBS = [
  { id: 'sample-1', title: 'Registered Nurse — ICU', company: 'Mercy General Hospital', location: 'New York, NY', source: 'Indeed', matchScore: 96, salaryMin: 85000, salaryMax: 105000, workType: 'Full-time', applyType: 'company' },
  { id: 'sample-2', title: 'Registered Nurse — Emergency', company: 'St. Mary Medical Center', location: 'Brooklyn, NY', source: 'LinkedIn', matchScore: 91, salaryMin: 82000, salaryMax: 100000, workType: 'Full-time', applyType: 'board' },
  { id: 'sample-3', title: 'Registered Nurse — Pediatrics', company: 'City Children’s Hospital', location: 'Queens, NY', source: 'ZipRecruiter', matchScore: 88, salaryMin: 80000, salaryMax: 98000, workType: 'Full-time', applyType: 'company' },
];

// "5 days ago" style label from the posting date (or when the job was first
// found by a scan, if the board gave no date). Never invented — no date, no label.
function postedLabel(job) {
  const raw = job.postedAt || job.createdAt;
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return '1 day ago';
  return `${days} days ago`;
}

function salary(job) {
  if (job.salaryMin != null || job.salaryMax != null) {
    const fmt = (n) => `$${Math.round(n / 1000)}k`;
    return `${job.salaryMin != null ? fmt(job.salaryMin) : ''}${job.salaryMin != null && job.salaryMax != null ? '–' : ''}${job.salaryMax != null ? fmt(job.salaryMax) : ''}`;
  }
  return job.salary || '';
}

export default function Jobs({ user, onApplied }) {
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [workType, setWorkType] = useState('Any');
  const [keywords, setKeywords] = useState('');
  const [jobs, setJobs] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [saved, setSaved] = useState(new Set());
  const [activeBoards, setActiveBoards] = useState(new Set(BOARDS));
  const [filter, setFilter] = useState('all');
  const [boardFilter, setBoardFilter] = useState('All boards');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [usingFallback, setUsingFallback] = useState(false);
  // Result of the last explicit scan (null until the user scans): total jobs
  // found and per-board status from the server, so the user can see the
  // scan actually ran and which boards answered.
  const [scanInfo, setScanInfo] = useState(null);

  const load = async (params = {}, isScan = false) => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getJobs(params);
      setJobs(data.jobs || data || []);
      setUsingFallback(false);
      if (isScan) {
        const jobs = data.jobs || data || [];
        setScanInfo({
          total: jobs.length,
          boards: data.boardStatus || [],
          sample: jobs.length > 0 && jobs.every((j) => j.isSample),
          failed: false,
        });
      }
    } catch {
      setJobs(FALLBACK_JOBS);
      setUsingFallback(true);
      if (isScan) setScanInfo({ total: FALLBACK_JOBS.length, boards: [], sample: true, failed: true });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const scan = (e) => {
    e.preventDefault();
    const query = [title, keywords].filter(Boolean).join(' ');
    // An empty scan used to call GET /jobs with no params at all, which the
    // server treats as "list stored jobs" — on a fresh account that is 0
    // jobs, so tapping "Scan for jobs" silently showed "No matching jobs
    // yet" and looked broken. Require a title (or keywords) instead.
    if (!query.trim()) {
      setError('Enter a job title (or keywords) to scan for — e.g. Cybersecurity Analyst — then tap “Scan for jobs”.');
      return;
    }
    setError('');
    load({ query, location, workType: workType === 'Any' ? undefined : workType }, true);
  };

  // Board sources arrive from the server as lowercase ids ('linkedin',
  // 'dice', …) — compare by display label so the board chips and the
  // board filter actually match the jobs (a previous version compared the
  // raw id against the display name and hid every job).
  const visible = jobs
    .filter((j) => activeBoards.has(sourceLabel(j.source)))
    .filter((j) => boardFilter === 'All boards' || sourceLabel(j.source) === boardFilter)
    .filter((j) => (filter === 'strong' ? (j.matchScore ?? j.match ?? 0) >= 70 : filter === 'saved' ? saved.has(j.id) : true));

  const toggle = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_BULK) next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    if (selected.size >= Math.min(visible.length, MAX_BULK) && visible.length > 0) setSelected(new Set());
    else setSelected(new Set(visible.slice(0, MAX_BULK).map((j) => j.id)));
  };

  const doApply = async () => {
    const ids = [...selected];
    setNotice('');
    setError('');
    try {
      const data = await api.apply(ids);
      const results = data.results || [];
      const submitted = results.filter((r) => r.status === 'submitted').length;
      const needsAccount = results.filter((r) => r.status === 'needs_account').length;
      setNotice(`${submitted} application(s) submitted${needsAccount ? `, ${needsAccount} need your own board account` : ''}. ${submitted * CREDITS_PER_APPLICATION} credits used — one confirmation email per submitted job.`);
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
  const needsAccount = selectedJobs.filter((j) => (j.applyType || '') === 'board');
  const autoJobs = selectedJobs.filter((j) => (j.applyType || '') !== 'board');

  return (
    <div>
      <h1>Scan all the job boards</h1>
      <div className="card" style={{ marginBottom: 24 }}>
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
        <form onSubmit={scan}>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="jobs-title">Job title / role</label>
              <input id="jobs-title" type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Registered Nurse" />
            </div>
            <div className="field">
              <label htmlFor="jobs-location">Location</label>
              <input id="jobs-location" type="text" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="City, state, or Remote" />
            </div>
            <div className="field">
              <label htmlFor="jobs-worktype">Work type</label>
              <select id="jobs-worktype" value={workType} onChange={(e) => setWorkType(e.target.value)}>
                <option>Any</option><option>Remote</option><option>Hybrid</option><option>On-site</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="jobs-keywords">Keywords</label>
              <input id="jobs-keywords" type="text" value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="e.g. ICU, night shift" />
            </div>
          </div>
          <button type="submit" className="btn" disabled={loading}><SearchIcon size={16} /> {loading ? 'Scanning…' : 'Scan for jobs'}</button>
        </form>
      </div>

      <h2>Matching jobs</h2>
      {scanInfo && (
        <p className="small muted" style={{ marginTop: -8, marginBottom: 12 }}>
          {scanInfo.failed
            ? 'Live board scan is unavailable right now — showing sample jobs. Try “Scan for jobs” again in a moment.'
            : (
              <>
                {`Found ${scanInfo.total} job${scanInfo.total === 1 ? '' : 's'}`}
                {scanInfo.boards.filter((b) => b.status === 'live' && b.count > 0).length > 0 && (
                  <> — {scanInfo.boards.filter((b) => b.status === 'live' && b.count > 0).map((b) => `${sourceLabel(b.board)} ${b.count}`).join(' · ')}</>
                )}
                {scanInfo.boards.filter((b) => b.status === 'error').length > 0 && (
                  <> — {scanInfo.boards.filter((b) => b.status === 'error').map((b) => sourceLabel(b.board)).join(', ')} didn&apos;t respond this time; try again in a moment.</>
                )}
                {scanInfo.sample ? ' (sample data)' : ''}
              </>
            )}
        </p>
      )}
      {usingFallback && (
        <div className="success" style={{ marginBottom: 16 }}>
          Showing sample jobs — the live board scan is unavailable right now. Try “Scan for jobs” again in a moment.
        </div>
      )}
      {notice && <div className="success"><CheckIcon size={15} /> {notice}</div>}
      {error && <div className="error">{error}</div>}

      <div className="toolbar">
        <button type="button" className={`chip ${filter === 'all' ? 'selected' : ''}`} onClick={() => setFilter('all')}>All</button>
        <button type="button" className={`chip ${filter === 'strong' ? 'selected' : ''}`} onClick={() => setFilter('strong')}>Strong matches 70%+</button>
        <button type="button" className={`chip ${filter === 'saved' ? 'selected' : ''}`} onClick={() => setFilter('saved')}>Saved</button>
        <select
          value={boardFilter}
          onChange={(e) => setBoardFilter(e.target.value)}
          aria-label="Board"
          style={{ padding: '7px 12px', border: '1.5px solid var(--border)', borderRadius: 999, background: '#fff', fontWeight: 600, color: 'var(--navy)' }}
        >
          <option>All boards</option>
          {BOARDS.map((b) => <option key={b}>{b}</option>)}
        </select>
      </div>

      <div className="toolbar bulk-bar">
        <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontWeight: 600, color: 'var(--navy)' }}>
          <input
            type="checkbox"
            checked={visible.length > 0 && selected.size >= Math.min(visible.length, MAX_BULK)}
            onChange={selectAll}
            aria-label="Select all"
          />
          Select all
        </label>
        <span className="small muted">{selected.size} of up to {MAX_BULK} selected</span>
        <button type="button" className="btn-ghost btn-sm" disabled={selected.size === 0} onClick={() => setSelected(new Set())}>Clear selection</button>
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
            Apply to <strong>{selected.size} job{selected.size === 1 ? '' : 's'}</strong>
            {autoJobs.length > 0 && <> — <strong>{autoJobs.length * CREDITS_PER_APPLICATION} credits</strong> for the {autoJobs.length} submitted automatically</>}
            {needsAccount.length > 0 && <> · {needsAccount.length} need your board account (no charge — Jobfinda prepares the packet)</>}
            {user ? ` (balance: ${user.credits ?? 0})` : ''}?
          </p>
          {autoJobs.length > 0 && (
            <p className="small"><CheckIcon size={14} /> {autoJobs.length} will be submitted automatically after review: {autoJobs.map((j) => j.title).join(', ')}</p>
          )}
          {needsAccount.length > 0 && (
            <p className="small">
              <AlertIcon size={14} /> {needsAccount.length} need your own board account, so Jobfinda will prepare the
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
        <div className="card">
          <p style={{ marginBottom: 4 }}><strong>{scanInfo ? 'No matching jobs found for that search' : 'No jobs scanned yet'}</strong></p>
          <p className="small muted" style={{ marginBottom: 0 }}>
            {scanInfo
              ? 'Try a different job title, location or keywords above, then tap “Scan for jobs”.'
              : 'Enter a job title above — e.g. Cybersecurity Analyst — and tap “Scan for jobs” to search LinkedIn, Dice, SimplyHired and the other boards.'}
            {jobs.length > 0 ? ' Some jobs are hidden by the board or match filters — try “All” and “All boards”.' : ''}
          </p>
        </div>
      ) : (
        visible.map((job) => {
          const match = job.matchScore ?? job.match ?? null;
          return (
            <div key={job.id} className="job-row">
              <input
                type="checkbox"
                checked={selected.has(job.id)}
                onChange={() => toggle(job.id)}
                aria-label={`Select ${job.title} at ${job.company}`}
              />
              <div className="job-meta">
                <div className="job-title-row">
                  <strong>{job.title}</strong>
                  {postedLabel(job) && <span className="small muted job-posted">{postedLabel(job)}</span>}
                </div>
                <span className="small muted">{job.company} · {job.location}{workTypeLabel(job.workType || job.type) ? ` · ${workTypeLabel(job.workType || job.type)}` : ''}</span>
                {job.description && (
                  <ul className="job-points">
                    {String(job.description).split(';').map((s) => s.trim()).filter(Boolean).slice(0, 3).map((point, idx) => (
                      <li key={idx}><CheckIcon size={15} /> {point}</li>
                    ))}
                  </ul>
                )}
                <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {match != null && <span className="pill pill-green">{match}% match</span>}
                  <span className="pill">{sourceLabel(job.source)}</span>
                  {salary(job) && <span className="pill pill-grey">{salary(job)}</span>}
                  {(job.applyType || '') === 'board' && <span className="pill pill-amber">Needs your board account</span>}
                </div>
              </div>
              <div className="job-actions">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => setSaved((prev) => {
                    const next = new Set(prev);
                    if (next.has(job.id)) next.delete(job.id);
                    else next.add(job.id);
                    return next;
                  })}
                >
                  {saved.has(job.id) ? <>Saved <CheckIcon size={14} /></> : 'Save'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => { setSelected(new Set([job.id])); setConfirming(true); }}
                >
                  <PlayIcon size={15} /> Apply live with agent · 5 credits
                </button>
                {job.url && (
                  <a className="btn-ghost btn-sm job-view-link" href={job.url} target="_blank" rel="noreferrer">
                    View posting <ExternalIcon size={14} />
                  </a>
                )}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
