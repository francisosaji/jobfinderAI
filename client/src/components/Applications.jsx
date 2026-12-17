import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { sourceLabel, statusLabel, formatHistoryDate, parseHistoryDate } from '../lib/jobLabels.js';
import { ChevronDownIcon, ChevronUpIcon, ExternalIcon } from '../lib/icons.jsx';
import ApplicationQuestions, { answerableQuestions } from './ApplicationQuestions.jsx';
import LiveForm, { AnswerCopies, LetterEditor } from './LiveHandoff.jsx';

import './history.css';

const groups = ['Submitted','Ready to submit','Needs your attention','Awaiting confirmation','Archived'];
const live = a => ['needs_live','needs_captcha'].includes(a.status);
// Pending confirmation = needs_verification (a click may have happened,
// no receipt seen) or the server's reviewState='verify'. Decided by the
// single status machine + reason_code — never by matching text in
// failure_reason.
const pending = a => a.status === 'needs_verification' || a.reviewState === 'verify' || a.awaitingReceipt;
const supported = a => a.packet?.job?.autoSubmitEnabled && a.packet?.job?.canAutoSubmit;
function group(a) {
  if (a.status === 'submitted') return groups[0];
  if (pending(a)) return groups[3];
  if (a.archived) return groups[4];
  if (a.status === 'in_review' && !a.failureReason && !a.packet?.unknownQuestions?.length &&
      supported(a) && stageOf(a)==='Ready') return groups[1];
  return groups[2];
}
const dateOf = a => parseHistoryDate(a.submittedAt || a.createdAt) || new Date(NaN);
const STAGES = ['Ready', 'Applied', 'Interviewing', 'Offer', 'Rejected'];


function stageOf(a) {
  return a.stage || (a.status === 'submitted' ? 'Applied' : 'Ready');
}

function nextStep(a) {
  if (live(a)) return 'Resume form';
  if (stageOf(a) !== 'Ready') return 'Check status';
  if (a.reviewState === 'reopen') return 'Reopen for review';
  if (a.status === 'needs_verification') return 'Check with employer';
  if (a.status === 'needs_click' && a.reasonCode === 'board_login_required') return 'Job board';
  if (a.status === 'needs_answers') return 'Answer questions';
  if (['failed','cancelled'].includes(a.status)) return 'Retry preparation';
  if (a.status === 'in_review' && a.packet?.unknownQuestions?.some(q=>q?.key && q.type!=='file' && q.key!=='resume')) return 'Answer questions';
  if (a.status === 'needs_click') return 'Check with employer';
  return 'Review form';
}

const guidance = {
  'Reopen for review':'Start a fresh browser session with your saved details. Check for an employer receipt first. Reopening costs no credits and stops before submission.',
  'Job board':'Open the posting and finish on the job board. Sign in there if requested. Never enter your job-board password in Jobfinda.',
  'Check with employer':'Check your email and employer portal before continuing. Jobfinda cannot safely retry this attempt automatically.',
  'Answer questions':'Complete the required answers below. Saving and submitting can send this application and costs 5 credits once confirmed.',
  'Review form':'Check your saved materials. If approval is unavailable, finish directly on the employer site.',
  'Retry preparation':'Rebuild this draft for review without sending an application.',
  'Resume form':'Finish the open form below. Check all required answers before continuing.',
  'Check status':'Your tracking stage has changed. Check your employer receipt before applying again.'
};

