import React, { useRef, useState } from 'react';
import { api, saveGuestState } from '../lib/api.js';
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

export default function Chat({ user, onSelectTab }) {
  // Muse v34 returning-user greeting, personalised with what we know
  // (first name + credit balance); guests get the generic greeting.
  const firstName = (user?.name || '').trim().split(/\s+/)[0];
  const greeting = firstName
    ? `Welcome back, ${firstName} — continuing where you left off. You have ${Number(user?.credits ?? 0).toLocaleString()} credits in your account. Scanning and tailoring are included; each job application form I complete takes 5 credits. Tell me what job you're looking for, or tap “Apply live” on any posting, select up to 10 jobs, or say “apply all jobs” — after you review, I apply automatically.`
    : `Hi! I'm Jobfinda AI. Tell me what job you're looking for and I'll scout the boards and apply for you — while you watch.`;
  const [messages, setMessages] = useState([
    { from: 'agent', text: greeting },
    { from: 'agent', text: PROMPTS[0].question },
  ]);
  const [input, setInput] = useState('');
  const [answers, setAnswers] = useState({});
  const [promptIndex, setPromptIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [resumeName, setResumeName] = useState('');
  const [notice, setNotice] = useState('');
  const [showUpload, setShowUpload] = useState(false);
  const fileRef = useRef(null);

  const push = (from, text) => setMessages((m) => [...m, { from, text, at: Date.now() }]);

  const sendText = async (text) => {
    const clean = text.trim();
    if (!clean || busy) return;
    push('user', clean);
    const current = PROMPTS[promptIndex];
    const nextAnswers = current ? { ...answers, [current.key]: clean } : answers;
    setAnswers(nextAnswers);
    saveGuestState({ profile: nextAnswers });
    setBusy(true);
    try {
      const data = await api.chatMessage({ message: clean, answers: nextAnswers });
      push('agent', data.reply || data.message || 'Got it.');
      if (/resume/i.test(data.reply || '')) setShowUpload(true);
    } catch {
      // Graceful fallback: keep the guided prompts going even if the API is down.
      if (promptIndex + 1 < PROMPTS.length) {
        push('agent', PROMPTS[promptIndex + 1].question);
      } else {
        push('agent', 'Thanks — I have everything I need. Head to the Jobs tab and I\'ll show you matched roles, or upload your resume so I can tailor your applications.');
      }
    } finally {
      setPromptIndex((i) => Math.min(i + 1, PROMPTS.length));
      setBusy(false);
    }
  };

  const send = (e) => {
    e.preventDefault();
    const text = input;
    setInput('');
    sendText(text);
  };

  const role = answers.role || '';
  const chips = [
    { label: 'Upload my resume', icon: <UploadIcon />, action: () => setShowUpload(true) },
    { label: role ? `Find me fresh ${role} jobs` : 'Find me fresh jobs', icon: <SearchIcon />, action: () => sendText(role ? `Find me fresh ${role} jobs` : 'Find me fresh jobs') },
    { label: role ? `Tailor my resume for ${role}` : 'Tailor my resume', icon: <SparkleIcon />, action: () => sendText(role ? `Tailor my resume for ${role}` : 'Tailor my resume') },
    { label: 'Apply all jobs', icon: <PlayIcon />, action: () => sendText('apply all jobs') },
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
            <span className="small muted" style={{ display: 'block' }}>{busy ? 'typing…' : 'online · replies instantly'}</span>
          </div>
        </div>

        <div className="chat-box">
          <div className="chat-messages" aria-live="polite">
            {messages.map((m, i) => (
              <div key={i} className={`msg-wrap msg-wrap-${m.from}`}>
                {m.from === 'agent' ? (
                  <span className="msg-label"><BrandLogo size={22} showWordmark={false} /> Jobfinda AI agent{m.at ? <span className="msg-time">{new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span> : null}</span>
                ) : (
                  m.at ? <span className="msg-label msg-label-user"><span className="msg-time">{new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span></span> : null
                )}
                <div className={`msg msg-${m.from}`}>{m.text}</div>
              </div>
            ))}
            {busy && (
              <div className="msg-wrap msg-wrap-agent">
                <span className="msg-label"><BrandLogo size={22} showWordmark={false} /> Jobfinda AI agent</span>
                <div className="msg msg-agent">Jobfinda is thinking…</div>
              </div>
            )}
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
