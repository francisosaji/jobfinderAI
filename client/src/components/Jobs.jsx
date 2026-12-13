import React, { useEffect, useState } from 'react';
import { api, saveGuestState } from '../lib/api.js';
import { sourceLabel, workTypeLabel } from '../lib/jobLabels.js';
import { AlertIcon, CheckIcon, ExternalIcon, EyeIcon, EyeOffIcon, PlayIcon, SearchIcon } from '../lib/icons.jsx';

export const BOARDS = [
  'LinkedIn', 'Indeed', 'ZipRecruiter', 'Glassdoor', 'Monster',
  'SimplyHired', 'Snagajob', 'CareerBuilder', 'Dice', 'USAJOBS', 'Company pages',
];

const MAX_BULK = 10;
const CREDITS_PER_APPLICATION = 5;
const LIVE_STEPS = [
  'Reading the posting',
  'Tailoring your resume to this',
  'Writing your cover letter',
  'Filling in your application fields',
  'Review your application packet',
  'Submitting application',
];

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
  // Live application run: the server works through the selected jobs one
  // at a time and this state is refreshed by polling, so each job's step
  // changes on screen as it happens — the user watches it submit live.
  const [run, setRun] = useState(null);
  const [runItems, setRunItems] = useState([]);
  const [runError, setRunError] = useState('');
  // Board login form, opened from a needs-login job card.
  const [loginForm, setLoginForm] = useState(null);
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginShowPassword, setLoginShowPassword] = useState(false);
  const [loginSaving, setLoginSaving] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [savedLogins, setSavedLogins] = useState(new Set());
  const pollRef = React.useRef(null);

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

  // Poll the live run while it is running — every 900ms — so each job's
  // step updates on screen as the server works through it.
  useEffect(() => {
    if (!run || run.status === 'done') return undefined;
    const tick = async () => {
      try {
        const data = await api.getBulkRun(run.id);
        setRun(data.run);
        setRunItems(data.items || []);
        if (data.run.status === 'done') {
          const submitted = (data.items || []).filter((i) => i.status === 'submitted').length;
          const needsLogin = (data.items || []).filter((i) => i.status === 'needs_account').length;
          const failed = (data.items || []).filter((i) => i.status === 'failed').length;
          const skipped = (data.items || []).filter((i) => i.status === 'skipped').length;
          setNotice(`${submitted} application(s) submitted${needsLogin ? `, ${needsLogin} need your board login` : ''}${failed ? `, ${failed} failed` : ''}${skipped ? `, ${skipped} already applied` : ''}. ${data.run.creditsCharged || 0} credits used — one confirmation email per submitted job.`);
          setSelected(new Set());
          saveGuestState({ lastApplied: (data.items || []).map((i) => i.jobId) });
          onApplied?.();
        }
      } catch { /* keep polling; a transient failure must not kill the view */ }
    };
    tick();
    pollRef.current = setInterval(tick, 900);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [run && run.id, run && run.status === 'done']);

  useEffect(() => {
    api.getBoardLogins().then((d) => setSavedLogins(new Set((d.logins || []).map((l) => l.board)))).catch(() => {});
  }, []);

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
    setRunError('');
    setConfirming(false);
    try {
      // Starts a live run and returns immediately — the progress panel
      // below then polls the run, so the user watches each job submit.
      const data = await api.apply(ids);
      setRun(data.run);
      setRunItems(data.items || ids.map((id) => ({ jobId: id, status: 'queued', step: '', stepIndex: -1 })));
    } catch (err) {
      setError(err.message || 'Application failed. Please try again.');
    }
  };

  const startRetry = async (jobId) => {
    setRunError('');
    try {
      const data = await api.retryApplication(jobId);
      setRun(data.run);
      setRunItems(data.items || [{ jobId, status: 'queued', step: '', stepIndex: -1 }]);
      setLoginForm(null);
    } catch (err) {
      setRunError(err.message || 'Retry failed. Please try again.');
    }
  };

  const saveBoardLogin = async (e) => {
    e.preventDefault();
    if (!loginForm) return;
    setLoginError('');
    setLoginSaving(true);
    try {
      await api.saveBoardLogin(loginForm.board, loginUsername, loginPassword);
      setSavedLogins((prev) => new Set(prev).add(loginForm.board));
      setLoginPassword('');
      // Continue the live flow with the saved login: retry the job and
      // watch its steps update in the progress panel.
      await startRetry(loginForm.jobId);
    } catch (err) {
      setLoginError(err.message || 'Could not save the login. Please try again.');
    } finally {
      setLoginSaving(false);
    }
  };

  const removeBoardLogin = async (board) => {
    try {
      await api.deleteBoardLogin(board);
      setSavedLogins((prev) => { const next = new Set(prev); next.delete(board); return next; });
    } catch { /* non-fatal: the login stays listed until the next load */ }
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

      {/* Live application progress — appears the moment the user confirms,
          and updates in real time as the server submits each job. */}
      {run && (
        <div className="card live-progress" style={{ marginBottom: 20 }} aria-live="polite">
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0 }}>
              {run.status === 'done' ? 'Applications finished' : `Submitting ${run.done || 0} of ${run.total} — applying on your behalf`}
            </h3>
            {run.status !== 'done' && <span className="pill pill-blue">Live</span>}
          </div>
          <div className="progress-track" style={{ marginTop: 12 }}>
            <div className="progress-fill" style={{ width: `${run.total ? Math.round(((run.done || 0) / run.total) * 100) : 0}%` }} />
          </div>
          <p className="small muted" style={{ marginTop: 8 }}>
            {run.done || 0} of {run.total} done · {run.creditsCharged || 0} credits used (5 per submitted application)
          </p>
          {runItems.filter((i) => i.status === 'needs_account').length > 0 && (
            <div className="needs-login-banner">
              <AlertIcon size={18} />
              <div>
                <strong>{runItems.filter((i) => i.status === 'needs_account').length} job{runItems.filter((i) => i.status === 'needs_account').length === 1 ? '' : 's'} need{runItems.filter((i) => i.status === 'needs_account').length === 1 ? 's' : ''} your login</strong>
                <span> — your packet is ready for each one below. Add your board login and the agent will continue, or open the posting and submit it yourself. No credits were charged for these.</span>
              </div>
            </div>
          )}
          {runError && <div className="error">{runError}</div>}
          <div className="live-job-list">
            {runItems.map((item) => {
              const job = item.job || jobs.find((j) => j.id === item.jobId) || {};
              const board = sourceLabel(job.source || item.job?.source);
              const boardId = String(job.source || '').toLowerCase();
              const isNeedsLogin = item.status === 'needs_account';
              const isCurrent = item.status === 'working';
              const isDone = item.status === 'submitted';
              const isFailed = item.status === 'failed';
              const isSkipped = item.status === 'skipped';
              return (
                <div key={item.jobId} className={`live-job ${isCurrent ? 'live-job-current' : ''} ${isNeedsLogin ? 'live-job-needs-login' : ''}`}>
                  <div className="live-job-head">
                    <div>
                      <strong>{job.title || 'Job'}</strong>
                      <span className="small muted"> · {job.company || ''} · {board}</span>
                    </div>
                    {isDone && <span className="pill pill-green"><CheckIcon size={13} /> Submitted</span>}
                    {isNeedsLogin && <span className="pill pill-amber"><AlertIcon size={13} /> Needs your login</span>}
                    {isCurrent && <span className="pill pill-blue">Applying now…</span>}
                    {item.status === 'queued' && <span className="pill">Waiting</span>}
                    {isFailed && <span className="pill pill-red">Failed</span>}
                    {isSkipped && <span className="pill">Already applied</span>}
                  </div>
                  <ol className="live-steps">
                    {LIVE_STEPS.map((step, idx) => {
                      const doneStep = isDone || (item.stepIndex ?? -1) > idx || (isNeedsLogin && idx < LIVE_STEPS.length - 1);
                      const activeStep = isCurrent && (item.stepIndex ?? -1) === idx;
                      return (
                        <li key={step} className={doneStep ? 'done' : activeStep ? 'active' : ''}>
                          {doneStep ? <CheckIcon size={13} /> : activeStep ? <span className="live-dot" /> : <span className="live-dot live-dot-idle" />}
                          <span className={activeStep ? 'live-step-active' : ''}>{step}{activeStep ? '…' : ''}</span>
                        </li>
                      );
                    })}
                  </ol>
                  {item.reason && (
                    <p className={`small ${isNeedsLogin ? 'needs-login-text' : 'muted'}`} style={{ margin: '6px 0 0' }}>
                      {item.reason}
                    </p>
                  )}
                  {isNeedsLogin && (
                    <div className="needs-login-actions">
                      {job.url && (
                        <a className="btn btn-outline btn-sm" href={job.url} target="_blank" rel="noreferrer">
                          Open on {board} <ExternalIcon size={14} />
                        </a>
                      )}
                      {savedLogins.has(boardId) ? (
                        <>
                          <button type="button" className="btn btn-sm" onClick={() => startRetry(item.jobId)}>
                            <PlayIcon size={15} /> Retry with your saved {board} login
                          </button>
                          <button type="button" className="btn-ghost btn-sm" onClick={() => removeBoardLogin(boardId)}>
                            Remove {board} login
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => { setLoginForm({ jobId: item.jobId, board: boardId, boardLabel: board }); setLoginUsername(''); setLoginPassword(''); setLoginError(''); }}
                        >
                          Add {board} login
                        </button>
                      )}
                    </div>
                  )}
                  {loginForm && loginForm.jobId === item.jobId && (
                    <form className="board-login-form" onSubmit={saveBoardLogin}>
                      <p className="small" style={{ margin: '0 0 8px' }}>
                        <strong>Add your {loginForm.boardLabel} login</strong> — the agent will use it only to submit this application.
                        Your board login is stored securely and only used to submit applications you approve. Remove it any time.
                      </p>
                      <div className="grid-2">
                        <div className="field">
                          <label htmlFor={`bl-user-${item.jobId}`}>{loginForm.boardLabel} email / username</label>
                          <input id={`bl-user-${item.jobId}`} type="text" autoComplete="username" value={loginUsername} onChange={(e) => setLoginUsername(e.target.value)} placeholder={`Your ${loginForm.boardLabel} email`} required />
                        </div>
                        <div className="field">
                          <label htmlFor={`bl-pass-${item.jobId}`}>{loginForm.boardLabel} password</label>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <input id={`bl-pass-${item.jobId}`} type={loginShowPassword ? 'text' : 'password'} autoComplete="current-password" value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} placeholder="Your board password" required style={{ flex: 1 }} />
                            <button type="button" className="btn-ghost btn-sm" aria-label={loginShowPassword ? 'Hide password' : 'Show password'} onClick={() => setLoginShowPassword((v) => !v)}>
                              {loginShowPassword ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                            </button>
                          </div>
                        </div>
                      </div>
                      {loginError && <div className="error">{loginError}</div>}
                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                        <button type="submit" className="btn btn-sm" disabled={loginSaving}>{loginSaving ? 'Saving…' : 'Save login & continue applying'}</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => setLoginForm(null)}>Cancel</button>
                      </div>
                      <p className="small muted" style={{ marginBottom: 0 }}>
                        Your password is encrypted on our server and is never shown back to you, never logged, and never sent anywhere except to {loginForm.boardLabel}&apos;s own sign-in. If {loginForm.boardLabel} asks for a code (2FA), the agent will tell you — it will not pretend the application went through.
                      </p>
                    </form>
                  )}
                  {isFailed && (
                    <p className="small" style={{ margin: '6px 0 0' }}>
                      <button type="button" className="btn-ghost btn-sm" onClick={() => startRetry(item.jobId)}>Retry this job</button>
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          {run.status === 'done' && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => { setRun(null); setRunItems([]); }}>Close progress</button>
              <button type="button" className="btn-ghost btn-sm" onClick={() => onApplied?.()}>View Job History</button>
            </div>
          )}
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