export default function Applications({ refreshUser, onHistoryChange }) {
  const [tab, setTab] = useState(groups[0]);
  const [search, setSearch] = useState('');
  const [step, setStep] = useState('');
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
      if (match) { setStep(''); setDay(''); filterStage(''); setSearch(''); setTab(group(match)); expand(match.id); check([]); }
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

  const visible = history.filter(a => group(a) === tab && (!step || nextStep(a)===step) &&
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
        (changed < selection.length ? 'Some records changed. Review them again.' : archived ? 'Check Ready to submit or Needs your attention.' : 'Restore anytime from Archived.'));
      check([]); await load();
    } catch (err) { setError(err.message); }
    finally { setAnswering(''); }
  };
  const reopen = async a => {
    if (answering || dirty[a.id] || a.reviewState !== 'reopen') return;
    setAnswering(a.id); setError(''); announce('Opening the employer form for review…');
    try {
      const result = await api.reopenForm(a.id);
      announce(live(result.application || {}) ? 'Form reopened. Review it below.' :
        result.explanation || 'Check the updated instructions for this application.');
    } catch (err) {
      announce(''); setError(err.message || 'Unable to reopen this form.');
    } finally {
      await load(a.id);
      setAnswering('');
    }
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

  // Confirmed means the employer confirmed receipt (confirmation stored
  // on the row). A row that is merely "submitted" in Jobfinda without
  // a confirmation does not count — Dec 15, 2026.
  const submitted = history.filter((h) => h.status === 'submitted' && h.hasConfirmation);
  const interviewing = history.filter((h) => stageOf(h) === 'Interviewing').length;
  const offers = history.filter((h) => stageOf(h) === 'Offer').length;
  const totalCredits = history.reduce((sum, h) => sum + (h.creditsCharged ?? h.creditsUsed ?? h.credits ?? 0), 0);
  // Only confirmed submissions count — the other groups are explained
  // here so "X confirmed" is never read as "X applied".
  const needsAction = history.filter((h) => group(h) === groups[2]).length;
  const awaitingConfirmation = history.filter((h) => group(h) === groups[3]).length;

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
      // Branch on the decision the server returns instead of silently
      // reloading History: a hold must tell the user which gate stopped it.
      const result = await api.submitDraft(app.jobId);
      if (result?.needsLive) {
        announce('Form reopened — finish it below, then choose Continue to submit.');
      } else if (result?.needsAnswers) {
        announce('More answers are needed — see the questions below.');
      } else if (result?.needsVerification || result?.application?.status === 'needs_verification') {
        announce('A click may have submitted this application, but no receipt was seen. Check with the employer before trying again — it is in Pending confirmation.');
      } else if (result?.application?.status === 'submitted' && result.application.hasConfirmation) {
        announce(`Submitted — ${result.application.confirmation?.text || 'the employer confirmed receipt'}. 5 credits charged.`);
      } else if (result?.explanation) {
        setError(`${result.reasonCode ? `[${result.reasonCode}] ` : ''}${result.explanation}`);
      }
      await load(app.id);
    } catch (err) { setError(err.message); }
    finally { setAnswering(''); }
  };

  // Verify a needs_verification row: the user checked with the employer.
  // received=true -> submitted (user-attested, no extra charge);
  // received=false -> failed (safe to retry).
  const verify = async (app, received) => {
    setAnswering(app.id);
    setError('');
    try {
      const result = await api.verifyApplication(app.id, { received });
      announce(received
        ? 'Marked as submitted from your confirmation with the employer. No extra credits were charged.'
        : 'Marked as not received — this application can be retried safely.');
      await load(app.id);
      void result;
    } catch (err) { setError(err.message || 'Could not verify this application.'); }
    finally { setAnswering(''); }
  };

  // Full attempt audit trail for the expanded row (steps actually
  // completed, per attempt) — fetched on demand from GET /applications/:id.
  const [detail, setDetail] = useState(null);
  useEffect(() => {
    if (!expanded) { setDetail(null); return; }
    let cancelled = false;
    api.getApplication(expanded).then((d) => { if (!cancelled) setDetail(d); }).catch(() => { if (!cancelled) setDetail(null); });
    return () => { cancelled = true; };
  }, [expanded]);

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
      {(needsAction > 0 || awaitingConfirmation > 0) && (
        <p className="small muted" style={{ marginTop: -8 }}>
          Only confirmed submissions count above. {needsAction > 0 && `${needsAction} need action from you (see “Needs your attention”). `}
          {awaitingConfirmation > 0 && `${awaitingConfirmation} are awaiting confirmation — check for an employer receipt before applying again; they have not been charged.`}
          {' '}Times are shown in your local time.
        </p>
      )}
      <section className="jh" aria-label="Application history">
        <nav aria-label="Application groups">
          {groups.map(g => <button disabled={editing || !!answering} key={g} aria-pressed={tab===g} onClick={() => {
            setTab(g); check([]); expand(''); announce(''); setSearch(''); setStep(''); setDay(''); filterStage('');
          }}>{g} <b>{history.filter(a => group(a)===g).length}</b></button>)}
        </nav>
        <div className="jh-tools">
          <input disabled={editing} type="search" aria-label="Search company or role" placeholder="Search company or role" value={search} onChange={e=>{setSearch(e.target.value);check([]);}} />
          {tab===groups[2] && <select aria-label="Filter by next step" disabled={editing || !!answering} value={step} onChange={e=>{setStep(e.target.value);check([]);}}>
            <option value="">All next steps</option>
            {Object.keys(guidance).map(key=>{
              const count = history.filter(a=>group(a)===tab && nextStep(a)===key).length;
              return count ? <option key={key} value={key}>{key} ({count})</option> : null;
            })}
          </select>}
          <select disabled={editing} aria-label="Filter by stage"  value={stage} onChange={e=>{filterStage(e.target.value);check([]);}}>
            <option value="">All stages</option>{STAGES.map(s=><option key={s}>{s}</option>)}
          </select>
          <input disabled={editing} aria-label="Filter by date" type="date" value={day} onChange={e=>{setDay(e.target.value);check([]);}} />
          <button disabled={editing} className="btn-ghost btn-sm" onClick={()=>{setStep(''); setDay('');filterStage('');setSearch('');check([]);}}>Reset</button>
        </div>
        <p className="small muted">{[
          'Only confirmed applications count toward credits.',
          'Review your answers before approving a submission.',
          'Filter by next step and open a job to continue. Checkboxes are for archiving only.',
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
              <button disabled={editing || !!answering} aria-expanded={open} onClick={()=>expand(open?'':a.id)}>
                <span><strong>{a.job?.title}</strong><small>{a.job?.company} · {sourceLabel(a.job?.source)}{a.origin==='scheduled'?' · Scheduled':''}</small></span>
                <span className="jh-tag">{done ? stageOf(a) : archived ? 'Archived' : pending(a) ? 'Check receipt' : group(a)===groups[1] ? 'Review draft' : nextStep(a)}</span>
                <small>{formatHistoryDate(a.submittedAt || a.createdAt)} · {a.creditsCharged || 0} credits</small>
                {open ? <ChevronUpIcon size={16}/> : <ChevronDownIcon size={16}/>}
              </button>
            </div>
            {open && <div className="jh-body">
              {archived && <p>Select this job and choose Restore selected to continue.</p>}
              {tab===groups[2] && <div style={{background:'var(--blue-soft)',padding:14,borderRadius:12,marginBottom:12}}>
                <strong>{nextStep(a)}</strong>
                <p style={{margin:'6px 0 10px'}}>{guidance[nextStep(a)]}</p>
                {a.reviewState==='reopen' && !held && <button type="button" className="btn btn-sm"
                  disabled={!!answering || editing} onClick={()=>reopen(a)}>
                  {answering===a.id?'Opening…':'Reopen for review'}
                </button>}
                {['Job board','Check with employer','Review form'].includes(nextStep(a)) && (a.packet?.applyUrl || a.job?.url) &&
                  <>
                    <a className="btn btn-outline btn-sm" href={a.job?.url || a.packet?.applyUrl} target="_blank" rel="noreferrer">View posting <ExternalIcon size={14} /></a>{' '}
                    {a.packet?.applyUrl && a.packet.applyUrl !== a.job?.url &&
                      <a className="btn btn-outline btn-sm" href={a.packet.applyUrl} target="_blank" rel="noreferrer">Open application form <ExternalIcon size={14} /></a>}
                  </>}
              </div>}
              {a.status === 'needs_verification' && (
                <div style={{background:'#fff7ed',padding:14,borderRadius:12,marginBottom:12}}>
                  <strong>Check with the employer</strong>
                  <p style={{margin:'6px 0 10px'}}>A click may have submitted this application, but no receipt was seen. Do not retry it until you have checked with the employer — it may already be in. No credits were charged.</p>
                  <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
                    <button type="button" className="btn btn-sm" disabled={!!answering} onClick={()=>verify(a, true)}>
                      {answering===a.id?'Saving…':'Employer received it'}
                    </button>
                    <button type="button" className="btn btn-outline btn-sm" disabled={!!answering} onClick={()=>verify(a, false)}>
                      Not received
                    </button>
                  </div>
                </div>
              )}
              {!done && a.failureReason && <details><summary>Why did this stop?</summary><p>{a.failureReason}</p>
                {a.diagnostics?.reason && <p className="small muted">Stopped at: {a.diagnostics.stage || 'submit'} — {a.diagnostics.reason}{a.diagnostics.error ? ` — ${a.diagnostics.error}` : ''}</p>}
              </details>}
              {a.reasonCode && !done && <p className="small muted">Reason: {a.reasonCode}</p>}
              {detail && detail.application?.id === a.id && (detail.attempts || []).length > 0 && (
                <details><summary>Attempt history ({detail.attempts.length})</summary>
                  {detail.attempts.map((att) => (
                    <div key={att.id} className="small" style={{margin:'8px 0'}}>
                      <strong>{att.kind}</strong> · {att.outcome || att.stage || 'in progress'}
                      {att.reasonCode ? ` · ${att.reasonCode}` : ''}
                      {att.creditsCharged ? ` · ${att.creditsCharged} credits` : ''}
                      <ol style={{margin:'4px 0 0',paddingLeft:18}}>
                        {(att.steps || []).map((s) => (
                          <li key={s.key}>{s.label} — {s.status}{s.reasonCode ? ` (${s.reasonCode})` : ''}</li>
                        ))}
                      </ol>
                    </div>
                  ))}
                </details>
              )}
              {done && a.confirmation?.text && <p className="small">Employer confirmation: {a.confirmation.text}{a.confirmation.at ? ` · ${new Date(a.confirmation.at).toLocaleString()}` : ''}</p>}
              {done && !a.hasConfirmation && <p className="small">No employer confirmation was recorded for this application — check with the employer before applying again.</p>}
              {pending(a) && <p>Check for an employer receipt. Avoid sending the application twice.</p>}
              {!archived && !held && ['failed','cancelled'].includes(a.status) && <button className="btn btn-sm" disabled={!!answering} onClick={()=>retry(a)}>Retry preparation only</button>}
              {!archived && !held && <>
                {a.coverLetter && ['in_review','needs_answers','needs_click'].includes(a.status) && (
                  <LetterEditor id={a.id} letter={a.coverLetter} onDirty={setDirty} locked={!!answering}
                    onSaved={coverLetter => setHistory(old => old.map(h => h.id === a.id ? { ...h, coverLetter } : h))} />
                )}
                {a.status === 'in_review' && (
                  <details open={selected || group(a)===groups[1]} style={{ padding: 12, background: 'var(--blue-soft)', borderRadius: 12 }}>
                    <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Review application</summary>
                    <p style={{whiteSpace:'pre-wrap'}}>{a.packet?.resumeTailored}</p>
                    <AnswerCopies fields={a.packet?.fields} resumeId={a.resumeId} />
                    {!direct && a.origin !== 'scheduled' && <p>Auto-apply unavailable. Use the posting link to finish on the employer site.</p>}
                    {!a.packet?.unknownQuestions?.length && (direct || a.origin === 'scheduled') && <button type="button" className="btn btn-sm" disabled={!!answering || dirty[a.id]} onClick={() => submitDraft(a)}>Submit my application · 5 credits</button>}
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
                {['needs_click'].includes(a.status) && (
                  <AnswerCopies fields={a.packet?.fields} resumeId={a.resumeId || a.packet?.resumeId} reason={pending(a) ? 'Verify the employer receipt before proceeding.' : undefined} />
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
                  style={{ padding: '8px 12px', border: '1.5px solid var(--border)', borderRadius: 10, background: 'var(--card)', fontWeight: 600, color: 'var(--navy)' }}
                >
                  {STAGES.map((s) => <option key={s}>{s}</option>)}
                </select>
              </div>
            </>}
            {a.coverLetter && (archived || held || !['in_review','needs_answers','needs_click'].includes(a.status)) && (
              <div style={{ marginTop: 12 }}>
                <button type="button" className="btn-ghost btn-sm" onClick={() => {
                  // Cover letters used to open scrolled mid-letter (Dec 14).
                  // Open at the top of the letter, every time.
                  const opening = !openCover[a.id];
                  setOpenCover((o) => ({ ...o, [a.id]: opening }));
                  if (opening) requestAnimationFrame(() => document.getElementById(`cover-${a.id}`)?.scrollIntoView({ block: 'start' }));
                }}>
                  {openCover[a.id] ? 'Hide cover letter' : a.status === 'submitted' ? 'View application cover letter' : 'Preview draft cover letter'} {openCover[a.id] ? <ChevronUpIcon size={14} /> : <ChevronDownIcon size={14} />}
                </button>
                {openCover[a.id] && <p id={`cover-${a.id}`} className="small" style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}>{a.coverLetter}</p>}
              </div>
            )}
            {!(tab===groups[2] && ['Job board','Check with employer','Review form'].includes(nextStep(a))) && (a.packet?.applyUrl || a.job?.url) && a.status !== 'needs_captcha' && a.status !== 'needs_live' && (
              <p className="small" style={{ margin: '10px 0 0' }}>
                <a href={a.job?.url || a.packet?.applyUrl} target="_blank" rel="noreferrer">{a.status === 'needs_click' ? 'View posting' : 'Reopen posting'} <ExternalIcon size={14} /></a>
                {a.packet?.applyUrl && a.packet.applyUrl !== a.job?.url && (
                  <>{' · '}<a href={a.packet.applyUrl} target="_blank" rel="noreferrer">Open application form <ExternalIcon size={14} /></a></>
                )}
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
