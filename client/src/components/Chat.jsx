import React, { useEffect, useRef, useState } from 'react';
import { api, getGuestState, saveGuestState } from '../lib/api.js';
import { sourceLabel, workTypeLabel } from '../lib/jobLabels.js';
import MarkdownMessage from '../lib/MarkdownMessage.jsx';
import BrandLogo from '../lib/logo.jsx';
import { ArrowRightIcon, CheckIcon, CompassIcon, FileIcon, HistoryIcon, PaperclipIcon, PlayIcon, SearchIcon, SendIcon, SparkleIcon, UploadIcon } from '../lib/icons.jsx';

// Agent tab (Muse v34) — chat card with the agent header ("online · replies
// instantly" / "typing…" while busy), bubbles labelled "Jobfinda AI agent",
// quick-action chips above the input, and the input placeholder
// "Ask your agent…". The resume upload area appears in-chat when the agent
// asks for a resume (or the "Upload my resume" chip is tapped), with a
// "Not now" button. Guided prompts + server chat logic unchanged.
const PROMPTS = [
  { key: 'role', question: 'What role are you looking for? (e.g. Registered Nurse, Software Engineer)' },
  { key: 'industry', question: 'Which industry? (e.g. Healthcare, Technology, Finance)' },
  { key: 'experience', question: 'How many years of experience do you have in this kind of work?' },
  { key: 'location', question: 'Where do you want to work? (city, state, or “Remote”)' },
  { key: 'workType', question: 'What work type suits you — full-time, part-time, contract, or remote?' },
  { key: 'salary', question: 'What salary range are you aiming for? (e.g. $70k–$90k)' },
  { key: 'mustHaves', question: 'Any must-haves? (e.g. health insurance, flexible hours, no night shifts)' },
  { key: 'dealbreakers', question: 'And any dealbreakers — things you definitely do NOT want?' },
];

const ACCEPTED = '.pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Live per-job progress for a bulk submit started from chat. Polls the run
 * until it is done, then links to Job History. */
function BulkRunCard({ runId }) {
  const [run, setRun] = useState(null);
  const [items, setItems] = useState([]);
  useEffect(() => {
    let stopped = false;
    let timer = null;
    const tick = async () => {
      try {
        const data = await api.getBulkRun(runId);
        if (stopped) return;
        setRun(data.run);
        setItems(data.items || []);
        if (data.run.status === 'done') return;
      } catch { /* keep polling; a transient failure must not kill the view */ }
      if (!stopped) timer = setTimeout(tick, 2000);
    };
    tick();
    return () => { stopped = true; clearTimeout(timer); };
  }, [runId]);
  if (!run) return <p className="small">Starting the run…</p>;
  const submitted = items.filter((i) => i.status === 'submitted').length;
  return (
    <div className="chat-run-card" style={{ width: '100%', border: '1px solid var(--hatch-widget-border, #dbe4f0)', borderRadius: 12, padding: 12 }}>
      <strong>Applying — {run.done || 0}/{run.total || items.length} done{run.status === 'done' ? ` · ${submitted} submitted · ${run.creditsCharged || 0} credits used` : ''}</strong>
      {items.map((item) => (
        <div key={item.id} className="small" style={{ marginTop: 4 }}>
          {item.job?.title || item.jobId} — {item.status === 'submitted' ? 'Submitted ✓' : item.step || item.status}
          {item.reason ? `: ${item.reason}` : ''}
        </div>
      ))}
      {run.status === 'done' && <a className="btn btn-outline btn-sm" style={{ marginTop: 8 }} href="/dashboard/history">Open Job History</a>}
    </div>
  );
}

function money(n) {
  return `$${Number(n).toLocaleString('en-US')}`;
}

function salaryLabel(job) {
  if (job.salaryMin == null && job.salaryMax == null) return 'Salary not listed';
  if (job.salaryMin != null && job.salaryMax != null) return `${money(job.salaryMin)}–${money(job.salaryMax)}`;
  if (job.salaryMin != null) return `${money(job.salaryMin)}+`;
  return `up to ${money(job.salaryMax)}`;
}

