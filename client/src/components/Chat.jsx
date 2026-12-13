import React, { useRef, useState } from 'react';
import { api, saveGuestState } from '../lib/api.js';

// Agent chat — asks question prompts in sequence, then hands off to the
// server agent. Resume upload area (PDF / Word) lives right in the chat.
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

export default function Chat({ user }) {
  const [messages, setMessages] = useState([
    { from: 'agent', text: `Hi${user?.name ? ` ${user.name}` : ''}! I'm Jobfinda AI. Tell me what job you're looking for and I'll scout the boards and apply for you — while you watch.` },
    { from: 'agent', text: PROMPTS[0].question },
  ]);
  const [input, setInput] = useState('');
  const [answers, setAnswers] = useState({});
  const [promptIndex, setPromptIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [resumeName, setResumeName] = useState('');
  const [notice, setNotice] = useState('');
  const fileRef = useRef(null);

  const push = (from, text) => setMessages((m) => [...m, { from, text }]);

  const send = async (e) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    push('user', text);
    const current = PROMPTS[promptIndex];
    const nextAnswers = current ? { ...answers, [current.key]: text } : answers;
    setAnswers(nextAnswers);
    saveGuestState({ profile: nextAnswers });
    setBusy(true);
    try {
      const data = await api.chatMessage({ message: text, answers: nextAnswers });
      push('agent', data.reply || data.message || 'Got it.');
    } catch {
      // Graceful fallback: keep the guided prompts going even if the API is down.
      if (promptIndex + 1 < PROMPTS.length) {
        push('agent', PROMPTS[promptIndex + 1].question);
      } else {
        push('agent', 'Thanks — I have everything I need. Head to the Jobs tab and I\'ll show you matched roles, or upload your resume below so I can tailor your applications.');
      }
    } finally {
      setPromptIndex((i) => Math.min(i + 1, PROMPTS.length));
      setBusy(false);
    }
  };

  const onResume = async (file) => {
    if (!file) return;
    setResumeName(file.name);
    setNotice('');
    push('user', `📎 Uploaded resume: ${file.name}`);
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
      <h1>Your AI job agent</h1>
      <p className="muted">Chat with Jobfinda AI — it asks the questions, finds the jobs and applies live while you watch.</p>

      <div className="card" style={{ marginBottom: 20 }}>
        <div className="chat-box">
          <div className="chat-messages" aria-live="polite">
            {messages.map((m, i) => (
              <div key={i} className={`msg msg-${m.from}`}>{m.text}</div>
            ))}
            {busy && <div className="msg msg-agent">Jobfinda is thinking…</div>}
          </div>
          <form className="chat-input-row" onSubmit={send}>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Type your answer…"
              aria-label="Message the agent"
            />
            <button type="submit" className="btn" disabled={busy}>Send</button>
          </form>
        </div>
      </div>

      <div className="card">
        <h3>Upload your resume</h3>
        <p className="small muted">PDF or Word (.doc / .docx). Jobfinda reads it and tailors every application to the job.</p>
        {notice && <div className="error">{notice}</div>}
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
            <span>📄 <strong>{resumeName}</strong> — uploaded ✓ (click to replace)</span>
          ) : (
            <span>📎 <strong>Drop your resume here</strong> or click to browse<br /><span className="small">PDF or Word (.doc / .docx)</span></span>
          )}
        </div>
        <div className="chip-row" style={{ marginTop: 16 }}>
          <span className="small muted">Your answers so far:</span>
          {Object.entries(answers).map(([k, v]) => (
            <span key={k} className="pill">{k}: {v}</span>
          ))}
          {Object.keys(answers).length === 0 && <span className="small muted">Answer the questions above and they&apos;ll show up here.</span>}
        </div>
      </div>
    </div>
  );
}
