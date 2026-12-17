import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

const fields = [
  ['location', 'Current city and region', 'text'],
  ['phone', 'Phone with country code', 'tel'],
  ['linkedin', 'LinkedIn URL', 'url'],
  ['reuse_salary_usd', 'Desired annual base salary in USD (whole dollars)', 'text'],
  ['reuse_years', 'Total years of professional experience (whole years)', 'text'],
  ['reuse_notice', 'Availability · notice period in days (0 if immediate)', 'text'],
  ['reuse_education', 'Highest degree earned', 'text'],
  ['reuse_certifications', 'Professional certifications', 'text'],
  ['website', 'Portfolio URL', 'url'],
];

const yesNo = ['Yes','No'];
const preferences = [
  ['reuse_us_citizen','Are you a U.S. citizen?',yesNo],
  ['reuse_us_authorized','Are you authorized to work in the United States?',yesNo],
  ['reuse_us_sponsor','Will you now or in the future require visa sponsorship in the United States?',yesNo],
  ['reuse_relocate','Are you willing to relocate?',yesNo],
  ['reuse_ethnicity','Are you Hispanic or Latino? (voluntary)', ['Yes','No','Prefer not to answer']],
  ['reuse_gender','Gender (voluntary)', ['Male','Female','Man','Woman','Non-binary','Prefer not to answer']]
];

// Consents live here, as their own checkboxes, and are stored under their
// own keys — never as contact details. An older client stored consent
// sentences ("Yes - I consent to receiving text messages") in the phone
// and city fields; those rows are flagged, never reused, and can be
// cleared from the banner below.
const CONSENTS = [
  ['consent_text_messages', 'I consent to receiving text messages about my applications'],
  ['consent_expectations', 'I agree to the employer\u2019s application expectations when I apply'],
];

const FIELD_LABELS = { phone: 'Phone', location: 'Current city and region' };

