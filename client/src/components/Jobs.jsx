import ApplicantDetails from './ApplicantDetails.jsx';
import { useEffect, useRef, useState } from 'react';
import { api, saveGuestState } from '../lib/api.js';
import { sourceLabel, workTypeLabel } from '../lib/jobLabels.js';
import { AlertIcon, CheckIcon, ExternalIcon, PlayIcon, SearchIcon } from '../lib/icons.jsx';
import ApplicationQuestions from './ApplicationQuestions.jsx';
import LiveForm, { AnswerCopies, LetterEditor } from './LiveHandoff.jsx';

export const BOARDS = [
  'LinkedIn', 'Indeed', 'ZipRecruiter', 'Glassdoor', 'Monster',
  'SimplyHired', 'Snagajob', 'CareerBuilder', 'Dice', 'USAJOBS', 'Company pages',
  'Greenhouse', 'Lever', 'Ashby', 'JSearch', 'TheirStack',
];

const MAX_BULK = 10;
const CREDITS_PER_APPLICATION = 5;
const LIVE_STEPS = [
  'Reading the posting',
  'Tailoring your resume to this',
  'Writing your cover letter',
  'Filling in your application fields',
  'Review your application',
  'Submitting application',
];



// "5 days ago" style label from the posting date (or when the job was first
// found by a scan, if the board gave no date). Never invented — no date, no label.
function postedLabel(job) {
  const raw = job.postedAt;
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return '1 day ago';
  return `${days} days ago`;
}

function salary(job) {
  const min = job.salaryMin > 0 ? job.salaryMin : null;
  const max = job.salaryMax > 0 ? job.salaryMax : null;
  if (min == null && max == null) return '';
  const fmt = (n) => `$${Math.round(n / 1000)}k`;
  return `${min != null ? fmt(min) : ''}${min != null && max != null ? '–' : ''}${max != null ? fmt(max) : ''}`;
}

function descriptionPoints(job) {
  const raw = String(job.description || '').trim();
  const title = String(job.title || '').trim().toLowerCase();
  if (!raw || raw.toLowerCase() === title) return [];
  if (title && raw.toLowerCase().startsWith(title) && raw.length < title.length + 90 && !raw.includes('\n')) return [];
  return raw.split(/\n+|; /).map((s) => s.trim()).filter(Boolean).filter((s) => s.toLowerCase() !== title).slice(0, 3);
}

// One long paragraph with no line breaks used to render as a single
// point running for many screens (Dec 14 review). Cap each point and let
// the user expand it — collapsed by default.
const DESCRIPTION_PREVIEW = 200;

function AgentDetails() {
  const [open,setOpen] = useState(false);
  return <details style={{marginBottom:20}} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary style={{cursor:'pointer'}}>Details the agent can reuse</summary>
    {open && <ApplicantDetails />}
  </details>;
}

