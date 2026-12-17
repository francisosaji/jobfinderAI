import React, { useEffect, useState } from 'react';
import { CheckIcon } from '../lib/icons.jsx';
import { api } from '../lib/api.js';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// Automation / Schedule (Muse v34) — status pill, three assurance boxes,
// days/time/timezone/saved-search form. Defaults: 1 application/day,
// max 5 credits/day, minimum match 60.
const modeLabel = mode => ({smart:'Smart Apply',auto:'Submit automatically for me',review:'Prepare drafts for my review'}[mode] || 'Prepare drafts for my review');

export default function Automation({ user, onSchedulesChange }) {
  const [schedules, setSchedules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    time: '09:00',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York',
    mode: 'review',
    applicationsPerDay: 1,
    savedSearch: '',
    maxCreditsPerDay: 5,
    minMatch: 60,
  });
  const [enabled, setEnabled] = useState(false);
  const [ready, setReady] = useState(null);
  const [staging, setStaging] = useState(false);
  const [runResult, setRunResult] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    api.getAutomation()
      .then((data) => { setEnabled(!!data.autoSubmitEnabled); setReady(data.autosubmitReady ?? null); setStaging(!!data.stagingVerified); setSchedules(data.automations || []); onSchedulesChange?.(data.automations || []); })
      .catch((err) => setError(err.message || 'Could not load automation schedules.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  const toggleDay = (day) => {
    setForm((f) => ({
      ...f,
      days: f.days.includes(day) ? f.days.filter((d) => d !== day) : [...f.days, day],
    }));
  };

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    setRunResult(null);
    try {
      await api.saveAutomation({
        mode: form.mode,
        authorized: e.currentTarget.elements.authorize?.checked === true,
        days: form.days,
        timeOfDay: form.time,
        timezone: form.timezone,
        applicationsPerDay: form.applicationsPerDay,
        maxCreditsPerDay: form.maxCreditsPerDay,
        minMatch: form.minMatch,
        savedSearch: form.savedSearch ? { query: form.savedSearch } : {},
      });
      setNotice(form.mode !== 'review' ? modeLabel(form.mode) + ' enabled for this schedule. You can pause future submissions below.' : 'Review mode saved. Drafts will wait for your approval.');
      set('mode', 'review');
      load();
    } catch (err) {
      setError(err.message || 'Could not save the schedule.');
    } finally {
      setBusy(false);
    }
  };

  const act = async (id, action) => {
    setError('');
    setRunResult(null);
    const schedule = schedules.find(s => s.id === id);
    if (action === 'run-now' && schedule?.mode !== 'review' &&
        !window.confirm('Start ' + modeLabel(schedule.mode) + ' now? This can send applications to employers and use up to ' +
          Math.min(schedule.maxCreditsPerDay, schedule.applicationsPerDay * 5) + ' credits.')) return;
    const pastTense = { 'run-now': 'ran now', pause: 'paused', resume: 'resumed', cancel: 'cancelled' }[action] || `${action}d`;
    try {
      const result = await api.automationAction(id, action);
      if (action === 'run-now' && result && typeof result.applied === 'number') setRunResult(result);
      else setNotice(result.skippedReason || `Schedule ${pastTense}.`);
      load();
    } catch (err) {
      setError(err.message || `Could not ${action} the schedule.`);
    }
  };

  if (!user) {
    return (
      <div>
        <h1>Automation / Schedule</h1>
        <p className="muted">Choose when to search and which applications Jobfinda can send for you.</p>
        <div className="card">
          <p>Create a free account to set up automation — you get 15 free credits on signup.</p>
          <a className="btn" href="/signup">Create free account</a>
        </div>
      </div>
    );
  }

  const active = schedules.find((s) => s.status === 'active');
  const statusLabel = schedules.length === 0 ? 'Not set up' : active ? 'Active' : schedules[0].status === 'paused' ? 'Paused' : schedules[0].status || 'Not set up';
  // Automatic submission needs all three: the env switch, a ready browser,
  // and the controlled staging test passed. The server enforces the same
  // gates; this only explains them before the user tries.
  const autoAllowed = enabled && ready === true && staging === true;
  const autoStatus = !enabled
    ? 'Automatic submission is off on this server. Schedules prepare drafts for your review.'
    : ready === false
      ? 'Automatic submission is on, but the application browser is not ready yet. Schedules prepare drafts for your review.'
      : !staging
        ? 'Automatic submission is held until the controlled staging test passes. Schedules prepare drafts for your review.'
        : 'Automatic submission is ready — schedules can submit for you.';

  return (
    <div>
      <h1>Automation / Schedule</h1>
      <p className="muted" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        Choose when to search and which applications Jobfinda can send for you.
        <span className={`pill ${statusLabel === 'Active' ? 'pill-green' : 'pill-grey'}`}>{statusLabel}</span>
      </p>

      {!loading && <p className="small muted" role="status">{autoStatus}</p>}
      {runResult && (
        <div className="card" role="status" style={{ marginBottom: 16 }}>
          <strong>Run finished — watch it live</strong>
          <p className="small" style={{ margin: '6px 0' }}>
            {runResult.applied} submitted · {runResult.prepared || 0} prepared · {runResult.needsAccount || 0} need attention · {runResult.skipped || 0} skipped · {runResult.failed || 0} failed
            {runResult.skippedReason ? ` — ${runResult.skippedReason}` : ''}
          </p>
          <p className="small muted" style={{ margin: '0 0 8px' }}>Each submitted application costs 5 credits, charged only after the employer confirms it. Forms that need you will open in Job History — finish them there, in the live browser.</p>
          <a className="btn btn-outline btn-sm" href="/dashboard/history">View in Job History</a>
        </div>
      )}

      {notice && <div className="success"><CheckIcon size={15} /> {notice}</div>}
      {error && <div className="error">{error}</div>}

      <div className="grid-3" style={{ marginBottom: 20 }}>
        <div className="card assurance"><strong>Never twice</strong><p className="small muted" style={{ margin: '4px 0 0' }}>A job you already applied to is always skipped.</p></div>
        <div className="card assurance"><strong>Your rules</strong><p className="small muted" style={{ margin: '4px 0 0' }}>Dealbreakers and minimum match are respected.</p></div>
        <div className="card assurance"><strong>Credits safe</strong><p className="small muted" style={{ margin: '4px 0 0' }}>Stops at your daily cap, and below 5 credits.</p></div>
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <h3>New schedule</h3>
        <form onSubmit={save}>
          <div className="field">
            <label>Days</label>
            <div className="chip-row">
              {DAYS.map((day) => (
                <button
                  key={day}
                  type="button"
                  className={`chip ${form.days.includes(day) ? 'selected' : ''}`}
                  onClick={() => toggleDay(day)}
                >
                  {day}
                </button>
              ))}
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="auto-time">Time</label>
              <input id="auto-time" type="time" value={form.time} onChange={(e) => set('time', e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="auto-tz">Timezone</label>
              <input id="auto-tz" type="text" value={form.timezone} onChange={(e) => set('timezone', e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="auto-per-day">Applications per day</label>
              <input id="auto-per-day" type="number" min={1} max={20} value={form.applicationsPerDay} onChange={(e) => set('applicationsPerDay', Number(e.target.value))} required />
            </div>
            <div className="field">
              <label htmlFor="auto-max-credits">Max credits per day</label>
              <input id="auto-max-credits" type="number" min={5} max={100} step={5} value={form.maxCreditsPerDay} onChange={(e) => set('maxCreditsPerDay', Number(e.target.value))} required />
            </div>
            <div className="field">
              <label htmlFor="auto-min-match">Minimum match (%)</label>
              <input id="auto-min-match" type="number" min={0} max={100} value={form.minMatch} onChange={(e) => set('minMatch', Number(e.target.value))} required />
            </div>
            <div className="field">
              <label htmlFor="auto-search">Saved search / preferences</label>
              <input id="auto-search" type="text" value={form.savedSearch} onChange={(e) => set('savedSearch', e.target.value)} placeholder="e.g. Registered Nurse, New York, full-time" />
            </div>
          </div>
          <fieldset style={{border:'1px solid var(--border)',borderRadius:14,padding:16,marginBottom:16,minWidth:0}}>
            <legend>Application mode</legend>
            <label><input type="radio" name="mode" checked={form.mode === 'review'} onChange={() => set('mode','review')} /> Prepare drafts for my review</label>
            <p className="small muted">Review each application in Job History. Nothing is sent automatically.</p>
            <label><input type="radio" name="mode" disabled={!autoAllowed} checked={form.mode === 'auto'} onChange={() => set('mode','auto')} /> Submit automatically for me</label>
            <p className="small muted">Send eligible applications that meet your minimum match of {form.minMatch}%.</p>
            <label><input type="radio" name="mode" disabled={!autoAllowed} checked={form.mode === 'smart'} onChange={() => set('mode','smart')} /> Smart Apply <span className="pill pill-green">Recommended</span></label>
            <p className="small muted">Start with the strongest matches. Send eligible applications at {Math.max(70,form.minMatch)}% or higher.{form.minMatch < 70 ? ' Keep matches from your minimum up to 69% for review.' : ' Your minimum already excludes weaker matches.'} Drafts count toward this schedule’s application limit.</p>
            {!autoAllowed ? <p className="small muted">{autoStatus}</p> : form.mode !== 'review' && <p className="small muted">Send my resume, cover letter and saved answers to matching employers on supported forms or approved email addresses. Each confirmed form or mail server acceptance costs 5 credits. Unanswered questions and verification steps wait in Job History.</p>}
            <p className="small">Once per local day per schedule, including manual runs. A new schedule can run today if its time has passed. Each schedule has its own limit. Pausing stops new submissions.</p>
            {form.mode !== 'review' && <label><input name="authorize" type="checkbox" key={JSON.stringify(form)} required /> I authorize up to {Math.min(form.applicationsPerDay, Math.floor(form.maxCreditsPerDay / 5))} applications per day under these settings.</label>}
          </fieldset>
          <button type="submit" className="btn" disabled={busy || (form.mode !== 'review' && !autoAllowed)}>{busy ? 'Saving…' : form.mode !== 'review' ? 'Enable ' + modeLabel(form.mode) : 'Save review schedule'}</button>
        </form>
      </div>

      <h2>Your schedules</h2>
      {loading ? (
        <p className="muted">Loading schedules…</p>
      ) : schedules.length === 0 ? (
        <p className="muted">No schedules yet — create one above.</p>
      ) : (
        schedules.map((s) => (
          <div key={s.id} className="card" style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <div style={{ flex: '1 1 220px' }}>
                <p><strong>{modeLabel(s.mode)}</strong></p>
                {s.lastSummary && <p className="small" role="status">Last run · {s.lastSummary.prepared} prepared {s.lastSummary.forReview > 0 && <>· {s.lastSummary.forReview} awaiting review </>} · {s.lastSummary.applied} submitted · {s.lastSummary.needsAccount} need attention · {s.lastSummary.skipped} skipped · {s.lastSummary.failed} failed</p>}
                <strong>{(s.days || []).join(', ')} at {s.timeOfDay || s.time} {s.timezone ? `(${s.timezone})` : ''}</strong>
                <p className="small muted" style={{ margin: '4px 0 0' }}>
                  {s.applicationsPerDay} applications/day · max {s.maxCreditsPerDay} credits/day ·
                  min {s.minMatch}% match {s.savedSearch?.query ? `· “${s.savedSearch.query}”` : ''}
                </p>
                <span className={`pill ${s.status === 'active' ? 'pill-green' : 'pill-amber'}`}>{s.status || 'Active'}</span>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-outline btn-sm" disabled={s.status !== 'active'} onClick={() => act(s.id, 'run-now')}>{s.mode === 'review' ? 'Prepare applications now' : 'Start applying now'}</button>
                {s.status === 'cancelled' ? null : s.status === 'paused' ? (
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => act(s.id, 'resume')}>Resume</button>
                ) : (
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => act(s.id, 'pause')}>Pause</button>
                )}
                <button type="button" className="btn-ghost btn-sm" disabled={s.status === 'cancelled'} onClick={() => { if (window.confirm('Cancel this schedule?')) act(s.id, 'cancel'); }}>Cancel</button>
              </div>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
