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
  useEffect(() => {
    api.getApplicantDetails().then(({ applicationAnswers }) => {
      const answers = Object.fromEntries(applicationAnswers.map(a => [a.key, a.answer]));
      setValues(Object.fromEntries(fields.map(([key]) => [key, answers[key] || ''])));
    }).catch(err => setMessage(err.message));
  }, []);
  const save = async e => {
    e.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      await api.saveApplicantDetails(values);
      setMessage('Application details saved.');
    } catch (err) { setMessage(err.message); }
    finally { setBusy(false); }
  };
  return <section className="card" style={{ marginBottom: 20 }}>
    <h3>Application details</h3>
    <p className="small muted">These optional answers can be shared with employers when you apply. Use your current city here. Set remote work preferences in Jobs. Clear a field and save to remove it.</p>
    {values && <form onSubmit={save}>
      <div className="grid-2">
        {fields.map(([key, label, type]) => <div key={key} className="field">
          <label htmlFor={'detail-' + key}>{label}</label>
          <input id={'detail-' + key} type={type} maxLength={500} value={values[key]} disabled={busy}
            onChange={e => { setMessage(''); setValues({ ...values, [key]: e.target.value }); }} />
        </div>)}
      </div>
      <button disabled={busy} className="btn btn-sm">{busy ? 'Saving…' : 'Save application details'}</button>
    </form>}
    {message && <p role="status">{message}</p>}
  </section>;
}