export default function Jobs({ user, onApplied, onSelectTab }) {
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [workType, setWorkType] = useState('Any');
  const [keywords, setKeywords] = useState('');
  const [goal, setGoal] = useState('');
  const [planning, setPlanning] = useState(false);
  const [jobs, setJobs] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [saved, setSaved] = useState(new Set());
  const [lastSearch, setLastSearch] = useState(null);
  const [retrying, setRetrying] = useState('');
  const [activeBoards, setActiveBoards] = useState(new Set(BOARDS));
  const [filter, setFilter] = useState('all');
  const [boardFilter, setBoardFilter] = useState('All boards');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const confirmRef = useRef(null);
  // Feedback for a tap on "Apply live with agent" that cannot open the
  // confirmation (not enough credits).
  // Shown inside that job's card so it is visible on a phone.
  const [applyNotice, setApplyNotice] = useState(null);
  // Per-job ATS lookup: a LinkedIn / Dice / SimplyHired posting may link
  // out to a live Greenhouse / Lever / Ashby form. Checking once routes
  // it through the ATS adapter instead of "Needs your board account".
  const [resolvingAts, setResolvingAts] = useState(new Set());
  const [usingFallback, setUsingFallback] = useState(false);
  // Result of the last explicit scan (null until the user scans): total jobs
  // found and per-board status from the server, so the user can see the
  // scan actually ran and which boards answered.
  const [scanInfo, setScanInfo] = useState(null);
  // Per-job description expansion: collapsed by default, "Show more"
  // reveals the full point, "Show less" collapses it again.
  const [expandedDesc, setExpandedDesc] = useState(new Set());
  // Live application run: the server works through the selected jobs one
  // at a time and this state is refreshed by polling, so each job's step
  // changes on screen as it happens — the user watches it submit live.
  const [run, setRun] = useState(null);
  const [dirty, setDirty] = useState({});
  const [runItems, setRunItems] = useState([]);
  const [runError, setRunError] = useState('');
  const runErrorRef = useRef(null);
  const [approving, setApproving] = useState(false);
  const [answering, setAnswering] = useState('');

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
      setJobs([]);
      setUsingFallback(true);
      if (isScan) setScanInfo({ total: 0, boards: [], sample: false, failed: true });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (runError && runErrorRef.current) {
      runErrorRef.current.scrollIntoView({ block: 'center' });
    }
  }, [runError]);

  useEffect(() => {
    api.getSavedJobs()
      .then((data) => setSaved(new Set((data.jobs || []).map((j) => j.id))))
      .catch(() => {});
  }, []);

  // Poll the live run while it is running — every 900ms — so each job's
  // step updates on screen as the server works through it.
  useEffect(() => {
    if (!run || run.status === 'done') return undefined;
    let stopped = false;
    let timer = null;
    const tick = async () => {
      let delay = 900;
      try {
        const data = await api.getBulkRun(run.id);
        if (stopped) return;
        setRun(data.run);
        setRunItems(data.items || []);
        const waiting = (data.items || []).some((i) => i.status === 'needs_captcha' || i.status === 'needs_live');
        if (waiting) delay = 4000;
        if (data.run.status === 'done') {
          setRunError('');
          const items = data.items || [];
          const submitted = items.filter((i) => i.status === 'submitted').length;
          const needsAnswer = items.filter((i) => (i.questions || []).length).length;
          const needsClick = items.filter((i) => i.status === 'needs_account' && /needs your click/i.test(i.reason || '')).length;
          const needsLogin = items.filter((i) => i.status === 'needs_account' && !/needs your click/i.test(i.reason || '') && !(i.questions || []).length).length;
          const failed = items.filter((i) => i.status === 'failed').length;
          const skipped = items.filter((i) => i.status === 'skipped').length;
          setNotice(`${submitted} application(s) submitted${needsAnswer ? `, ${needsAnswer} need your answer` : ''}${needsClick ? `, ${needsClick} need your click` : ''}${needsLogin ? `, ${needsLogin} need your board login` : ''}${failed ? `, ${failed} failed` : ''}${skipped ? `, ${skipped} already applied` : ''}. ${data.run.creditsCharged || 0} credits used — one confirmation email per submitted job.`);
          setSelected(new Set());
          saveGuestState({ lastApplied: (data.items || []).map((i) => i.jobId) });
          onApplied?.();
          return;
        }
      } catch { /* keep polling; a transient failure must not kill the view */ }
      if (!stopped) timer = setTimeout(tick, delay);
    };
    tick();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [run && run.id, run && run.status === 'done']);

  const planSearch = async e => {
    e.preventDefault();
    if (planning || loading || !goal.trim()) return;
    setPlanning(true);
    setError('');
    try {
      const result = await api.interpretJob(goal);
      setTitle(result.title);
      setKeywords('');
      setWorkType(result.workType);
      setLocation(result.location);
      setNotice('Review the search fields below, then scan. No applications have been sent.');
    } catch (err) {
      setError(err.message || 'Enter your search below.');
    } finally { setPlanning(false); }
  };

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
    const params = { query, location, workType: workType === 'Any' ? undefined : workType };
    setFilter('all');
    setBoardFilter('All boards');
    setConfirming(false);
    setSelected(new Set());
    setLastSearch(params);
    load(params, true);
  };

  const retryBoard = async (boardId) => {
    if (!lastSearch) return;
    setRetrying(boardId);
    setError('');
    try {
      const data = await api.getJobs({ ...lastSearch, board: boardId });
      const fresh = data.jobs || [];
      setJobs((prev) => [...fresh, ...prev.filter((j) => String(j.source || '').toLowerCase() !== boardId && !fresh.some((n) => n.id === j.id))]);
      setScanInfo((info) => {
        const boards = (info?.boards || []).filter((b) => b.board !== boardId);
        const nextStatus = (data.boardStatus || []).filter((b) => b.board === boardId);
        return { ...(info || { total: 0, sample: false, failed: false }), boards: [...boards, ...nextStatus], failed: false };
      });
    } catch (err) {
      setError(err.message || 'That board did not respond. Try again in a moment.');
    } finally {
      setRetrying('');
    }
  };

  const checkDirectForm = async (job) => {
    setResolvingAts((prev) => new Set(prev).add(job.id));
    setError('');
    try {
      const data = await api.resolveJobAts(job.id);
      if (data.resolved && data.job) {
        setJobs((prev) => prev.map((j) => (j.id === job.id ? data.job : j)));
        setNotice(`Found a direct application form for ${job.title} at ${job.company} — it can now be auto-applied.`);
      } else {
        setNotice(`No direct application form was found for ${job.title} — finish it on the job board.`);
      }
    } catch (err) {
      setError(err.message || 'Could not check that posting. Try again in a moment.');
    } finally {
      setResolvingAts((prev) => {
        const next = new Set(prev);
        next.delete(job.id);
        return next;
      });
    }
  };

  const toggleSave = async (job) => {
    const was = saved.has(job.id);
    setSaved((prev) => {
      const next = new Set(prev);
      if (was) next.delete(job.id); else next.add(job.id);
      return next;
    });
    try {
      if (was) await api.unsaveJob(job.id);
      else await api.saveJob(job.id);
    } catch (err) {
      setSaved((prev) => {
        const next = new Set(prev);
        if (was) next.add(job.id); else next.delete(job.id);
        return next;
      });
      setError(err.message || 'Could not update saved jobs.');
    }
  };

  const approveRun = async (reviewFirst = false) => {
    if (!run) return;
    setApproving(true);
    setRunError('');
    try {
      // The existing poll is authoritative. A delayed approval response must
      // never overwrite a newer result or send a second approval.
      await api.approveBulkRun(run.id, reviewFirst);
      setRun(current => current?.id === run.id && current.phase === 'awaiting_approval'
        ? {...current,phase:'running'} : current);
    } catch (err) {
      if ([502,503,504,524].includes(err.status) || !err.status) {
        setRunError('The response was delayed. Checking progress automatically. Do not submit again.');
      } else setRunError(err.message || 'Check Job History before trying again.');
    } finally {
      setApproving(false);
    }
  };

  const cancelRun = async () => {
    if (!run) return;
    try {
      const data = await api.cancelBulkRun(run.id);
      setRun(data.run);
      setRunItems(data.items || []);
      setNotice('Cancelled before submit — nothing was sent.');
    } catch (err) {
      setRunError(err.message || 'Could not cancel.');
    }
  };

  // Board sources arrive from the server as lowercase ids ('linkedin',
  // 'dice', …) — compare by display label so the board chips and the
  // board filter actually match the jobs (a previous version compared the
  // raw id against the display name and hid every job).
  const eligible = j => !!(j.autoSubmitEnabled && j.canAutoSubmit);
  const visible = jobs
    .filter((j) => activeBoards.has(sourceLabel(j.source)))
    .filter((j) => boardFilter === 'All boards' || sourceLabel(j.source) === boardFilter)
    .filter(j => filter !== 'auto' || eligible(j))
    .filter((j) => (filter === 'strong' ? (j.matchScore ?? j.match ?? 0) >= 70 : filter === 'saved' ? saved.has(j.id) : true));

  const selectedVisible = visible.filter(j => selected.has(j.id)).length;
  const supported = visible.filter(eligible);
  const confirmed = runItems.filter(i => i.status === 'submitted').length;
  const toggle = (id) => {
    setSelected((prev) => {
      const next = new Set(visible.filter(j => prev.has(j.id)).map(j=>j.id));
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_BULK) next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    if (selectedVisible >= Math.min(visible.length, MAX_BULK) && visible.length > 0) setSelected(new Set());
    else setSelected(new Set(visible.slice(0, MAX_BULK).map((j) => j.id)));
  };

  // The confirmation card sits above the job list, so on a phone a tap on
  // a job's "Apply live" button opened it off-screen and looked like
  // nothing happened. Bring it into view once it has rendered.
  useEffect(() => {
    if (confirming && confirmRef.current) {
      confirmRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [confirming, selected]);

  const applyLive = (job) => {
    setApplyNotice(null);
    if (user && Number(user.credits ?? 0) < CREDITS_PER_APPLICATION) {
      setConfirming(false);
      setApplyNotice({ jobId: job.id, kind: 'credits' });
      return;
    }
    setSelected(new Set([job.id]));
    setConfirming(true);
  };

  const doApply = async () => {
    const ids = selectedJobs.map(j => j.id);
    if (!ids.length) return;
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

  const submitAnswers = async (item, answers) => {
    if (!item.applicationId || !run) return;
    setAnswering(item.applicationId);
    setRunError('');
    setRunItems((items) => items.map((i) => (
      i.jobId === item.jobId
        ? { ...i, status: 'working', reason: '', questions: [], step: LIVE_STEPS[0], stepIndex: 0 }
        : i
    )));
    try {
      const data = await api.answerApplication(item.applicationId, answers);
      if (data.run) {
        setRun(data.run);
        setRunItems(data.items || []);
      }
    } catch (err) {
      setRunError(err.message || 'Could not save those answers.');
      try {
        const data = await api.getBulkRun(run.id);
        setRun(data.run);
        setRunItems(data.items || []);
      } catch { /* the error above stays visible */ }
    } finally {
      setAnswering('');
    }
  };

  const startRetry = async (jobId) => {
    setRunError('');
    try {
      const data = await api.retryApplication(jobId);
      setRun(data.run);
      setRunItems(data.items || [{ jobId, status: 'queued', step: '', stepIndex: -1 }]);
    } catch (err) {
      setRunError(err.message || 'Retry failed. Please try again.');
    }
  };

  const selectedJobs = visible.filter((j) => selected.has(j.id));
  const needsAccount = selectedJobs.filter(j => !eligible(j) && (j.applyType || '') === 'board');
  const autoJobs = selectedJobs.filter(j => !needsAccount.includes(j));
  const needsClickCount = runItems.filter((i) => i.status === 'needs_account' && /needs your click/i.test(i.reason || '')).length;
  const selfSubmitCount = runItems.filter((i) => i.status === 'needs_account' && !/needs your click/i.test(i.reason || '') && !(i.questions || []).length).length;

  return (
    <div>
      <h1>Find jobs with your AI agent</h1>
      {user && <AgentDetails key={user.id} />}
      <form className="card" style={{marginBottom:16}} onSubmit={planSearch}>
        <label htmlFor="job-goal"><strong>What work are you looking for?</strong></label>
        <div style={{display:'flex',gap:10,flexWrap:'wrap',margin:'10px 0'}}>
          <input id="job-goal" style={{flex:'1 1 260px',minWidth:0}} maxLength={500} value={goal}
            placeholder="Find hybrid accounting jobs in Indianapolis" disabled={planning}
            onChange={e => setGoal(e.target.value)} />
          <button className="btn" disabled={planning || loading || !goal.trim()}>{planning ? 'Reading your request…' : 'Set search fields'}</button>
        </div>
        <small>Describe any role or use the fields below. Choose Auto-apply after scanning to see supported listings. Review your selections before sending. Employers may require your input.</small>
      </form>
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
          <button type="submit" className="btn" disabled={loading || planning}><SearchIcon size={16} /> {loading ? 'Scanning…' : 'Scan for jobs'}</button>
        </form>
      </div>

      <h2>Matching jobs</h2>
      {scanInfo && (
        <p className="small muted" style={{ marginTop: -8, marginBottom: 12 }}>
          {scanInfo.failed
            ? 'Live board scan is unavailable right now. Try “Scan for jobs” again in a moment.'
            : (
              <>
                {`Found ${scanInfo.total} job${scanInfo.total === 1 ? '' : 's'}`}
                {scanInfo.boards.filter((b) => b.status === 'live').length > 0 && (
                  <> — {scanInfo.boards.filter((b) => b.status === 'live').map((b) => `${sourceLabel(b.board)} ${b.count}`).join(' · ')}</>
                )}
                {scanInfo.sample ? ' (sample data)' : ''}
              </>
            )}
        </p>
      )}
      {scanInfo && scanInfo.boards.filter((b) => b.status === 'error').map((b) => (
        <p key={b.board} className="small" style={{ marginTop: -4 }}>
          {b.error || `${sourceLabel(b.board)} didn't respond this time; try again in a moment.`}
          {' '}
          <button type="button" className="btn btn-outline btn-sm" disabled={retrying === b.board || !lastSearch} onClick={() => retryBoard(b.board)}>
            {retrying === b.board ? 'Retrying…' : `Retry ${sourceLabel(b.board)}`}
          </button>
        </p>
      ))}
      {usingFallback && (
        <div className="success" style={{ marginBottom: 16 }}>
          Could not load jobs. Try “Scan for jobs” again in a moment.
        </div>
      )}
      {notice && <div className="success"><CheckIcon size={15} /> {notice}</div>}
      {error && <div className="error">{error}</div>}

      <div className="toolbar">
        <button type="button" className={`chip ${filter === 'all' ? 'selected' : ''}`} onClick={() => setFilter('all')}>All ({jobs.length})</button>
        <button type="button" className={`chip ${filter === 'auto' ? 'selected' : ''}`} aria-pressed={filter === 'auto'} onClick={() => { setFilter('auto'); setSelected(new Set()); setConfirming(false); }}>Auto-apply ({jobs.filter(j => eligible(j) && activeBoards.has(sourceLabel(j.source)) && (boardFilter === 'All boards' || sourceLabel(j.source) === boardFilter)).length})</button>
        <button type="button" className={`chip ${filter === 'strong' ? 'selected' : ''}`} onClick={() => setFilter('strong')}>Strong matches 70%+ ({jobs.filter((j) => (j.matchScore ?? j.match ?? 0) >= 70).length})</button>
        <button type="button" className={`chip ${filter === 'saved' ? 'selected' : ''}`} onClick={() => setFilter('saved')}>Saved ({saved.size})</button>
        <button type="button" className="btn-ghost btn-sm" onClick={() => onSelectTab?.('saved')}>Open saved jobs</button>
        <select
          value={boardFilter}
          onChange={(e) => setBoardFilter(e.target.value)}
          aria-label="Board"
          style={{ padding: '7px 12px', border: '1.5px solid var(--border)', borderRadius: 999, background: 'var(--card)', fontWeight: 600, color: 'var(--navy)' }}
        >
          <option>All boards</option>
          {BOARDS.map((b) => <option key={b}>{b}</option>)}
        </select>
      </div>

      <div className="toolbar bulk-bar">
        <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontWeight: 600, color: 'var(--navy)' }}>
          <input
            type="checkbox"
            checked={visible.length > 0 && selectedVisible >= Math.min(visible.length, MAX_BULK)}
            onChange={selectAll}
            aria-label="Select all"
          />
          Select all
        </label>
        {supported.length > 0 && <button type="button" className="btn btn-outline btn-sm" onClick={() => {
          const picks = [...supported].sort((a,b) => (b.matchScore ?? b.match ?? 0) - (a.matchScore ?? a.match ?? 0)).slice(0, MAX_BULK);
          setSelected(new Set(picks.map(j=>j.id)));
          setConfirming(true);
        }}>Review top {Math.min(supported.length,MAX_BULK)} auto-apply matches</button>}
        <span className="small muted">{selectedJobs.length} of up to {MAX_BULK} selected</span>
        <button type="button" className="btn-ghost btn-sm" disabled={selected.size === 0} onClick={() => setSelected(new Set())}>Clear selection</button>
        <span className="spacer" />
        <button
          type="button"
          className="btn btn-sm"
          disabled={selectedJobs.length === 0}
          onClick={() => setConfirming(true)}
        >
          {selectedJobs.length ? 'Review selection (' + selectedJobs.length + ')' : 'Select jobs to apply'}
        </button>
      </div>

      {confirming && (
        <div className="card" style={{ marginBottom: 20 }} ref={confirmRef}>
          <h3>Review selection</h3>
          <ul>{selectedJobs.map(job => <li key={job.id}>
            <strong>{job.title}</strong> · {job.company} · {job.location} · {eligible(job) ? 'Auto-apply' : 'Review required'}
            <button type="button" className="btn-ghost btn-sm" onClick={()=>toggle(job.id)}>Remove</button>
          </li>)}</ul>
          <p>
            Prepare <strong>{selectedJobs.length} job{selectedJobs.length === 1 ? '' : 's'}</strong>
            {autoJobs.length > 0 && <> — <strong>{autoJobs.length * CREDITS_PER_APPLICATION} credits</strong> maximum, charged only for confirmed submissions</>}
            {needsAccount.length > 0 && <> · {needsAccount.length} stay with you to submit on the posting (no charge, no board password)</>}
            {user ? ` (balance: ${user.credits ?? 0})` : ''}?
          </p>
          <p className="small">Jobfinda will tailor your resume, write a cover letter and fill in the details it knows. Review everything before sending. Preparing applications is free.</p>
          {needsAccount.length > 0 && (
            <p className="small">
              <AlertIcon size={14} /> Open these listings yourself to finish with the prepared materials. {needsAccount.map((j) => j.title).join(', ')}
            </p>
          )}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn" disabled={!selectedJobs.length} onClick={doApply}>{selectedJobs.length > 1 ? `Prepare my ${selectedJobs.length} applications` : 'Prepare my application'}</button>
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
              {run.status === 'done' ? 'Application results' : run.phase === 'awaiting_approval' ? 'Review your applications before sending' : run.phase === 'needs_live' ? 'Complete your application' : `Processing ${run.total} selected`}
            </h3>
            {run.status !== 'done' && <span className="pill pill-blue">{run.phase === 'awaiting_approval' ? 'Needs approval' : run.phase === 'needs_live' ? 'Your turn' : 'Live'}</span>}
          </div>
          <div className="progress-track" style={{ marginTop: 12 }}>
            <div className="progress-fill" style={{ width: `${run.total ? Math.floor((confirmed / run.total) * 100) : 0}%` }} />
          </div>
          <p className="small muted" style={{ marginTop: 8 }}>
            {confirmed} of {run.total} submissions confirmed · {run.creditsCharged || 0} credits used (5 per submitted application)
          </p>
          {needsClickCount > 0 && (
            <div className="needs-login-banner">
              <AlertIcon size={18} />
              <div>
                <strong>{needsClickCount} application{needsClickCount === 1 ? '' : 's'} ready — needs your click</strong>
                <span> — the filled answers, resume, and cover letter are saved with the direct apply link. Nothing was sent, and no credits were charged.</span>
              </div>
            </div>
          )}
          {selfSubmitCount > 0 && (
            <div className="needs-login-banner">
              <AlertIcon size={18} />
              <div>
                <strong>{selfSubmitCount} application{selfSubmitCount === 1 ? '' : 's'} ready for you to submit</strong>
                <span> — Jobfinda does not store LinkedIn or Indeed passwords and did not send these. Open the posting and apply there yourself. No credits were charged.</span>
              </div>
            </div>
          )}
          <div className="live-job-list">
            {runItems.map((item) => {
              const job = item.job || jobs.find((j) => j.id === item.jobId) || {};
              const board = sourceLabel(job.source || item.job?.source);
              const isNeedsLogin = item.status === 'needs_account';
              const isLiveForm = item.status === 'needs_captcha' || item.status === 'needs_live';
              const isAsking = (item.questions || []).length > 0;
              const awaitingItem = /approval/i.test(item.reason || '');
              const isCurrent = item.status === 'working' && !awaitingItem;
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
                    {isAsking && <span className="pill pill-amber"><AlertIcon size={13} /> Needs your answer</span>}
                    {isLiveForm && <span className="pill pill-amber"><AlertIcon size={13} /> {item.status === 'needs_captcha' ? 'Solve the captcha' : 'Needs your input'}</span>}
                    {isNeedsLogin && !isAsking && <span className="pill pill-amber"><AlertIcon size={13} /> {/needs your click/i.test(item.reason || '') ? 'Ready — needs your click' : 'Submit it yourself'}</span>}
                    {awaitingItem && <span className="pill pill-amber">Waiting for approval</span>}
                    {isCurrent && <span className="pill pill-blue">Preparing…</span>}
                    {item.status === 'queued' && <span className="pill">Waiting</span>}
                    {isFailed && <span className="pill pill-red">Failed</span>}
                    {isSkipped && <span className="pill">Already applied</span>}
                  </div>
                  <ol className="live-steps">
                    {LIVE_STEPS.map((step, idx) => {
                      const doneStep = isDone || (item.stepIndex ?? -1) > idx || ((isNeedsLogin || isLiveForm) && idx < LIVE_STEPS.length - 1);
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
                  {isAsking && (
                    <ApplicationQuestions
                      questions={item.questions}
                      idPrefix={`run-${item.applicationId}`}
                      disabled={dirty[item.applicationId] || answering === item.applicationId}
                      onSubmit={(answers) => submitAnswers(item, answers)}
                    />
                  )}
                  {isLiveForm && item.applicationId && (
                    <LiveForm jobTitle={job.title} company={job.company}
                      applicationId={item.applicationId}
                      kind={item.status === 'needs_captcha' ? 'captcha' : (item.liveKind || 'review')}
                      onDone={() => api.getBulkRun(run.id).then((data) => { setRun(data.run); setRunItems(data.items || []); }).catch(() => {})}
                    />
                  )}
                  {(isNeedsLogin || awaitingItem) && !isLiveForm && item.coverLetter && (
                    <LetterEditor id={item.applicationId} letter={item.coverLetter} onDirty={setDirty} locked={approving || !!answering}
                      onSaved={coverLetter => setRunItems(old => old.map(i => i.applicationId === item.applicationId ? { ...i, coverLetter } : i))} />
                  )}
                  {isNeedsLogin && !isAsking && /needs your click/i.test(item.reason || '') && (
                    <AnswerCopies fields={item.fields} resumeId={item.resumeId} reason={item.reason} />
                  )}
                  {isNeedsLogin && !isAsking && (item.applyUrl || job.url) && (
                    <div className="needs-login-actions">
                      <a className="btn btn-outline btn-sm" href={item.applyUrl || job.url} target="_blank" rel="noreferrer">
                        {/needs your click/i.test(item.reason || '') ? 'Open application form' : 'Open posting and submit yourself'} <ExternalIcon size={14} />
                      </a>
                    </div>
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
          {runError && !(run.status==='done' && runItems.length && runItems.every(item=>item.status==='submitted')) && <div className="error" ref={runErrorRef} role="alert">{runError}</div>}
          {run.phase === 'awaiting_approval' && run.status !== 'done' && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
              <p className="small" style={{flexBasis:'100%'}}>Nothing sent yet. Only supported applications can be sent here. Each confirmed submission costs 5 credits. Check Job History if confirmation is delayed.</p>
              {runItems.length === 1 && runItems[0].browserAvailable && <>
                <p className="small" style={{flexBasis:'100%'}}>Open the employer form with your details filled in. You can finish missing answers before handing control back. The employer may save entries as you type.</p>
                <button type="button" className="btn btn-outline btn-sm" disabled={approving || dirty[runItems[0].applicationId]} onClick={() => approveRun(true)}>Review employer’s form</button>
              </>}
              <button type="button" className="btn btn-sm" disabled={approving || runItems.some(i => dirty[i.applicationId])} onClick={() => approveRun(false)}>{approving ? 'Working…' : runItems.some(i => i.browserAvailable || i.job?.applyType === 'email')
                ? (runItems.length === 1 ? 'Submit my application' : 'Submit eligible applications')
                : 'Continue to manual steps'}</button>
              <button type="button" className="btn btn-outline btn-sm" disabled={approving} onClick={cancelRun}>Cancel — don’t submit</button>
            </div>
          )}
          {run.status === 'done' && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => { setDirty({}); setRun(null); setRunItems([]); }}>Close progress</button>
              <button type="button" className="btn-ghost btn-sm" onClick={() => onSelectTab('history')}>View Job History</button>
            </div>
          )}
        </div>
      )}

      {loading && jobs.length === 0 ? (
        <p className="muted">Scanning LinkedIn, Indeed, ZipRecruiter and more…</p>
      ) : visible.length === 0 ? (
        <div className="card">
          <p style={{ marginBottom: 4 }}><strong>{filter === 'auto' ? 'No auto-apply listings in these results' : filter === 'saved' ? 'No saved jobs' : filter === 'strong' ? 'No jobs at 70% or above' : scanInfo ? 'No matching jobs found for that search' : 'No jobs scanned yet'}</strong></p>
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
          const reasons = Array.isArray(job.matchReasons) ? job.matchReasons : [];
          const descExpanded = expandedDesc.has(job.id);
          // Two separate links: the board posting ("View posting") and,
          // when the posting routes to an ATS form, that form ("Open
          // application form"). serializeJob already returns the board
          // URL as `url` when a listingUrl exists.
          const viewUrl = job.listingUrl || job.url;
          const applyUrl = job.applyUrl && job.applyUrl !== viewUrl ? job.applyUrl : null;
          const boardWithoutForm = (job.applyType || '') === 'board' && !job.canAutoSubmit;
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
                {descriptionPoints(job).length > 0 && (
                  <ul className="job-points">
                    {descriptionPoints(job).map((point, idx) => {
                      const long = point.length > DESCRIPTION_PREVIEW;
                      const shown = !long || descExpanded ? point : `${point.slice(0, DESCRIPTION_PREVIEW).trimEnd()}…`;
                      return (
                        <li key={idx}>
                          <CheckIcon size={15} />
                          <span>{shown}{' '}
                            {long && (
                              <button
                                type="button"
                                className="btn-ghost btn-sm"
                                style={{ padding: '0 2px' }}
                                onClick={() => setExpandedDesc((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(job.id)) next.delete(job.id);
                                  else next.add(job.id);
                                  return next;
                                })}
                              >
                                {descExpanded ? 'Show less' : 'Show more'}
                              </button>
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {match != null && <span className="pill pill-green">{match}% match</span>}
                  <span className="pill">{sourceLabel(job.source)}</span>
                  {job.autoSubmitEnabled && job.canAutoSubmit && <span className="pill pill-green">Auto-apply supported</span>}
                  {salary(job) && <span className="pill pill-grey">{salary(job)}</span>}
                  {(job.applyType || '') === 'board' && !job.canAutoSubmit && <span className="pill pill-amber">Needs your board account</span>}
                  {job.closed && <span className="pill pill-amber">Posting may be closed</span>}
                </div>
                {match != null && reasons.length > 0 && (
                  <p className="small muted" style={{ margin: '6px 0 0' }}>Why {match}%: {reasons.join(' · ')}</p>
                )}
                {job.closed && (
                  <p className="small muted" style={{ margin: '4px 0 0' }}>The listing text says applications are closed or the role is filled. Check the posting before applying.</p>
                )}
              </div>
              <div className="job-actions">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => toggleSave(job)}
                >
                  {saved.has(job.id) ? <>Saved <CheckIcon size={14} /></> : 'Save'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => applyLive(job)}
                >
                  <PlayIcon size={15} /> {job.autoSubmitEnabled && job.canAutoSubmit ? 'Apply for me · 5 credits' : 'Prepare application'}
                </button>
                {applyNotice && applyNotice.jobId === job.id && (
                  <div className="error" role="alert" style={{ margin: '4px 0 0', width: '100%' }}>
                    You need {CREDITS_PER_APPLICATION} credits to apply live with the agent (balance: {user?.credits ?? 0}).{' '}
                    <button type="button" className="btn-ghost btn-sm" onClick={() => onSelectTab?.('credits')}>Go to Credits</button>
                  </div>
                )}
                {job.url && (
                  <a className="btn-ghost btn-sm job-view-link" href={viewUrl} target="_blank" rel="noreferrer">
                    View posting <ExternalIcon size={14} />
                  </a>
                )}
                {applyUrl && (
                  <a className="btn-ghost btn-sm job-view-link" href={applyUrl} target="_blank" rel="noreferrer">
                    Open application form <ExternalIcon size={14} />
                  </a>
                )}
                {boardWithoutForm && (
                  <button
                    type="button"
                    className="btn-ghost btn-sm job-view-link"
                    disabled={resolvingAts.has(job.id)}
                    onClick={() => checkDirectForm(job)}
                    title="Check whether this posting links to a direct employer application form"
                  >
                    {resolvingAts.has(job.id) ? 'Checking…' : 'Check for direct apply form'}
                  </button>
                )}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
