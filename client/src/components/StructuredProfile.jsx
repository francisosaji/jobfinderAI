import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

/**
 * Structured profile (Phase 1): education and employment with dates,
 * typed work-authorisation / sponsorship / relocation answers, and
 * consents kept as checkboxes in their own section — never free text
 * in a contact field. The agent fills employer forms from these rows,
 * so a missing date is asked for once here, not on every application.
 *
 * "Fill from my resume" re-runs the structured resume parser and
 * loads its education/employment into the form for review — nothing
 * is saved until the user presses Save.
 */
const CONSENT_LABELS = [
  ['text_messages', 'Text messages about my applications'],
  ['email_marketing', 'Emails about new features'],
  ['ai_transcription', 'Allow AI transcription of my interviews'],
  ['demographic_survey', 'Share demographic answers for employer surveys'],
];

const blankEducation = () => ({ school: '', degree: '', field: '', startDate: '', endDate: '', current: false });
const blankEmployment = () => ({ employer: '', title: '', location: '', startDate: '', endDate: '', current: false });

const dateHint = 'YYYY or YYYY-MM, e.g. 2020 or 2020-01';

export default function StructuredProfile() {
  const [profile, setProfile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [message, setMessage] = useState('');
  const [parseNote, setParseNote] = useState('');

  useEffect(() => {
    api.getStructuredProfile()
      .then(({ profile: p }) => setProfile({
        education: (p.education || []).map((e) => ({ ...e })),
        employment: (p.employment || []).map((e) => ({ ...e })),
        consents: { ...p.consents },
        preferredName: p.preferredName || '',
        relocationWilling: p.relocationWilling || '',
        workAuthorization: p.workAuthorization || '',
        sponsorship: p.sponsorship || '',
        needsCorrection: p.needsCorrection || [],
      }))
      .catch((err) => setMessage(err.message));
  }, []);

  const setRow = (list, i, patch) => setProfile((prev) => ({
    ...prev,
    [list]: prev[list].map((row, j) => (j === i ? { ...row, ...patch } : row)),
  }));
  const addRow = (list, blank) => setProfile((prev) => ({ ...prev, [list]: [...prev[list], blank()] }));
  const removeRow = (list, i) => setProfile((prev) => ({ ...prev, [list]: prev[list].filter((_, j) => j !== i) }));

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const { profile: p } = await api.saveStructuredProfile({
        education: profile.education,
        employment: profile.employment,
        consents: profile.consents,
        preferredName: profile.preferredName || null,
        relocationWilling: profile.relocationWilling || null,
        workAuthorization: profile.workAuthorization || null,
        sponsorship: profile.sponsorship || null,
      });
      setProfile((prev) => ({ ...prev, needsCorrection: p.needsCorrection || [] }));
      setMessage('Education and employment saved. The agent will use these to fill employer forms.');
    } catch (err) { setMessage(err.message); }
    finally { setBusy(false); }
  };

  const fillFromResume = async () => {
    setParsing(true);
    setParseNote('');
    setMessage('');
    try {
      const { resumes } = await api.getResumes();
      const latest = (resumes || []).find((r) => !r.tailored_label && !r.tailored_for_job_id);
      if (!latest) { setParseNote('Upload a resume first.'); return; }
      const { resume } = await api.parseResume(latest.id);
      const parsed = resume?.parsed;
      if (!parsed) { setParseNote('Could not read this resume. Enter the details below.'); return; }
      const warnings = resume.parseWarnings || [];
      setProfile((prev) => ({
        ...prev,
        education: (parsed.education || []).map((r) => ({
          school: r.school || '', degree: r.degree || '', field: r.field || '',
          startDate: r.startDate || '', endDate: r.endDate || '', current: !!r.current,
        })),
        employment: (parsed.employment || []).map((r) => ({
          employer: r.employer || '', title: r.title || '', location: r.location || '',
          startDate: r.startDate || '', endDate: r.endDate || '', current: !!r.current,
        })),
      }));
      setParseNote(warnings.includes('dates_unreadable')
        ? 'Resume read, but its dates could not be extracted — please fill in the dates below once, then save.'
        : warnings.includes('dates_missing')
          ? 'Resume read, but no dates were found in it — please fill in the dates below once, then save.'
          : 'Filled from your resume — check the dates, then save.');
    } catch (err) { setMessage(err.message); }
    finally { setParsing(false); }
  };

  if (!profile) return null;
  const dateFields = (row, onChange) => (<>
    <div className="field">
      <label>Start ({dateHint})</label>
      <input type="text" inputMode="numeric" placeholder="2020-01" value={row.startDate || ''} disabled={busy}
        onChange={(e) => onChange({ startDate: e.target.value })} />
    </div>
    <div className="field">
      <label>End ({dateHint})</label>
      <input type="text" inputMode="numeric" placeholder="2022-12" value={row.endDate || ''} disabled={busy || row.current}
        onChange={(e) => onChange({ endDate: e.target.value })} />
    </div>
    <div className="field">
      <label>&nbsp;</label>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 400 }}>
        <input type="checkbox" checked={!!row.current} disabled={busy}
          onChange={(e) => onChange({ current: e.target.checked, endDate: e.target.checked ? '' : row.endDate })} />
        Current
      </label>
    </div>
  </>);

  return (
    <section className="card" style={{ marginBottom: 20 }}>
      <h3>Education &amp; employment</h3>
      <p className="small muted">
        The agent fills employer forms from these rows — including the education and employment
        history sections Greenhouse asks for. Enter each date once here; the agent will not ask
        again on every application.
      </p>
      <form onSubmit={save}>
        <h4 style={{ marginBottom: 8 }}>Education</h4>
        {profile.education.map((row, i) => (
          <div key={i} className="grid-2" style={{ marginBottom: 8 }}>
            <div className="field"><label>School</label>
              <input type="text" value={row.school} disabled={busy} onChange={(e) => setRow('education', i, { school: e.target.value })} required />
            </div>
            <div className="field"><label>Degree</label>
              <input type="text" placeholder="PhD, MBA, MS…" value={row.degree || ''} disabled={busy} onChange={(e) => setRow('education', i, { degree: e.target.value })} />
            </div>
            <div className="field"><label>Field of study</label>
              <input type="text" placeholder="Information Security" value={row.field || ''} disabled={busy} onChange={(e) => setRow('education', i, { field: e.target.value })} />
            </div>
            {dateFields(row, (patch) => setRow('education', i, patch))}
            <div><button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => removeRow('education', i)}>Remove</button></div>
          </div>
        ))}
        <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => addRow('education', blankEducation)}>Add education</button>

        <h4 style={{ margin: '20px 0 8px' }}>Employment</h4>
        {profile.employment.map((row, i) => (
          <div key={i} className="grid-2" style={{ marginBottom: 8 }}>
            <div className="field"><label>Employer</label>
              <input type="text" value={row.employer} disabled={busy} onChange={(e) => setRow('employment', i, { employer: e.target.value })} required />
            </div>
            <div className="field"><label>Job title</label>
              <input type="text" value={row.title || ''} disabled={busy} onChange={(e) => setRow('employment', i, { title: e.target.value })} />
            </div>
            <div className="field"><label>Location</label>
              <input type="text" value={row.location || ''} disabled={busy} onChange={(e) => setRow('employment', i, { location: e.target.value })} />
            </div>
            {dateFields(row, (patch) => setRow('employment', i, patch))}
            <div><button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => removeRow('employment', i)}>Remove</button></div>
          </div>
        ))}
        <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => addRow('employment', blankEmployment)}>Add employment</button>

        <h4 style={{ margin: '20px 0 8px' }}>Preferences</h4>
        <div className="grid-2">
          <div className="field"><label>Preferred name</label>
            <input type="text" value={profile.preferredName} disabled={busy} onChange={(e) => setProfile({ ...profile, preferredName: e.target.value })} />
          </div>
          <div className="field"><label>Willing to relocate?</label>
            <select value={profile.relocationWilling} disabled={busy} onChange={(e) => setProfile({ ...profile, relocationWilling: e.target.value })}>
              <option value="">Not set</option><option value="yes">Yes</option><option value="no">No</option>
            </select>
          </div>
          <div className="field"><label>Authorised to work in the US?</label>
            <select value={profile.workAuthorization} disabled={busy} onChange={(e) => setProfile({ ...profile, workAuthorization: e.target.value })}>
              <option value="">Not set</option><option value="yes">Yes</option><option value="no">No</option>
            </select>
          </div>
          <div className="field"><label>Need visa sponsorship?</label>
            <select value={profile.sponsorship} disabled={busy} onChange={(e) => setProfile({ ...profile, sponsorship: e.target.value })}>
              <option value="">Not set</option><option value="yes">Yes</option><option value="no">No</option>
            </select>
          </div>
        </div>

        <h4 style={{ margin: '20px 0 8px' }}>Consents</h4>
        <p className="small muted">These are stored separately from your contact details — a consent answer can never be saved as a phone number or city.</p>
        {CONSENT_LABELS.map(([key, label]) => (
          <label key={key} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, fontWeight: 400 }}>
            <input type="checkbox" checked={!!profile.consents[key]} disabled={busy}
              onChange={(e) => setProfile({ ...profile, consents: { ...profile.consents, [key]: e.target.checked } })} />
            {label}
          </label>
        ))}

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
          <button disabled={busy} className="btn btn-sm">{busy ? 'Saving…' : 'Save education & employment'}</button>
          <button type="button" className="btn btn-outline btn-sm" disabled={busy || parsing} onClick={fillFromResume}>
            {parsing ? 'Reading resume…' : 'Fill from my resume'}
          </button>
        </div>
      </form>
      {parseNote && <p role="status">{parseNote}</p>}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
