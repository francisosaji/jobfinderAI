import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { sourceLabel } from '../lib/jobLabels.js';
import { ChevronDownIcon, ChevronUpIcon, ExternalIcon } from '../lib/icons.jsx';
import ApplicationQuestions, { answerableQuestions } from './ApplicationQuestions.jsx';
import LiveForm, { AnswerCopies, LetterEditor } from './LiveHandoff.jsx';

import './history.css';

const groups = ['Submitted','Ready to submit','Action required','Pending confirmation','Archived'];
const live = a => ['needs_live','needs_captcha'].includes(a.status);
const pending = a => a.awaitingReceipt || /unconfirmed|check for a receipt/i.test(a.failureReason || '');
const supported = a => a.packet?.job?.autoSubmitEnabled && a.packet?.job?.canAutoSubmit;
function group(a) {
  if (a.status === 'submitted') return groups[0];
  if (pending(a)) return groups[3];
  if (a.archived) return groups[4];
  if (a.status === 'in_review' && !a.failureReason && !a.packet?.unknownQuestions?.length &&
      supported(a) && stageOf(a)==='Ready') return groups[1];
  return groups[2];
}
const dateOf = a => new Date((a.submittedAt || a.createdAt || '').replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)$/, '$1T$2Z'));
const STAGES = ['Ready', 'Applied', 'Interviewing', 'Offer', 'Rejected'];

function statusLabel(a) {
  if (a.status === 'submitted') return 'Applied';
  if (a.status === 'needs_account') return 'Needs your account';
  if (a.status === 'needs_click') return 'Ready — needs your click';
  if (a.status === 'needs_captcha') return 'Solve the captcha';
  if (a.status === 'needs_live') return 'Finish in JobFinda';
  if (a.status === 'in_review') return 'Ready';
  if (a.status === 'failed') return 'Failed';
  if (a.status === 'cancelled') return 'Cancelled';
  return a.status || 'Ready';
}

function stageOf(a) {
  return a.stage || (a.status === 'submitted' ? 'Applied' : 'Ready');
}