function parseEntries(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function looksLikeConsentText(value) {
  const s = String(value || '').trim();
  return /^(?:yes|no|true|false)$/i.test(s)
    || /\b(?:consent|agree|expectations|arbitration|interview|messages|acknowledge|accept|certify)\b/i.test(s);
}

function entriesValid(entries, label) {
  for (const [i, e] of entries.entries()) {
    if (e.start && e.end && !e.current && e.end < e.start) {
      return `${label} entry ${i + 1}: the end date is before the start date.`;
    }
  }
  return '';
}

export default function ApplicantDetails() {
  const [values, setValues] = useState(null);
  const [flagged, setFlagged] = useState([]);
  const [consents, setConsents] = useState({ consent_text_messages: false, consent_expectations: false });
  const [education, setEducation] = useState([]);
  const [employment, setEmployment] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [needsCorrection, setNeedsCorrection] = useState([]);
  const [fieldError, setFieldError] = useState({});
  useEffect(() => {
    api.getApplicantDetails().then(({ applicationAnswers, flaggedAnswers, needsCorrection: flagged }) => {
      const answers = Object.fromEntries(applicationAnswers.map(a => [a.key, a.answer]));
      setValues(Object.fromEntries([...fields, ...preferences].map(([key]) => [key, answers[key] || ''])));
      setFlagged(flaggedAnswers || []);
      setNeedsCorrection(flagged || []);
      setConsents({
        consent_text_messages: answers.consent_text_messages === 'Yes',
        consent_expectations: answers.consent_expectations === 'Yes',
      });
      setEducation(parseEntries(answers.education_entries));
      setEmployment(parseEntries(answers.employment_entries));
    }).catch(err => setMessage(err.message));
  }, []);
  const clearFlagged = async (key) => {
    setMessage('');
    try {
      const data = await api.saveApplicantDetails({ [key]: '' });
      setFlagged(data.flaggedAnswers || flagged.filter((f) => f.key !== key));
      if (data.needsCorrection) setNeedsCorrection(data.needsCorrection);
      setMessage(`${FIELD_LABELS[key] || key} cleared — enter the correct value below and save.`);
    } catch (err) { setMessage(err.message || 'Could not clear that value.'); }
  };
  const save = async e => {
    e.preventDefault();
    if (values.phone?.trim() && (!/^[+]?[-0-9 ().]+$/.test(values.phone.trim()) || !/^[0-9]{7,15}$/.test(values.phone.replace(/[^0-9]/g,'')))) {
      setMessage('Enter a phone number with 7 to 15 digits, or leave it blank.');
      return;
    }
    if (values.location?.trim() && looksLikeConsentText(values.location)) {
      setMessage('That city looks like an answer to a consent question, not a place. Enter a city and region, or leave it blank.');
      return;
    }
    const entryError = entriesValid(education, 'Education') || entriesValid(employment, 'Employment');
    if (entryError) {
      setMessage(entryError);
      return;
    }
    setBusy(true);
    setMessage('');
    setFieldError({});
    try {
      const payload = {
        ...values,
        education_entries: education.length ? JSON.stringify(education) : '',
        employment_entries: employment.length ? JSON.stringify(employment) : '',
        consent_text_messages: consents.consent_text_messages ? 'Yes' : '',
        consent_expectations: consents.consent_expectations ? 'Yes' : '',
      };
      const data = await api.saveApplicantDetails(payload);
      setFlagged(data.flaggedAnswers || []);
      setNeedsCorrection(data.needsCorrection || []);
      setMessage('Application details saved.');
    } catch (err) {
      // The server rejects invalid writes per field (400) — show it
      // next to the field instead of silently storing bad data.
      if (err.field) setFieldError({ [err.field]: err.message });
      setMessage(err.message);
    }
    finally { setBusy(false); }
  };
  const editEntry = (list, setList, index, patch) => setList(list.map((entry, i) => i === index ? { ...entry, ...patch } : entry));
  return <section className="card" style={{ marginBottom: 20 }}>
    <h3>Application details</h3>
    <p className="small muted">Jobfinda can fill these details on matching forms, including scheduled applications. Clear a field and save to stop sharing it. Keep your search location separate from your home city.</p>
    {flagged.length > 0 && (
      <div className="error" role="alert" style={{ background: '#fdf1d7', borderColor: '#f0d48a', color: 'var(--amber)' }}>
        <strong>Needs correction</strong>
        <p className="small" style={{ margin: '4px 0 8px', color: 'var(--ink)' }}>
          These saved values are not valid for their fields, so Jobfinda never uses them. They came from an older version that stored consent answers as contact details. Clear each one, then enter the correct value below.
        </p>
        <ul className="small" style={{ margin: '0 0 4px', paddingLeft: 18, color: 'var(--ink)' }}>
          {flagged.map((f) => (
            <li key={f.key} style={{ marginBottom: 6 }}>
              <strong>{FIELD_LABELS[f.key] || f.key}</strong> — “{f.answer}” ({f.reason}){' '}
              <button type="button" className="btn-ghost btn-sm" onClick={() => clearFlagged(f.key)}>Clear</button>
            </li>
          ))}
        </ul>
      </div>
    )}
    {values && <form onSubmit={save}>
      <div className="grid-2">
        {fields.map(([key, label, type]) => <div key={key} className="field">
          <label htmlFor={'detail-' + key}>{label}</label>
          <input id={'detail-' + key} type={type} maxLength={500} value={values[key]} disabled={busy}
            aria-invalid={!!fieldError[key] || needsCorrection.some(r => r.key === key)}
            onChange={e => { setMessage(''); setFieldError({}); setValues({ ...values, [key]: e.target.value }); }} />
          {fieldError[key] && <p className="small" role="alert" style={{ color: 'var(--danger, #b91c1c)', margin: '4px 0 0' }}>{fieldError[key]}</p>}
          {needsCorrection.some(r => r.key === key) && !fieldError[key] && <p className="small" style={{ margin: '4px 0 0' }}>{needsCorrection.find(r => r.key === key).reason}</p>}
        </div>)}
      </div>
      <fieldset style={{border:'1px solid var(--border)',borderRadius:12,padding:16,margin:'14px 0',minWidth:0}}>
        <legend>Education</legend>
        <p className="small">Add each school with its dates. These stay in your profile; they are never pasted into a form as free text.</p>
        {education.map((entry, i) => (
          <div key={i} className="grid-2" style={{ marginBottom: 12 }}>
            <div className="field"><label htmlFor={`edu-school-${i}`}>School</label>
              <input id={`edu-school-${i}`} type="text" maxLength={200} value={entry.school || ''} disabled={busy}
                onChange={(e) => editEntry(education, setEducation, i, { school: e.target.value })} /></div>
            <div className="field"><label htmlFor={`edu-degree-${i}`}>Degree</label>
              <input id={`edu-degree-${i}`} type="text" maxLength={200} value={entry.degree || ''} disabled={busy}
                onChange={(e) => editEntry(education, setEducation, i, { degree: e.target.value })} /></div>
            <div className="field"><label htmlFor={`edu-field-${i}`}>Field of study</label>
              <input id={`edu-field-${i}`} type="text" maxLength={200} value={entry.field || ''} disabled={busy}
                onChange={(e) => editEntry(education, setEducation, i, { field: e.target.value })} /></div>
            <div className="field" style={{ display: 'flex', gap: 8 }}>
              <div style={{ flex: 1 }}><label htmlFor={`edu-start-${i}`}>Started</label>
                <input id={`edu-start-${i}`} type="month" value={entry.start || ''} disabled={busy}
                  onChange={(e) => editEntry(education, setEducation, i, { start: e.target.value })} /></div>
              <div style={{ flex: 1 }}><label htmlFor={`edu-end-${i}`}>Ended</label>
                <input id={`edu-end-${i}`} type="month" value={entry.end || ''} disabled={busy}
                  onChange={(e) => editEntry(education, setEducation, i, { end: e.target.value })} /></div>
            </div>
            <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => setEducation(education.filter((_, j) => j !== i))}>Remove this school</button>
          </div>
        ))}
        <button type="button" className="btn btn-outline btn-sm" disabled={busy || education.length >= 10} onClick={() => setEducation([...education, { school: '', degree: '', field: '', start: '', end: '' }])}>Add a school</button>
      </fieldset>
      <fieldset style={{border:'1px solid var(--border)',borderRadius:12,padding:16,margin:'14px 0',minWidth:0}}>
        <legend>Employment</legend>
        <p className="small">Add each employer with its dates. Tick “I currently work here” instead of an end date for a current role.</p>
        {employment.map((entry, i) => (
          <div key={i} className="grid-2" style={{ marginBottom: 12 }}>
            <div className="field"><label htmlFor={`emp-employer-${i}`}>Employer</label>
              <input id={`emp-employer-${i}`} type="text" maxLength={200} value={entry.employer || ''} disabled={busy}
                onChange={(e) => editEntry(employment, setEmployment, i, { employer: e.target.value })} /></div>
            <div className="field"><label htmlFor={`emp-title-${i}`}>Job title</label>
              <input id={`emp-title-${i}`} type="text" maxLength={200} value={entry.title || ''} disabled={busy}
                onChange={(e) => editEntry(employment, setEmployment, i, { title: e.target.value })} /></div>
            <div className="field" style={{ display: 'flex', gap: 8 }}>
              <div style={{ flex: 1 }}><label htmlFor={`emp-start-${i}`}>Started</label>
                <input id={`emp-start-${i}`} type="month" value={entry.start || ''} disabled={busy}
                  onChange={(e) => editEntry(employment, setEmployment, i, { start: e.target.value })} /></div>
              <div style={{ flex: 1 }}><label htmlFor={`emp-end-${i}`}>Ended</label>
                <input id={`emp-end-${i}`} type="month" value={entry.end || ''} disabled={busy || entry.current}
                  onChange={(e) => editEntry(employment, setEmployment, i, { end: e.target.value })} /></div>
            </div>
            <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={!!entry.current} disabled={busy}
                onChange={(e) => editEntry(employment, setEmployment, i, { current: e.target.checked, end: e.target.checked ? '' : entry.end })} />
              I currently work here
            </label>
            <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => setEmployment(employment.filter((_, j) => j !== i))}>Remove this employer</button>
          </div>
        ))}
        <button type="button" className="btn btn-outline btn-sm" disabled={busy || employment.length >= 15} onClick={() => setEmployment([...employment, { employer: '', title: '', start: '', end: '', current: false }])}>Add an employer</button>
      </fieldset>
      <fieldset style={{border:'1px solid var(--border)',borderRadius:12,padding:16,margin:'14px 0',minWidth:0}}>
        <legend>Consents — kept separate from your contact details</legend>
        <p className="small">Tick only what you agree to. Consents are stored on their own and are never filled into an employer form for you, and never saved as your phone number or city.</p>
        {CONSENTS.map(([key, label]) => (
          <label key={key} className="small" style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
            <input type="checkbox" checked={!!consents[key]} disabled={busy}
              onChange={(e) => setConsents({ ...consents, [key]: e.target.checked })} />
            {label}
          </label>
        ))}
      </fieldset>
      <fieldset style={{border:'1px solid var(--border)',borderRadius:12,padding:16,margin:'14px 0',minWidth:0}}>
        <legend>Optional screening answers</legend>
        <p className="small">Choose only answers you want Jobfinda to save and share automatically on matching forms, including scheduled applications. Leave each blank to opt out. Select “Do not reuse” and save to remove a preference. Existing drafts and submitted answers stay unchanged.</p>
        <div className="grid-2">
          {preferences.map(([key,label,options])=><div className="field" key={key}>
            <label htmlFor={'detail-'+key}>{label}</label>
            <select id={'detail-'+key} value={values[key]} disabled={busy}
              onChange={e=>{setMessage('');setValues({...values,[key]:e.target.value});}}>
              <option value="">Do not reuse</option>
              {options.map(o=><option key={o} value={o}>{o}</option>)}
            </select>
          </div>)}
        </div>
        <small>Review these details if your eligibility changes. Different or combined questions may still require your input.</small>
      </fieldset>
      <button disabled={busy} className="btn btn-sm">{busy ? 'Saving…' : 'Save application details'}</button>
    </form>}
    {message && <p role="status">{message}</p>}
  </section>;
}
