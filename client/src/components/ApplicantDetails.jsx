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
export default function ApplicantDetails() {
  const [values, setValues] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [needsCorrection, setNeedsCorrection] = useState([]);
  const [fieldError, setFieldError] = useState({});
  useEffect(() => {
    api.getApplicantDetails().then(({ applicationAnswers, needsCorrection: flagged }) => {
      const answers = Object.fromEntries(applicationAnswers.map(a => [a.key, a.answer]));
      setValues(Object.fromEntries([...fields, ...preferences].map(([key]) => [key, answers[key] || ''])));
      setNeedsCorrection(flagged || []);
    }).catch(err => setMessage(err.message));
  }, []);
  const save = async e => {
    e.preventDefault();
    if (values.phone?.trim() && (!/^[+]?[-0-9 ().]+$/.test(values.phone.trim()) || !/^[0-9]{7,15}$/.test(values.phone.replace(/[^0-9]/g,'')))) {
      setMessage('Enter a phone number with 7 to 15 digits, or leave it blank.');
      return;
    }
    setBusy(true);
    setMessage('');
    setFieldError({});
    try {
      const { needsCorrection: flagged } = await api.saveApplicantDetails(values);
      setNeedsCorrection(flagged || []);
      setMessage('Application details saved.');
    } catch (err) {
      // The server rejects invalid writes per field (400) — show it
      // next to the field instead of silently storing bad data.
      if (err.field) setFieldError({ [err.field]: err.message });
      setMessage(err.message);
    }
    finally { setBusy(false); }
  };
  const labelFor = key => ([...fields, ...preferences].find(([k]) => k === key) || [])[1] || key;
  return <section className="card" style={{ marginBottom: 20 }}>
    <h3>Application details</h3>
    <p className="small muted">Jobfinda can fill these details on matching forms, including scheduled applications. Clear a field and save to stop sharing it. Keep your search location separate from your home city.</p>
    {needsCorrection.length > 0 && (
      <div className="error" role="alert" style={{ marginBottom: 12 }}>
        <strong>Needs correction:</strong>{' '}
        {needsCorrection.map((row) => `${labelFor(row.key)} — ${row.reason}`).join(' ')}
        {' '}Fix the fields below and save. These values are never sent to an employer until corrected.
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
