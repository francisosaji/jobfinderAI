import './guided-browser.css';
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

export default function LiveForm({ applicationId, kind, onDone, jobTitle, company, resumeId }) {
  const [frameUrl, setFrameUrl] = useState('');
  const [notice, setNotice] = useState('');
  const [statusText, setStatusText] = useState('Opening the employer page…');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [expiresAt, setExpiresAt] = useState(null);
  const [domain, setDomain] = useState('');
  const [now, setNow] = useState(Date.now());
  const [uploadMsg, setUploadMsg] = useState('');
  const [uploading, setUploading] = useState(false);
  const [dateValue, setDateValue] = useState('');
  const fileRef = useRef(null);
  const screenRef = useRef(null);
  const dragRef = useRef(null);
  const urlRef = useRef('');
  const chainRef = useRef(Promise.resolve());
  const [pending, setPending] = useState(0);
  const [inputError, setInputError] = useState('');
  const [offline, setOffline] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [field, setField] = useState(null);
  const [feedback, setFeedback] = useState('');
  const panel = useRef(null);
  const editor = useRef(null);
  const requestFrame = useRef(null);
  useEffect(() => {
    if (panel.current.open) panel.current.close();
    if (expanded) panel.current.showModal();
    else panel.current.show();
  }, [expanded]);
  const sendInput = (body) => {
    if (busy || offline || !frameUrl) return;
    setPending(n => n + 1);
    chainRef.current = chainRef.current.then(async () => {
      try {
        const result = await api.liveInput(applicationId, body);
        setField(result.field || null);
        if (body.type === 'insert' || body.type === 'choose') {
          setNotice(old => /^Please check .+more fields\.$/.test(old) ? '' : old);
        }
        setFeedback('');
        if (body.type === 'insert' || body.type === 'choose') {
          setDraft('');
          setInputError('');
          setFeedback('Input sent. Check the employer form before continuing.');
        } else if (body.type === 'nextBlank' || body.type === 'click') {
          if (draft && result.field?.choices) {
            setField(null);
            setFeedback('Choose a text field for this draft or clear it to use the menu.');
          } else if (result.field) requestAnimationFrame(() => editor.current?.focus());
          else setFeedback('For text, select the inside of a text box or use Find missing field.');
        }
        requestFrame.current?.();
      } catch (err) {
        setField(null);
        if (body.type === 'nextBlank') { setFeedback(err.message); return; }
        setInputError(err.message || 'Input failed. Check the form before continuing.');
      } finally { setPending(n => n - 1); }
    });
  };
  const sendRef = useRef(sendInput);
  sendRef.current = sendInput;
  const onDoneRef = useRef(onDone);
  useEffect(() => { onDoneRef.current = onDone; }, [onDone]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const remainingMs = expiresAt ? Math.max(0, expiresAt - now) : null;
  const remainingText = remainingMs == null ? '' : `${Math.floor(remainingMs / 60000)}:${String(Math.floor((remainingMs % 60000) / 1000)).padStart(2, '0')}`;
  const uploadFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploading(true);
    setUploadMsg('');
    try {
      const data = await api.liveUpload(applicationId, { file });
      setUploadMsg(`Attached ${data.fileName || file.name}. Check the form shows it before continuing.`);
      requestFrame.current?.();
    } catch (err) {
      setUploadMsg(err.message || 'Upload failed. Try again.');
    } finally {
      setUploading(false);
    }
  };
  const attachResume = async () => {
    setUploading(true);
    setUploadMsg('');
    try {
      const data = await api.liveUpload(applicationId, { resumeId });
      setUploadMsg(`Attached ${data.fileName || 'your saved resume'}. Check the form shows it before continuing.`);
      requestFrame.current?.();
    } catch (err) {
      setUploadMsg(err.message || 'Could not attach the saved resume.');
    } finally {
      setUploading(false);
    }
  };

  useEffect(() => {
    if (!applicationId) return undefined;
    let stopped = false;
    let timer, fetching = false, again = false;
    const tick = async () => {
      clearTimeout(timer);
      if (fetching) { again = true; return; }
      fetching = true;
      if (stopped) return;
      try {
        const frame = await api.liveFrame(applicationId);
        if (stopped) return;
        if (frame.expiresAt) setExpiresAt(frame.expiresAt);
        if (frame.domain) setDomain(frame.domain);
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
      fetching = false;
      if (!stopped) timer = setTimeout(tick, again ? 0 : 1000);
      again = false;
    };
    requestFrame.current = tick;
    tick();
    const node = screenRef.current;
    let wheelTimer, amount = 0;
    const onWheel = (event) => {
      event.preventDefault();
      amount += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      if (!wheelTimer) wheelTimer = setTimeout(() => {
        sendRef.current({type:'scroll', deltaX:0, deltaY:amount});
        amount = 0; wheelTimer = null;
      },100);
    };
    if (node) node.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      stopped = true;
      clearTimeout(timer); clearTimeout(wheelTimer);
      requestFrame.current = null;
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
    if (draft && field) { setFeedback('Insert or clear your draft before selecting another field.'); return; }
    const image = screenRef.current.querySelector('img');
    if (!image) return;
    const rect = image.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX >= rect.right ||
        event.clientY < rect.top || event.clientY >= rect.bottom) return;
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
  const checkOnly = /without resubmitting/i.test(notice);
  return (
    <dialog ref={panel} aria-label="Application browser" className="guided-form"
      onCancel={event => { event.preventDefault(); setExpanded(false); }}>
      <header>
        <div className="guide-title"><small>{company || 'Application browser'}</small><strong>{jobTitle || 'Complete your application'}</strong></div>
        <span role="status">{offline ? 'Reconnecting…' : frameUrl ? 'Connected' : 'Connecting…'}</span>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setExpanded(!expanded)}>{expanded ? 'Back to dashboard' : 'Expand browser'}</button>
      </header>
      <div className="guided-tools" style={{ padding: '8px 0 0', alignItems: 'center' }}>
        <span className="small muted">{domain ? `On ${domain}` : 'Employer form'}</span>
        {remainingText && <span className="small" role="timer" title="The live step closes after 10 minutes without activity.">Session ends in {remainingText}</span>}
        <button type="button" className="btn btn-outline btn-sm" disabled={disabled} onClick={() => sendInput({ type: 'reload' })}>Reload form</button>
        <button type="button" className="btn-ghost btn-sm" onClick={() => setExpanded(false)}>Back to Job History</button>
      </div>
      <div className="guide-step">
        <strong>{checkOnly ? 'Verify your application' : kind === 'captcha' ? 'Complete verification' : 'Your turn'}</strong>
        <span>{checkOnly ? 'Finish the employer’s verification below. Checking the receipt won’t submit again.' : 'Choose a field in the employer form. Jobfinda will wait for you to continue.'}</span>
      </div>
      {statusText && <p className="small">{statusText}</p>}
      <div className="guided-layout">
      <div className="guided-preview">
      <div
        className="guided-screen"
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
        <div className="guided-tools">
          {[-480,480].map(deltaY => <button key={deltaY} type="button" className="btn btn-outline btn-sm" disabled={disabled}
            onClick={()=>sendInput({type:'scroll',deltaX:0,deltaY})}>{deltaY<0?'↑ Scroll up':'↓ Scroll down'}</button>)}
        </div>
      </div>
      <div className="guided-controls">
        {offline && <p role="alert">Connection interrupted. Waiting for a fresh view…</p>}
        {kind === 'captcha' && <p>Complete any visible CAPTCHA yourself. A protection badge alone requires no action. The agent may resume after verification.</p>}
        {notice && <p role="status" className="guided-note">{notice}</p>}
        <div className="guided-tools">
          <button type="button" className="btn btn-outline btn-sm" disabled={disabled || uploading} onClick={() => fileRef.current?.click()}>{uploading ? 'Attaching…' : 'Attach a file'}</button>
          <input ref={fileRef} type="file" accept=".pdf,.doc,.docx" style={{ display: 'none' }} onChange={uploadFile} />
          {resumeId && <button type="button" className="btn btn-outline btn-sm" disabled={disabled || uploading} onClick={attachResume}>Attach saved resume</button>}
        </div>
        {uploadMsg && <p role="status" className="small">{uploadMsg}</p>}
        <div className="guided-tools">
          <button type="button" className="btn btn-sm" disabled={disabled || !!pending || !!draft} onClick={()=>sendInput({type:'nextBlank'})}>Find missing field</button>
          {['Shift+Tab','Tab'].map(key=><button key={key} type="button" className="btn btn-outline btn-sm" disabled={disabled || !!pending || !!draft}
            onClick={()=>sendInput({type:'key',key})}>{key==='Tab'?'Next field':'Previous field'}</button>)}
        </div>
        <p className="small muted">Check uploads and dropdowns in the employer form. Never enter passwords.</p>
        <div className="guide-answer">
        <label htmlFor={'live-type-' + applicationId} aria-live="polite">
          {field ? field.label + (field.required?' · Required':'') : 'Choose a field in the form'}
        </label>
        {field?.choices && !draft ? <select ref={editor} id={'live-type-'+applicationId}
          style={{width:'100%',padding:12,borderRadius:10,fontSize:16}} disabled={disabled || !!pending} value=""
          onChange={event=>{
            const option=field.choices.find(o=>String(o.index)===event.target.value);
            if (option) sendInput({type:'choose',revision:field.revision,index:option.index,label:option.label});
          }}>
          <option value="" disabled>Choose an employer option</option>
          {field.choices.map(o=><option key={o.index} value={o.index}>{o.label}</option>)}
        </select> : field?.kind === 'date' ? <>
        <input ref={editor} id={'live-type-' + applicationId} type="date" style={{width:'100%',padding:12,borderRadius:10,fontSize:16}}
          disabled={disabled || !!pending} value={dateValue} onChange={event => setDateValue(event.target.value)} />
        <div className="guided-tools">
          <button type="button" className="btn btn-sm" disabled={disabled || !!pending || !dateValue}
            onClick={()=>sendInput({type:'date',value:dateValue,revision:field.revision})}>Set date</button>
        </div>
        </> : field?.kind === 'checkbox' ? <>
        <button type="button" className="btn btn-sm" disabled={disabled || !!pending}
          onClick={()=>sendInput({type:'toggle',revision:field.revision})}>{field.filled ? 'Checked — tap to uncheck' : 'Unchecked — tap to check'}</button>
        </> : <>
        {field?.filled && <small>Already filled. New text goes at the cursor.</small>}
        <textarea ref={editor} id={'live-type-' + applicationId} rows={2} maxLength={10000} readOnly={!!pending || busy || !field || offline}
          value={draft} placeholder={field?'Type your answer here':'Choose a field to start typing'} onChange={event=>{setDraft(event.target.value);setFeedback('');}} autoComplete="off" />
        <div className="guided-tools">
          <button type="button" className="btn btn-sm" disabled={disabled || !!pending || !draft || !field || !!field.choices}
            onClick={()=>sendInput({type:'insert',text:draft,revision:field.revision})}>Insert answer</button>
          <button type="button" className="btn-ghost btn-sm" disabled={!!pending || !draft} onClick={()=>setDraft('')}>Clear draft</button>
        </div>
        </>}
        </div>
        <p role="status" className="small">{pending?'Updating the form…':feedback || (draft?'Insert or clear this answer before continuing.':'')}</p>
        {inputError && <div role="alert">{inputError} <button type="button" onClick={()=>setInputError('')}>I checked the form</button></div>}
        <details>
          <summary>Keyboard and dropdown controls</summary>
          <div className="guided-tools">
            {Object.entries({ArrowUp:'↑ Option',ArrowDown:'↓ Option',Space:'Toggle',Escape:'Esc',Backspace:'Backspace'}).map(([key,label]) =>
              <button key={key} type="button" className="btn btn-outline btn-sm" disabled={disabled || !!pending || !!draft} onClick={()=>sendInput({type:'key',key})}>{label}</button>)}
          </div>
        </details>
        <footer>
          <small>{checkOnly?'Check for a receipt without sending again.':'Continue lets Jobfinda submit this application. Check your answers first.'}</small>
          <div className="guided-tools">
            <button type="button" className="btn btn-sm" disabled={disabled || !!pending || !!draft || !!inputError} onClick={()=>finish('continue')}>{busy?'Checking…':checkOnly?'Check receipt':'Continue to submit'}</button>
            <button type="button" className="btn btn-outline btn-sm" disabled={busy || !!pending} onClick={()=>finish('cancel')}>Cancel session</button>
          </div>
        </footer>
      </div>
      </div>
    </dialog>
  );
}