/** Clean job title for chip labels: strip "find me… / get me… / I want…"
 * phrasing and generic words, so chips never read "Find me fresh find me
 * a job jobs". Returns null when there is no real title to show. */
function cleanRoleTitle(raw) {
  let t = String(raw || '').trim().toLowerCase();
  t = t.replace(/^(please\s+)?(find|get|search for|look for|looking for|show me)\s+(me\s+)?(a\s+|an\s+|some\s+|fresh\s+|new\s+|the\s+)?/, '');
  t = t.replace(/^(i\s+want|i\s+need|i'?m\s+looking for|help me find)\s+(a\s+|an\s+|the\s+)?/, '');
  t = t.replace(/\bapply\s+for\b/g, ' ');
  t = t.replace(/\b(entry[-\s]?level|junior|mid[-\s]?level|middle[-\s]?level|middle|mid|senior|lead)\b/g, ' ');
  t = t.replace(/\s+(jobs?|positions?|roles?|work|vacancies)\s*$/, '');
  t = t.replace(/\s+/g, ' ').trim();
  const generic = new Set(['', 'a job', 'job', 'any job', 'anything', 'something', 'work', 'a', 'find', 'me']);
  if (generic.has(t) || t.length < 3) return null;
  // Title-case for display, e.g. "cybersecurity analyst" -> "Cybersecurity Analyst".
  return t.replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function Chat({ user, onSelectTab, guestQuery }) {
  // Muse v34 returning-user greeting, personalised with what we know
  // (first name + credit balance); guests get the generic greeting.
  const firstName = (user?.name || '').trim().split(/\s+/)[0];
  const greeting = firstName
    ? `Welcome back, ${firstName} — continuing where you left off. You have ${Number(user?.credits ?? 0).toLocaleString()} credits in your account. Scanning and tailoring are included; each confirmed submission costs 5 credits. Tell me what job you're looking for, or tap “Prepare application” on any posting, select up to 10 jobs, or say “apply all jobs” — I’ll ask for missing answers and verification. Choose “Prepare drafts for my review”, Smart Apply or “Submit automatically for me” under Automation.`
    : `Hi! I'm Jobfinda AI. Tell me what job you're looking for and I'll scout the boards and apply for you — while you watch.`;
  const [messages, setMessages] = useState([
    { from: 'agent', text: greeting },
    { from: 'agent', text: PROMPTS[0].question },
  ]);
  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    api.startAgent().then(data => {
      if (!active) return;
      if (data.pending) setMessages(previous => previous.length === 2
        ? [previous[0], {from:'agent', text:data.pending}] : previous);
      if (data.profile) setAnswers(answersFromProfile(data.profile));
    }).catch(() => {});
    return () => { active = false; };
  }, [user?.id]);
  const [input, setInput] = useState('');
  const [answers, setAnswers] = useState({});
  const [promptIndex, setPromptIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [resumeName, setResumeName] = useState('');
  const [notice, setNotice] = useState('');
  const [showUpload, setShowUpload] = useState(false);
  const fileRef = useRef(null);
  const messagesEndRef = useRef(null);

  const activeTurn = useRef(null);
  const request = messages[messages.length - 1]?.text || '';
  const activity = /^prepare application|^apply/i.test(request)
    ? 'Preparing application…'
    : /\b(search|scan|find|jobs|show more)\b/i.test(request)
      ? 'Searching for jobs…' : 'Thinking…';

  useEffect(() => {
    if (messages.length < 2 && !busy && !showUpload) return;
    const target = showUpload && !busy ? messagesEndRef.current : activeTurn.current;
    target?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      block: busy || showUpload ? 'end' : 'start',
    });
  }, [messages, busy, showUpload]);

  const push = (from, text, extra) => setMessages((m) => [...m, { from, text, at: Date.now(), ...(extra || {}) }]);

  const answersFromProfile = (p) => ({
    ...(p.roleTitle ? { role: p.roleTitle } : {}),
    ...(p.industry ? { industry: p.industry } : {}),
    ...(p.experienceYears != null ? { experience: String(p.experienceYears) } : {}),
    ...(p.location ? { location: p.location } : {}),
    ...(p.workType ? { workType: p.workType } : {}),
    ...(p.salaryMin != null ? { salary: p.salaryMax ? `${p.salaryMin}–${p.salaryMax}` : `${p.salaryMin} and above` } : {}),
    ...(Array.isArray(p.mustHaves) && p.mustHaves.length ? { mustHaves: p.mustHaves.join(', ') } : {}),
    ...(Array.isArray(p.dealbreakers) && p.dealbreakers.length ? { dealbreakers: p.dealbreakers.join(', ') } : {}),
  });

  const sendText = async (text, label) => {
    const clean = text.trim();
    if (!clean || busy) return;
    push('user', label || clean);
    setBusy(true);
    try {
      const data = await api.chatMessage({ message: clean });
      // The server profile is the only source for the answers strip, so a
      // question like "What should I do next?" cannot leave a stale value.
      if (data.profile) {
        const next = answersFromProfile(data.profile);
        setAnswers(next);
        saveGuestState({ profile: next });
        if (typeof data.profile.step === 'number') setPromptIndex(Math.min(data.profile.step, PROMPTS.length));
      }
      const jobs = Array.isArray(data.jobs) ? data.jobs : [];
      push('agent', data.reply || data.message || 'Got it.', jobs.length || data.bulkRunId ? { jobs, bulkRunId: data.bulkRunId || null, prepared: data.intent === 'prepare_applications', summary: ['prepare_applications', 'job_details'].includes(data.intent), jobsPage: data.jobsPage || null } : null);
      if (data.intent === 'upload_resume' || /drop your resume|upload your resume/i.test(data.reply || '')) setShowUpload(true);
    } catch {
      push('agent', 'I lost the connection. If you requested submission, check Job History and your email before trying again.');
    } finally {
      setBusy(false);
    }
  };

  const refreshJobs = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const data = await api.refreshJobs();
      push('agent', data.newJobs > 0
        ? `I checked your saved searches and found ${data.newJobs} new job${data.newJobs === 1 ? '' : 's'} — they're in Jobs now.`
        : 'I checked your saved searches — nothing new since the last check. I look again every day.');
    } catch {
      push('agent', 'I could not check for new jobs just now. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  };

  const send = (e) => {
    e.preventDefault();
    const text = input;
    setInput('');
    sendText(text);
  };

  // Hero search query: when the user typed a job on the homepage ("Search"
  // or "start chatting"), send it as the first message once — including
  // for guests, whose query was saved to guest state before the login
  // redirect. Without this the homepage search was silently dropped.
  const guestSentRef = useRef(false);
  useEffect(() => {
    const q = (guestQuery || getGuestState().guestQuery || '').trim();
    if (!q || guestSentRef.current) return;
    guestSentRef.current = true;
    saveGuestState({ guestQuery: '' });
    sendText(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const role = answers.role || '';
  const cleanRole = cleanRoleTitle(role);
  const chips = [
    { label: 'Upload my resume', icon: <UploadIcon />, action: () => setShowUpload(true) },
    { label: cleanRole ? `Find me fresh ${cleanRole} jobs` : 'Find me fresh jobs', icon: <SearchIcon />, action: () => sendText(cleanRole ? `Find me fresh ${cleanRole} jobs` : 'Find me fresh jobs') },
    ...(user ? [{ label: 'Check for new jobs', icon: <SearchIcon />, action: refreshJobs }] : []),
    { label: cleanRole ? `Tailor my resume for ${cleanRole}` : 'Tailor my resume', icon: <SparkleIcon />, action: () => sendText(cleanRole ? `Tailor my resume for ${cleanRole}` : 'Tailor my resume') },
    { label: 'Apply all jobs', icon: <PlayIcon />, action: () => sendText('apply all jobs') },
    { label: "Recommend a match", icon: <HistoryIcon />, action: () => sendText("Which job should I apply for?") },
    { label: "Show auto-apply matches", icon: <PlayIcon />, action: () => sendText("Which jobs support automatic submission?") },
    { label: 'How are my applications doing?', icon: <HistoryIcon />, action: () => sendText('How are my applications doing?') },
    { label: 'What should I do next?', icon: <CompassIcon />, action: () => sendText('What should I do next?') },
  ];

  const onResume = async (file) => {
    if (!file) return;
    setResumeName(file.name);
    setNotice('');
    push('user', `Uploaded resume: ${file.name}`);
    try {
      await api.uploadResume(file);
      push('agent', `Got your resume (${file.name}). I'll use it to tailor every application.`);
      saveGuestState({ resumeName: file.name });
    } catch (err) {
      setNotice(err.message || 'Resume upload failed. Please try a PDF or Word file.');
      push('agent', 'I could not read that file — please try a PDF or Word (.doc / .docx) resume.');
    }
  };

  return (
    <div>
      <div className="card agent-card">
        <div className="agent-head">
          {/* Muse: square blue J logo (not a round circle) with a small blue
              online dot at its lower-right corner. */}
          <span className="agent-logo-wrap" aria-hidden="true">
            <BrandLogo size={44} showWordmark={false} />
            <span className="online-dot" />
          </span>
          <div>
            <strong>Jobfinda AI agent</strong>
            <span className="small muted" style={{ display: 'block' }}>{busy ? activity : 'Online'}</span>
          </div>
        </div>

        <div className="chat-box">
          <div className="chat-messages" aria-live="polite">
            {messages.map((m, i) => (
              <div key={i} ref={!busy && i === messages.length - 1 ? activeTurn : null} style={{ scrollMarginTop: 12 }} className={`msg-wrap msg-wrap-${m.from}`}>
                {m.from === 'agent' ? (
                  <span className="msg-label">Jobfinda AI agent{m.at ? <span className="msg-time">{new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span> : null}</span>
                ) : (
                  m.at ? <span className="msg-label msg-label-user"><span className="msg-time">{new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span></span> : null
                )}
                <div className={`msg msg-${m.from}`}>{m.from === 'agent' ? <MarkdownMessage text={m.text} /> : m.text}</div>
                {m.bulkRunId && <BulkRunCard runId={m.bulkRunId} />}
                {m.jobs && m.jobs.length > 0 && (
                  <div className="chat-jobs" style={{
                    width: '100%', maxWidth: '100%', display: 'grid', gap: 12,
                    gridTemplateColumns: m.summary ? '1fr' : 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))',
                  }}>
                    {m.jobs.map((job) => {
                      const pay = salaryLabel(job);
                      const place = [job.location, workTypeLabel(job.workType)].filter(Boolean).join(' · ');
                      return (
                        <article key={`${job.id}-${job.listIndex || ''}`} className="chat-job">
                          <strong className="chat-job-title">{!m.summary && job.listIndex ? `${job.listIndex}. ` : ''}{job.title}</strong>
                          <div className="chat-job-meta">
                            {job.isSample ? 'Sample · ' : ''}{job.company}{place ? ` · ${place}` : ''}
                            {pay ? ` · ${pay}` : ''}
                            {' · '}{sourceLabel(job.source)}
                            {job.autoSubmitEnabled && job.canAutoSubmit ? <span className="pill pill-green" style={{ marginLeft: 6 }}>Supported form</span> : null}
                          </div>
                          <div className="chat-job-actions" style={{ flexWrap: 'wrap' }}>
                            {user && job.autoSubmitEnabled && job.canAutoSubmit && !job.closed && !job.isSample && job.id && (
                              <button type="button" className="btn btn-sm" disabled={busy}
                                onClick={() => sendText(`Apply for me [${job.id}]`, `Apply for me — ${job.title} at ${job.company}`)}>
                                Apply for me · 5 credits on confirmation
                              </button>
                            )}
                            {!m.summary && <>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              disabled={busy}
                              onClick={() => sendText(`tell me about job ${job.listIndex || 1}`)}
                            >
                              Details
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={busy}
                              onClick={() => sendText(`prepare application for job ${job.listIndex || 1}`)}
                            >
                              Prepare application
                            </button>
                            </>}
                            {m.prepared && user && (
                              <a className="btn btn-sm" href={'/dashboard/history?review=' + encodeURIComponent(job.id)}>
                                Review application
                              </a>
                            )}
                            {m.prepared && !(job.autoSubmitEnabled && job.canAutoSubmit) && (
                              <span className="small">Auto-apply unavailable. Finish on the employer site.</span>
                            )}
                            {job.url && (
                              <a className="btn btn-outline btn-sm" href={job.listingUrl || job.url} target="_blank" rel="noopener noreferrer">View posting</a>
                            )}
                            {job.applyUrl && job.applyUrl !== (job.listingUrl || job.url) && (
                              <a className="btn btn-outline btn-sm" href={job.applyUrl} target="_blank" rel="noopener noreferrer">Open application form</a>
                            )}
                          </div>
                        </article>
                      );
                    })}
                    {!m.summary && m.jobsPage?.hasMore && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ gridColumn: '1 / -1', placeSelf: 'center', width: 'fit-content', height: 'auto' }}
                        disabled={busy}
                        onClick={() => sendText('show more')}
                      >
                        Show more
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
            {busy && (
              <div ref={activeTurn} className="msg-wrap msg-wrap-agent" aria-busy="true">
                <span className="msg-label">Jobfinda AI agent</span>
                <div className="msg msg-agent typing-bubble" style={{
                  width: '100%', maxWidth: '100%', boxSizing: 'border-box',
                  background: 'var(--blue-soft)', color: 'var(--blue-dark)', border: '1px solid #93c5fd',
                  borderLeft: '4px solid #2563eb', padding: 16, borderRadius: 12,
                }} role="status" aria-live="polite">
                  <span className="typing-dots" aria-hidden="true"><span /><span /><span /></span>
                  <span className="typing-label">{activity}</span>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} aria-hidden="true" />
          </div>

          {showUpload && (
            <div className="inchat-upload">
              <div
                className="upload-drop"
                role="button"
                tabIndex={0}
                onClick={() => fileRef.current?.click()}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileRef.current?.click(); }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); onResume(e.dataTransfer.files?.[0]); }}
              >
                <input
                  ref={fileRef}
                  type="file"
                  accept={ACCEPTED}
                  onChange={(e) => onResume(e.target.files?.[0])}
                />
                {resumeName ? (
                  <span><FileIcon size={18} /> <strong>{resumeName}</strong> — uploaded <CheckIcon size={15} /> (click to replace)</span>
                ) : (
                  <span><PaperclipIcon size={18} /> <strong>Drop your resume here</strong> or click to browse<br /><span className="small">PDF or Word (.doc / .docx)</span></span>
                )}
              </div>
              {notice && <div className="error" style={{ marginTop: 10 }}>{notice}</div>}
              <div style={{ textAlign: 'right', marginTop: 8 }}>
                <button type="button" className="btn-ghost btn-sm" onClick={() => setShowUpload(false)}>Not now</button>
              </div>
            </div>
          )}

          <div className="chip-row" style={{ marginBottom: 12 }} aria-label="Quick actions">
            {chips.map((c) => (
              <button key={c.label} type="button" className="chip" disabled={busy} onClick={c.action}>
                {c.icon} {c.label}
              </button>
            ))}
          </div>

          <form className="chat-input-row" onSubmit={send}>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask your agent… e.g. “apply all jobs” or “find remote nurse jobs”"
              aria-label="Ask your agent"
            />
            <button type="submit" className="btn btn-round" disabled={busy} aria-label="Send"><SendIcon /></button>
          </form>
        </div>
      </div>

      <div className="chip-row" style={{ marginTop: 16 }}>
        <span className="small muted">Your answers so far:</span>
        {Object.entries(answers).map(([k, v]) => (
          <span key={k} className="pill">{k}: {v}</span>
        ))}
        {Object.keys(answers).length === 0 && <span className="small muted">Answer the questions above and they&apos;ll show up here.</span>}
        {resumeName && <span className="pill pill-green"><FileIcon size={14} /> {resumeName}</span>}
        <button type="button" className="btn btn-outline btn-sm" style={{ marginLeft: 'auto' }} onClick={() => onSelectTab?.('jobs')}>
          See matching jobs <ArrowRightIcon size={14} />
        </button>
      </div>
    </div>
  );
}
