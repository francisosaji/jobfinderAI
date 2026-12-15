import React, { useEffect, useRef, useState } from 'react';
import { api, getToken } from '../lib/api.js';

const ANSWERS_NOTE = "Your answers are below; the company site can't receive them automatically.";

async function copyText(text) {
  const value = String(text || '');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const el = document.createElement('textarea');
  el.value = value;
  document.body.appendChild(el);
  el.select();
  document.execCommand('copy');
  el.remove();
}

export function LetterEditor({ id, letter, onSaved, onDirty, locked }) {
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const value = draft ?? letter;
  const change = next => {
    setDraft(next);
    onDirty(old => ({ ...old, [id]: next !== null && next !== letter }));
    setMessage('');
  };
  const save = async () => {
    setSaving(true);
    try {
      const data = await api.saveLetter(id, value);
      onSaved(data.letter);
      change(null);
      setMessage('Saved');
    } catch (err) { setMessage(err.message); }
    finally { setSaving(false); }
  };
  return <section className="letter-editor">
    <label htmlFor={'letter-' + id}>Cover letter</label>
    <textarea id={'letter-' + id} rows={10} value={value} maxLength={10000}
      disabled={saving || locked} onChange={e => change(e.target.value)} />
    <div>
      <button type="button" className="btn btn-sm" disabled={locked || saving || !value.trim() || value === letter} onClick={save}>{saving ? 'Saving…' : 'Save changes'}</button>
      <button type="button" className="btn btn-outline btn-sm" onClick={() => copyText(value).then(() => setMessage('Copied')).catch(() => setMessage('Select and copy the text manually.'))}>Copy letter</button>
      {value !== letter && <button type="button" className="btn-ghost btn-sm" disabled={saving} onClick={() => change(null)}>Discard edits</button>}
      <span className="small" role="status">{message || (value !== letter ? 'Save or discard edits to continue.' : '')}</span>
    </div>
  </section>;
}

export function AnswerCopies({ fields, coverLetter, resumeId, reason }) {
  const [copied, setCopied] = useState('');
  const [note, setNote] = useState('');
  const entries = Object.entries(fields || {}).filter(([label, value]) => !/^cover[ _-]?letter$/i.test(label) && !(label === 'location' && /^remote$/i.test(value)) && value != null && String(value).trim() !== '');
  if (!entries.length && !coverLetter && !resumeId) return null;

  const copy = async (key, value) => {
    try {
      await copyText(value);
      setCopied(key);
    } catch {
      setNote('Copy failed. Select the text and copy it from there.');
    }
  };

  const downloadResume = async () => {
    setNote('');
    try {
      const res = await fetch(api.resumeDownloadUrl(resumeId, 'pdf'), {
        headers: { Authorization: `Bearer ${getToken() || ''}` },
      });
      if (!res.ok) throw new Error('download failed');
      const blob = await res.blob();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'resume.pdf';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(link.href);
    } catch {
      setNote('Resume download failed. Open Resume studio and download it there.');
    }
  };

  return (
    <div className="answer-copies">
      {reason && !String(reason).includes(ANSWERS_NOTE) && <p className="small needs-login-text" style={{ margin: '8px 0 0' }}>{ANSWERS_NOTE}</p>}
      {entries.map(([label, value]) => (
        <div key={label} className="answer-copy">
          <div>
            <strong className="small">{{fullName: 'Full name', workType: 'Work preference', experienceYears: 'Years of experience', location: 'Current city'}[label] || label.replaceAll('_', ' ')}</strong>
            <p className="answer-copy-value">{String(value)}</p>
          </div>
          {String(value) === 'Resume file attached' && resumeId ? (
            <button type="button" className="btn btn-outline btn-sm" onClick={downloadResume}>Download resume</button>
          ) : (
            <button type="button" className="btn btn-outline btn-sm" onClick={() => copy(label, value)}>{copied === label ? 'Copied' : 'Copy'}</button>
          )}
        </div>
      ))}
      {coverLetter && (
        <div className="answer-copy">
          <div>
            <strong className="small">Cover letter</strong>
            <p className="answer-copy-value">{coverLetter}</p>
          </div>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => copy('cover', coverLetter)}>{copied === 'cover' ? 'Copied' : 'Copy'}</button>
        </div>
      )}
      {resumeId && !entries.some(([, value]) => String(value) === 'Resume file attached') && (
        <button type="button" className="btn btn-outline btn-sm" onClick={downloadResume}>Download resume</button>
      )}
      {note && <p className="small">{note}</p>}
    </div>
  );
}

