import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

const fields = [
  ['location', 'Current city and region', 'text'],
  ['phone', 'Phone with country code', 'tel'],
  ['linkedin', 'LinkedIn URL', 'url'],
  ['website', 'Portfolio URL', 'url'],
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
      setValues(Object.fromEntries(fields.map(([key]) => [key, answers[key] || ''])));
      setNeedsCorrection(flagged || []);
    }).catch(err => setMessage(err.message));
  }, []);
  const save = async e => {
    e.preventDefault();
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
  const labelFor = key => (fields.find(([k]) => k === key) || [])[1] || key;
  return <section className="card" style={{ marginBottom: 20 }}>
    <h3>Application details</h3>
    <p className="small muted">These optional answers can be shared with employers when you apply. Use your current city here. Set remote work preferences in Jobs. Clear a field and save to remove it.</p>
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
      <button disabled={busy} className="btn btn-sm">{busy ? 'Saving…' : 'Save application details'}</button>
    </form>}
    {message && <p role="status">{message}</p>}
  </section>;
}