export default function Applications({ refreshUser, onHistoryChange }) {
  const [tab, setTab] = useState(groups[0]);
  const [search, setSearch] = useState('');
  const [day, setDay] = useState('');
  const [stage, filterStage] = useState('');
  const [checked, check] = useState([]);
  const [expanded, expand] = useState('');
  const [message, announce] = useState('');
  const requestId = React.useRef(0);
  const reviewed = React.useRef(null);
  const [dirty, setDirty] = useState({});
  const editing = !!dirty[expanded];
  const [history, setHistory] = useState([]);
  const reviewId = new URLSearchParams(window.location.search).get('review');
  useEffect(() => {
    const match = history.find(a => a.jobId === reviewId);
    if (match && reviewed.current !== reviewId) {
      reviewed.current = reviewId;
      setTab(group(match)); expand(match.id);
      requestAnimationFrame(() => document.getElementById('draft-' + reviewId)?.scrollIntoView({block:'center'}));
    }
  }, [history,reviewId]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openCover, setOpenCover] = useState({});
  const [answering, setAnswering] = useState('');

  const load = async (focusId) => {
    const seq = ++requestId.current;
    try {
      const {applications: rows} = await api.getHistory();
      if (seq !== requestId.current) return;
      setHistory(rows);
      onHistoryChange?.(rows);
      const match = rows.find(a => a.id === (focusId || expanded) && (focusId || history.some(b => b.id === a.id && live(b) && group(a)!==group(b))));
      if (match) { setDay(''); filterStage(''); setSearch(''); setTab(group(match)); expand(match.id); check([]); }
      if (focusId || rows.some(a => a.status === 'submitted' && history.some(b => b.id===a.id && live(b)))) refreshUser?.();
    } catch (err) { setError(err.message || 'Could not load Job History.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (answering || !history.some(live)) return;
    const timer = setInterval(() => { if (!document.hidden) load(); },15000);
    return () => clearInterval(timer);
  }, [history,answering,expanded]);

  const visible = history.filter(a => group(a) === tab &&
    (!stage || stageOf(a) === stage) && (!day || dateOf(a).toLocaleDateString('sv-SE') === day) &&
    [a.job?.title,a.job?.company,a.job?.source,statusLabel(a)].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const canSelect = a => !live(a) && !pending(a) && !a.submittedAt && !a.creditsCharged && a.status !== 'submitted' && !dirty[a.id];
  const eligible = visible.filter(canSelect).map(a => a.id).slice(0,500);
  const selection = eligible.filter(id => checked.includes(id));
  const archived = tab === groups[4];
  const archive = async () => {
    setAnswering('archive'); setError('');
    try {
      const {changed} = await api.archiveHistory(selection,!archived);
      announce((archived ? 'Restored ' : 'Archived ') + changed + ' of ' + selection.length + ' selected. ' +
        (changed < selection.length ? 'Some records changed. Review them again.' : archived ? 'Check Ready to submit or Action required.' : 'Restore anytime from Archived.'));
      check([]); await load();
    } catch (err) { setError(err.message); }
    finally { setAnswering(''); }
  };
  const retry = async a => {
    setAnswering(a.id); setError('');
    try {
      await api.retryDraft(a.id);
      await load(a.id);
      announce('Draft prepared again. Review before submitting.');
    } catch (err) { setError(err.message); }
    finally { setAnswering(''); }
  };

  const submitted = history.filter((h) => h.status === 'submitted');
  const interviewing = history.filter((h) => stageOf(h) === 'Interviewing').length;
  const offers = history.filter((h) => stageOf(h) === 'Offer').length;
  const totalCredits = history.reduce((sum, h) => sum + (h.creditsCharged ?? h.creditsUsed ?? h.credits ?? 0), 0);

  const waitForRun = async (runId) => {
    for (let i = 0; i < 120; i++) {
      const data = await api.getBulkRun(runId);
      if (!data.run || data.run.status === 'done') return data;
      const live = (data.items || []).some((item) => item.status === 'needs_captcha' || item.status === 'needs_live');
      if (live) return data;
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
    throw new Error('The application is still running. Check Job History in a moment.');
  };

  const submitDraft = async app => {
    setAnswering(app.id);
    setError('');
    try {
      await api.submitDraft(app.jobId);
      await load(app.id);
    } catch (err) { setError(err.message); }
    finally { setAnswering(''); }
  };

  const submitAnswers = async (app, answers) => {
    setAnswering(app.id);
    setError('');
    try {
      const data = await api.answerApplication(app.id, answers);
      if (data.run && data.run.status !== 'done') {
        const final = await waitForRun(data.run.id);
        const failed = (final.items || []).find((item) => item.jobId === app.jobId && item.status === 'failed');
        if (failed && failed.reason) setError(failed.reason);
      }
      await load(app.id);
    } catch (err) {
      setError(err.message || 'Could not save those answers.');
    } finally {
      setAnswering('');
    }
  };

  const setStage = async (app, stage) => {
    setHistory((prev) => prev.map((h) => (h.id === app.id ? { ...h, stage } : h)));
    try {
      await api.setApplicationStage(app.id, stage);
    } catch (err) {
      setError(err.message || 'Could not update status.');
      load();
    }
  };

  return (
    <div>
      <h1>Job History</h1>
      <p className="muted">{submitted.length} confirmed · {totalCredits} credits used · {interviewing} interviewing · {offers} offers</p>
      <section className="jh" aria-label="Application history">
        <nav aria-label="Application groups">
          {groups.map(g => <button disabled={editing} key={g} aria-pressed={tab===g} onClick={() => {
            setTab(g); check([]); expand(''); announce(''); setSearch(''); setDay(''); filterStage('');
          }}>{g} <b>{history.filter(a => group(a)===g).length}</b></button>)}
        </nav>
        <div className="jh-tools">
          <input disabled={editing} type="search" aria-label="Search company or role" placeholder="Search company or role" value={search} onChange={e=>{setSearch(e.target.value);check([]);}} />
          <select disabled={editing} aria-label="Filter by stage" value={stage} onChange={e=>{filterStage(e.target.value);check([]);}}>
            <option value="">All stages</option>{STAGES.map(s=><option key={s}>{s}</option>)}
          </select>
          <input disabled={editing} aria-label="Filter by date" type="date" value={day} onChange={e=>{setDay(e.target.value);check([]);}} />
          <button disabled={editing} className="btn-ghost btn-sm" onClick={()=>{setDay('');filterStage('');setSearch('');check([]);}}>Reset</button>
        </div>
        <p className="small muted">{[
          'Only confirmed applications count toward credits.',
          'Review your answers before approving a submission.',
          'Open a job to see what needs your attention. Active forms stay available during their session.',
          'Jobfinda checks open sessions for receipts. Verify any unresolved submission with the employer before trying again.',
          'Inactive drafts move here after seven days. Restoring a draft starts a new seven-day period.'
        ][groups.indexOf(tab)]}</p>
        {eligible.length > 0 && <div className="jh-tools">
          <label><input type="checkbox" checked={selection.length===eligible.length} onChange={e=>check(e.target.checked ? eligible : [])}/> Select all eligible ({eligible.length})</label>
          <button className="btn btn-outline btn-sm" disabled={editing || !selection.length || !!answering} onClick={archive}>{archived?'Restore':'Archive'} selected ({selection.length})</button>
        </div>}
        <div role="status">{message}</div>
        {error && <div role="alert" className="error">{error}</div>}
        {loading ? <p>Loading history…</p> : !visible.length ? <p className="card">{search||day||stage?'No matching jobs. Try resetting the filters.':'No jobs in this section.'}</p> :
        visible.map(a => {
          const questions = answerableQuestions(a.failureReason ? a : {...a, failureReason:'Additional answers needed'});
          const selected = a.jobId === reviewId;
          const direct = supported(a);
          const open = expanded === a.id;
          const done = a.status === 'submitted';
          const held = pending(a) || stageOf(a)!=='Ready';
          return (
          <div id={'draft-' + a.jobId} key={a.id} className="jh-row">
            <div className="jh-heading">
              {canSelect(a) && <input type="checkbox" aria-label={'Select '+a.job?.title} checked={selection.includes(a.id)} onChange={e=>check(e.target.checked ? [...selection,a.id] : selection.filter(id=>id!==a.id))}/>}
              <button disabled={editing} aria-expanded={open} onClick={()=>expand(open?'':a.id)}>
                <span><strong>{a.job?.title}</strong><small>{a.job?.company} · {sourceLabel(a.job?.source)}{a.origin==='scheduled'?' · Scheduled':''}</small></span>
                <span className="jh-tag">{done ? stageOf(a) : archived ? 'Archived' : pending(a) ? 'Check receipt' : group(a)===groups[1] ? 'Review draft' : questions.length ? 'Answer questions' : a.status==='in_review' ? 'Review form' : statusLabel(a)}</span>
                <small>{dateOf(a).toLocaleDateString()} · {a.creditsCharged || 0} credits</small>
                {open ? <ChevronUpIcon size={16}/> : <ChevronDownIcon size={16}/>}
              </button>
            </div>
            {open && <div className="jh-body">
              {archived && <p>Select this job and choose Restore selected to continue.</p>}
              {!done && a.failureReason && <p>{a.failureReason}</p>}
              {pending(a) && <p>Check for an employer receipt. Avoid sending the application twice.</p>}
              {!archived && !held && ['failed','cancelled'].includes(a.status) && <button className="btn btn-sm" disabled={!!answering} onClick={()=>retry(a)}>Retry preparation only</button>}
              {!archived && !held && <>
                {a.coverLetter && ['in_review','needs_account','needs_click'].includes(a.status) && (
                  <LetterEditor id={a.id} letter={a.coverLetter} onDirty={setDirty} locked={!!answering}
                    onSaved={coverLetter => setHistory(old => old.map(h => h.id === a.id ? { ...h, coverLetter } : h))} />
                )}
                {a.status === 'in_review' && (
                  <details open={selected} style={{ padding: 12, background: '#eff6ff', borderRadius: 12 }}>
                    <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Review application</summary>
                    <p style={{whiteSpace:'pre-wrap'}}>{a.packet?.resumeTailored}</p>
                    <AnswerCopies fields={a.packet?.fields} resumeId={a.resumeId} />
                    {!direct && a.origin !== 'scheduled' && <p>Auto-apply unavailable. Use the posting link to finish on the employer site.</p>}
                    {!a.packet?.unknownQuestions?.length && (direct || a.origin === 'scheduled') && <button type="button" className="btn btn-sm" disabled={!!answering || dirty[a.id]} onClick={() => submitDraft(a)}>Approve and submit · 5 credits</button>}
                  </details>
                )}
              </>}
              {!archived && <>
                {(a.status === 'needs_captcha' || a.status === 'needs_live') && (
                  <LiveForm
                    applicationId={a.id}
                    kind={a.status === 'needs_captcha' ? 'captcha' : (a.packet?.liveKind || 'review')}
                    onDone={() => load(a.id)}
                  />
                )}
                {['needs_click','needs_account'].includes(a.status) && (
                  <AnswerCopies fields={a.packet?.fields} resumeId={a.resumeId || a.packet?.resumeId} reason={a.failureReason} />
                )}
                {!held && questions.length > 0 && (
                  <ApplicationQuestions
                    questions={questions}
                    idPrefix={`hist-${a.id}`}
                    disabled={answering === a.id || dirty[a.id]}
                    onSubmit={(answers) => submitAnswers(a, answers)}
                  />
                )}
                {a.packet?.confirmation?.text && <p className="small" style={{ margin: '8px 0 0' }}>Confirmation: {a.packet.confirmation.text}</p>}
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor={`stage-${a.id}`} className="small">Status</label>
                <select
                  id={`stage-${a.id}`}
                  disabled={editing || !!answering}
                  value={stageOf(a)}
                  onChange={(e) => setStage(a, e.target.value)}
                  style={{ padding: '8px 12px', border: '1.5px solid var(--border)', borderRadius: 10, background: '#fff', fontWeight: 600, color: 'var(--navy)' }}
                >
                  {STAGES.map((s) => <option key={s}>{s}</option>)}
                </select>
              </div>
            </>}
            {a.coverLetter && (archived || held || !['in_review','needs_account','needs_click'].includes(a.status)) && (
              <div style={{ marginTop: 12 }}>
                <button type="button" className="btn-ghost btn-sm" onClick={() => setOpenCover((o) => ({ ...o, [a.id]: !o[a.id] }))}>
                  {openCover[a.id] ? 'Hide cover letter' : a.status === 'submitted' ? 'View application cover letter' : 'Preview draft cover letter'} {openCover[a.id] ? <ChevronUpIcon size={14} /> : <ChevronDownIcon size={14} />}
                </button>
                {openCover[a.id] && <p className="small" style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}>{a.coverLetter}</p>}
              </div>
            )}
            {(a.packet?.applyUrl || a.job?.url) && a.status !== 'needs_captcha' && a.status !== 'needs_live' && (
              <p className="small" style={{ margin: '10px 0 0' }}>
                <a href={a.packet?.applyUrl || a.job.url} target="_blank" rel="noreferrer">{a.status === 'needs_click' ? 'Open application form' : 'Reopen posting'} <ExternalIcon size={14} /></a>
              </p>
            )}
            </div>}
          </div>
        );
        })}
      </section>
    </div>
  );
}