export default function LiveForm({ applicationId, kind, onDone }) {
  const [frameUrl, setFrameUrl] = useState('');
  const [notice, setNotice] = useState('');
  const [statusText, setStatusText] = useState('Opening the filled form…');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const screenRef = useRef(null);
  const dragRef = useRef(null);
  const urlRef = useRef('');
  const chainRef = useRef(Promise.resolve());
  const [pending, setPending] = useState(0);
  const [inputError, setInputError] = useState('');
  const [offline, setOffline] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const sendInput = (body) => {
    if (busy || offline || !frameUrl) return;
    setPending(n => n + 1);
    chainRef.current = chainRef.current.then(async () => {
      try {
        await api.liveInput(applicationId, body);
        if (body.type === 'insert') setDraft('');
      } catch (err) {
        setInputError(err.message || 'Input failed. Check the form before continuing.');
      } finally { setPending(n => n - 1); }
    });
  };
  const sendRef = useRef(sendInput);
  sendRef.current = sendInput;
  const onDoneRef = useRef(onDone);
  useEffect(() => { onDoneRef.current = onDone; }, [onDone]);

  useEffect(() => {
    if (!applicationId) return undefined;
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      try {
        const frame = await api.liveFrame(applicationId);
        if (stopped) return;
        if (frame.done) {
          setNotice(frame.notice || frame.reason || '');
          if (frame.status === 'submitted' || frame.status === 'needs_click') {
            if (onDoneRef.current) onDoneRef.current(frame);
            return;
          }
        } else if (frame.blob) {
          const next = URL.createObjectURL(frame.blob);
          if (urlRef.current) URL.revokeObjectURL(urlRef.current);
          urlRef.current = next;
          setOffline(false);
          setFrameUrl(next);
          setStatusText('');
          if (frame.notice) setNotice(frame.notice);
        }
      } catch (err) {
        if (!stopped) setOffline(true);
        if (!stopped && err && err.status === 404) {
          if (onDoneRef.current) onDoneRef.current({ status: 'needs_click' });
          return;
        }
      }
      if (!stopped) setTimeout(tick, 1000);
    };
    tick();
    const node = screenRef.current;
    const onWheel = (event) => {
      event.preventDefault();
      sendRef.current({ type: 'scroll', deltaX: event.deltaX, deltaY: event.deltaY });
    };
    if (node) node.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      stopped = true;
      if (node) node.removeEventListener('wheel', onWheel);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, [applicationId]);

  const onPointerDown = (event) => {
    dragRef.current = { x: event.clientX, y: event.clientY, moved: false };
    if (event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 10) drag.moved = true;
  };

  const onPointerUp = (event) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || !screenRef.current) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (drag.moved || Math.hypot(dx, dy) > 10) {
      sendInput({ type: 'scroll', deltaX: -dx, deltaY: -dy });
      return;
    }
    const image = screenRef.current.querySelector('img');
    if (!image) return;
    const rect = image.getBoundingClientRect();
    sendInput({
      type: 'click',
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      width: rect.width,
      height: rect.height,
    });
  };

  const finish = async (path) => {
    if (path !== 'cancel' && (pending || draft || inputError || offline || !frameUrl)) return;
    setBusy(true);
    try {
      const data = path === 'cancel' ? await api.liveCancel(applicationId) : await api.liveContinue(applicationId);
      if (data && data.notice && data.status === 'open') {
        setNotice(data.notice);
        return;
      }
      if (onDoneRef.current) onDoneRef.current(data);
    } catch (err) {
      setNotice(err.message || 'The live form did not respond.');
    } finally {
      setBusy(false);
    }
  };

  const disabled = busy || offline || !frameUrl;
  const title = kind === 'captcha' ? 'Complete the employer’s CAPTCHA' : 'You control the application browser';
  return (
    <div className={expanded ? "live-handoff browser-expanded" : "live-handoff"}>
      <h4 style={{ margin: '10px 0 6px' }}>{title}</h4>
      <p className="small muted" style={{ marginTop: 0 }}>A “protected by reCAPTCHA” badge is informational. Scroll to the application, review required fields and complete any visible verification yourself. Never enter passwords here. Continue can send the application.</p>
      <div className="needs-login-actions">
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setExpanded(!expanded)}>{expanded ? 'Back to dashboard' : 'Expand browser'}</button>
        <button type="button" className="btn btn-outline btn-sm" disabled={busy || !frameUrl} onClick={() => sendInput({ type: 'scroll', deltaX: 0, deltaY: -480 })}>Scroll up</button>
        <button type="button" className="btn btn-outline btn-sm" disabled={busy || !frameUrl} onClick={() => sendInput({ type: 'scroll', deltaX: 0, deltaY: 480 })}>Scroll down</button>
      </div>
      <p className="small muted">{kind === 'captcha' ? 'After verification the agent may resume automatically. Check Job History before retrying.' : 'Tap a form field before typing below.'}</p>
      {statusText && <p className="small">{statusText}</p>}
      <div
        className="live-screen"
        ref={screenRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { dragRef.current = null; }}
        onContextMenu={(event) => event.preventDefault()}
      >
        {frameUrl ? (
          <img src={frameUrl} alt="Live view of the company application form" draggable="false" />
        ) : (
          <div className="live-screen-placeholder" />
        )}
      </div>
      <div className="browser-controls">
        {offline && <p role="alert">Connection interrupted. Waiting for a fresh view…</p>}
        <div className="needs-login-actions">
          {Object.entries({ 'Shift+Tab': 'Previous field', Tab: 'Next field', ArrowUp: '↑ Option', ArrowDown: '↓ Option', Space: 'Toggle', Escape: 'Esc', Backspace: 'Backspace' }).map(([key, label]) =>
            <button type="button" className="btn btn-outline btn-sm" key={key} disabled={disabled} onClick={() => sendInput({ type: 'key', key })}>{label}</button>)}
        </div>
        <label className="small" htmlFor={'live-type-' + applicationId}>Select a field above, then enter your answer here</label>
        <textarea id={'live-type-' + applicationId} rows={3} maxLength={10000} disabled={busy || pending > 0}
          value={draft} onChange={event => setDraft(event.target.value)} autoComplete="off" />
        <div className="needs-login-actions">
          <button type="button" className="btn btn-outline btn-sm" disabled={disabled || !!pending || !draft}
            onClick={() => sendInput({type:'insert', text:draft})}>Insert answer</button>
          <button type="button" className="btn-ghost btn-sm" disabled={!!pending || !draft} onClick={() => setDraft('')}>Clear draft</button>
        </div>
        <p role="status" className="small">{pending ? 'Sending input…' : draft ? 'Insert or clear your answer before continuing.' : 'Check your answers in the form. Use Continue below to hand it back to Jobfinda for submission.'}</p>
        {inputError && <div role="alert">{inputError} <button type="button" onClick={() => setInputError('')}>I checked the form</button></div>}
      </div>
      {notice && <p role="status" className="small needs-login-text">{notice}</p>}
      <div className="needs-login-actions">
        <button type="button" className="btn btn-sm" disabled={disabled || !!pending || !!draft || !!inputError} onClick={() => finish('continue')}>{busy ? 'Checking…' : /without resubmitting/.test(notice) ? 'Check receipt' : 'Continue to submit'}</button>
        <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => finish('cancel')}>Cancel</button>
      </div>
    </div>
  );
}
