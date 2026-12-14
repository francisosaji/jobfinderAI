import React, { useState } from 'react';

export function answerableQuestions(app) {
  if (!app || app.status !== 'in_review' || !app.failureReason) return [];
  const questions = app.packet?.unknownQuestions || [];
  return questions.filter((q) => q && q.key && q.type !== 'file' && q.key !== 'resume');
}

export default function ApplicationQuestions({ questions, idPrefix, disabled, onSubmit }) {
  const [values, setValues] = useState({});
  const [error, setError] = useState('');
  if (!questions || !questions.length) return null;

  const submit = (e) => {
    e.preventDefault();
    const answers = {};
    for (const q of questions) {
      const value = String(values[q.key] || '').trim();
      if (!value) {
        setError('Enter an answer for each question.');
        return;
      }
      answers[q.key] = value;
    }
    setError('');
    onSubmit(answers);
  };

  return (
    <form onSubmit={submit} style={{ marginTop: 10 }}>
      {questions.map((q) => {
        const id = `${idPrefix}-${q.key}`;
        const options = q.options || [];
        return (
          <div className="field" key={q.key} style={{ marginBottom: 10, maxWidth: 420 }}>
            <label htmlFor={id} className="small">{q.label}</label>
            {options.length > 0 ? (
              <select
                id={id}
                value={values[q.key] || ''}
                disabled={disabled}
                required
                onChange={(e) => setValues((prev) => ({ ...prev, [q.key]: e.target.value }))}
              >
                <option value="" />
                {options.map((o) => (
                  <option key={o.value || o.label} value={o.label}>{o.label}</option>
                ))}
              </select>
            ) : (
              <input
                id={id}
                type="text"
                value={values[q.key] || ''}
                disabled={disabled}
                required
                maxLength={4000}
                autoComplete="off"
                onChange={(e) => setValues((prev) => ({ ...prev, [q.key]: e.target.value }))}
              />
            )}
          </div>
        );
      })}
      {error && <p className="small" style={{ color: 'var(--red)', margin: '0 0 8px' }}>{error}</p>}
      <button type="submit" className="btn btn-sm" disabled={disabled}>{disabled ? 'Submitting…' : 'Save answers and submit application'}</button>
    </form>
  );
}
