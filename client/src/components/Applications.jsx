import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { sourceLabel } from '../lib/jobLabels.js';
import { ChevronDownIcon, ChevronUpIcon, ExternalIcon } from '../lib/icons.jsx';
import ApplicationQuestions, { answerableQuestions } from './ApplicationQuestions.jsx';
import LiveForm, { AnswerCopies, LetterEditor } from './LiveHandoff.jsx';

// Job History (Muse v34) — summary pills, desktop table (Job / Date
// submitted / Status / Credits used), empty state, then the Application
// tracker: one card per application with a pipeline Status dropdown
// (Ready/Applied/Interviewing/Offer/Rejected), expandable cover letter and
// "Reopen posting" link.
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

export default function Applications() {
  const [dirty, setDirty] = useState({});
  const [history, setHistory] = useState([]);
  const reviewId = new URLSearchParams(window.location.search).get('review');
  const reviewLoaded = history.some(a => a.jobId === reviewId);
  useEffect(() => {
    if (reviewId && reviewLoaded) document.getElementById('draft-' + reviewId)?.scrollIntoView({ block: 'center' });
  }, [reviewId, reviewLoaded]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openCover, setOpenCover] = useState({});
  const [answering, setAnswering] = useState('');

  const load = () => api.getHistory()
    .then((data) => setHistory(data.applications || data.history || data || []))
    .catch((err) => setError(err.message || 'Could not load Job History.'))
    .finally(() => setLoading(false));

  useEffect(() => { load(); }, []);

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
      await load();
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
      await load();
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
      <p className="muted">Review drafts, finish employer forms and track confirmed submissions.</p>

      <div className="stats-strip" style={{ justifyContent: 'flex-start' }}>
        <div className="stat"><strong>{submitted.length}</strong><span>Submitted</span></div>
        <div className="stat"><strong>{history.length - submitted.length}</strong><span>Tracking</span></div>
        <div className="stat"><strong>{totalCredits}</strong><span>Credits used</span></div>
        {interviewing > 0 && <div className="stat"><strong>{interviewing}</strong><span>Interviewing</span></div>}
        {offers > 0 && <div className="stat"><strong>{offers}</strong><span>Offers</span></div>}
      </div>

      {loading ? (
        <p className="muted">Loading your Job History…</p>
      ) : error ? (
        <div className="error">{error}</div>
      ) : submitted.length === 0 ? (
        <div className="card" style={{ marginBottom: 24 }}>
          <h2 style={{ marginTop: 0 }}>Submitted</h2>
          <p style={{ marginBottom: 0 }}>0 submitted. Jobs you are only tracking are listed under Tracking below — they are not counted as applications.</p>
        </div>
      ) : (
        <div className="card" style={{ marginBottom: 24 }}>
          <h2 style={{ marginTop: 0 }}>Submitted ({submitted.length})</h2>
          <div className="table-wrap stacked-table">
            <table>
              <thead>
                <tr><th>Job</th><th>Date submitted</th><th>Status</th><th>Credits used</th></tr>
              </thead>
              <tbody>
                {submitted.map((h) => (
                  <tr key={h.id || `${h.jobId}-${h.createdAt}`}>
                    <td data-label="Job">
                      <strong>{h.job?.title || h.title || h.jobTitle}</strong>
                      <br /><span className="small muted">{h.job?.company || h.company} · {sourceLabel(h.job?.source || h.source)}</span>
                      {h.coverLetter && <details><summary>View cover letter</summary><p style={{whiteSpace:"pre-wrap"}}>{h.coverLetter}</p></details>}
                      {h.packet?.confirmation?.text && <p className="small">{h.packet.confirmation.text}</p>}
                      {h.origin === 'scheduled' && <><br /><span className="pill">Scheduled</span></>}
                    </td>
                    <td data-label="Date submitted">{h.submittedAt ? new Date(h.submittedAt).toLocaleDateString() : h.createdAt ? new Date(h.createdAt).toLocaleDateString() : '—'}</td>
                    <td data-label="Status">
                      <span className={`pill ${h.status === 'submitted' ? 'pill-green' : 'pill-amber'}`}>
                        {statusLabel(h)}
                      </span>
                    </td>
                    <td data-label="Credits used">{h.creditsCharged ?? h.creditsUsed ?? h.credits ?? 5}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <h2>Tracking ({history.filter((h) => h.status !== 'submitted').length})</h2>
      <p className="small muted">Packets and jobs you are following that have not been submitted. This list is separate from the Submitted count above.</p>
      {loading ? (
        <p className="muted">Loading applications…</p>
      ) : history.filter((h) => h.status !== 'submitted').length === 0 ? (
        <div className="card">
          <p style={{ marginBottom: 0 }}>Nothing in tracking. Prepared packets that are not submitted yet show up here.</p>
        </div>
      ) : (
        history.filter((a) => a.status !== 'submitted').map((a) => {
          const questions = answerableQuestions(a);
          const selected = a.jobId === reviewId;
          const direct = a.packet?.job?.autoSubmitEnabled && a.packet?.job?.canAutoSubmit;
          return (
          <div id={'draft-' + a.jobId} key={a.id || `${a.jobId}-${a.createdAt}`} className="card" style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
              <div style={{ flex: '1 1 240px' }}>
                <strong>{a.job?.title || a.title || a.jobTitle}</strong>
                <p className="small muted" style={{ margin: '4px 0' }}>
                  {a.job?.company || a.company} · {sourceLabel(a.job?.source || a.source)}
                  {(a.origin === 'scheduled' || a.scheduled) && <> · <span className="pill">Scheduled</span></>}
                </p>
                <p className="small muted" style={{ margin: 0 }}>
                  {a.submittedAt ? `Submitted ${new Date(a.submittedAt).toLocaleString()}` : `Created ${a.createdAt ? new Date(a.createdAt).toLocaleString() : '—'}`}
                  {' · '}{a.creditsCharged ?? a.creditsUsed ?? a.credits ?? 0} credits used
                </p>
                {a.coverLetter && ['in_review','needs_account','needs_click'].includes(a.status) && (
                  <LetterEditor id={a.id} letter={a.coverLetter} onDirty={setDirty} locked={!!answering}
                    onSaved={coverLetter => setHistory(old => old.map(h => h.id === a.id ? { ...h, coverLetter } : h))} />
                )}
                {a.status === 'in_review' && ['manual', 'scheduled'].includes(a.origin) && (
                  <details open={selected} style={{ padding: 12, background: '#eff6ff', borderRadius: 12 }}>
                    <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Review application</summary>
                    <p style={{whiteSpace:'pre-wrap'}}>{a.packet?.resumeTailored}</p>
                    <AnswerCopies fields={a.packet?.fields} resumeId={a.resumeId} />
                    {!direct && a.origin === 'manual' && <p>Auto-apply unavailable. Use the posting link to finish on the employer site.</p>}
                    {!questions.length && (direct || a.origin === 'scheduled') && <button type="button" className="btn btn-sm" disabled={!!answering || dirty[a.id]} onClick={() => submitDraft(a)}>Approve and submit · 5 credits</button>}
                  </details>
                )}
                {(a.status === 'needs_click' || a.status === 'needs_captcha' || a.status === 'needs_live') && a.failureReason && <p className="small" style={{ margin: '8px 0 0' }}>{a.failureReason}</p>}
                {(a.status === 'needs_captcha' || a.status === 'needs_live') && (
                  <LiveForm
                    applicationId={a.id}
                    kind={a.status === 'needs_captcha' ? 'captcha' : (a.packet?.liveKind || 'review')}
                    onDone={() => load()}
                  />
                )}
                {['needs_click','needs_account'].includes(a.status) && (
                  <AnswerCopies fields={a.packet?.fields} resumeId={a.resumeId || a.packet?.resumeId} reason={a.failureReason} />
                )}
                {questions.length > 0 && a.failureReason && <p className="small" style={{ margin: '8px 0 0' }}>{a.failureReason}</p>}
                {questions.length > 0 && (
                  <ApplicationQuestions
                    questions={questions}
                    idPrefix={`hist-${a.id}`}
                    disabled={answering === a.id || dirty[a.id]}
                    onSubmit={(answers) => submitAnswers(a, answers)}
                  />
                )}
                {a.packet?.confirmation?.text && <p className="small" style={{ margin: '8px 0 0' }}>Confirmation: {a.packet.confirmation.text}</p>}
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor={`stage-${a.id}`} className="small">Status</label>
                <select
                  id={`stage-${a.id}`}
                  value={stageOf(a)}
                  onChange={(e) => setStage(a, e.target.value)}
                  style={{ padding: '8px 12px', border: '1.5px solid var(--border)', borderRadius: 10, background: '#fff', fontWeight: 600, color: 'var(--navy)' }}
                >
                  {STAGES.map((s) => <option key={s}>{s}</option>)}
                </select>
              </div>
            </div>
            {a.coverLetter && !['in_review','needs_account','needs_click'].includes(a.status) && (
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
          </div>
        );
        })
      )}
    </div>
  );
}
