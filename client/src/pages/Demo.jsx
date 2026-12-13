import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

// Sample demo — fully self-contained, no login, no credits, nothing is
// actually submitted. Sample applicant: Maya R. Sample job: Registered Nurse.
const DEMO_STEPS = [
  { id: 'chat', label: 'Chatting with the agent', detail: 'Maya tells Jobfinda she wants a Registered Nurse role in New York, full-time, $85k+.' },
  { id: 'resume', label: 'Uploading her resume', detail: 'Maya drops in Maya_R_Resume.pdf — parsed in seconds.' },
  { id: 'reading', label: 'Reading the posting', detail: 'Jobfinda reads the ICU Registered Nurse posting at Mercy General Hospital (via Indeed).' },
  { id: 'tailoring', label: 'Tailoring your resume to this job', detail: 'ICU, triage and patient-care experience moved to the top; keywords matched to the posting.' },
  { id: 'cover', label: 'Writing your cover letter', detail: 'A short, specific cover letter written for Mercy General — no generic template.' },
  { id: 'fields', label: 'Filling in your application fields', detail: 'Name, contact, licences, certifications and work history filled in from the resume.' },
  { id: 'review', label: 'Review your application packet', detail: 'Maya reviews the tailored resume, cover letter and filled fields — and approves.' },
  { id: 'applying', label: 'Applying automatically', detail: 'Jobfinda submits the application while Maya watches the progress live.' },
  { id: 'done', label: 'Application submitted ✓', detail: 'Confirmed! One confirmation email sent to Maya, and the job appears in her Job History.' },
];

const STEP_MS = 3200;

export default function Demo() {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timer = useRef(null);

  useEffect(() => {
    if (!playing) return undefined;
    timer.current = setInterval(() => {
      setStep((s) => {
        if (s >= DEMO_STEPS.length - 1) {
          setPlaying(false);
          return s;
        }
        return s + 1;
      });
    }, STEP_MS);
    return () => clearInterval(timer.current);
  }, [playing]);

  const restart = () => {
    setStep(0);
    setPlaying(true);
  };

  const progress = ((step + 1) / DEMO_STEPS.length) * 100;
  const finished = step === DEMO_STEPS.length - 1;

  return (
    <div className="container" style={{ paddingTop: 40, paddingBottom: 56 }}>
      <Link to="/" className="back-link">← Back to home</Link>
      <h1>Sample demo — watch Jobfinda AI apply</h1>
      <p className="muted">
        Sample applicant <strong>Maya R.</strong> · Sample job: <strong>Registered Nurse — ICU</strong>,
        Mercy General Hospital, New York, NY (via Indeed). This is a guided demo — no login,
        no credits, and nothing is actually submitted.
      </p>

      <div className="grid-2" style={{ marginTop: 24, alignItems: 'start' }}>
        <div className="card">
          <div className="toolbar">
            <button type="button" className="btn btn-sm" onClick={() => setPlaying((p) => !p)}>
              {playing ? '⏸ Pause' : '▶ Play'}
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}>← Back</button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setStep((s) => Math.min(DEMO_STEPS.length - 1, s + 1))} disabled={finished}>Next →</button>
            <button type="button" className="btn-ghost btn-sm" onClick={restart}>↺ Restart</button>
            <span className="spacer" />
            <span className="small muted">Step {step + 1} of {DEMO_STEPS.length}</span>
          </div>

          <div className="progress-track" style={{ marginBottom: 20 }}>
            <div className="progress-fill" style={{ width: `${progress}%` }} />
          </div>

          {DEMO_STEPS.map((s, i) => (
            <div key={s.id} className={`demo-step ${i < step ? 'done' : ''} ${i === step ? 'active' : ''}`}>
              <div className="step-label">
                {i < step ? '✓ ' : i === step ? '● ' : '○ '}{s.label}
              </div>
              {(i === step || i < step) && <p className="small muted" style={{ margin: '4px 0 0' }}>{s.detail}</p>}
            </div>
          ))}

          {finished && (
            <div className="success" style={{ marginTop: 16 }}>
              <strong>✓ Application submitted</strong> — Mercy General Hospital received Maya&apos;s
              application. Confirmation email sent, and the job is now in Job History.
            </div>
          )}
        </div>

        <div>
          <div className="card" style={{ marginBottom: 20 }}>
            <h3>Sample Job History</h3>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Job</th><th>Status</th><th>Credits</th></tr></thead>
                <tbody>
                  <tr>
                    <td><strong>Registered Nurse — ICU</strong><br /><span className="small muted">Mercy General Hospital · New York, NY · Today</span></td>
                    <td><span className="pill pill-green">Submitted</span></td>
                    <td>5</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <h3>Sample email</h3>
            <p className="small muted" style={{ marginBottom: 4 }}><strong>Subject:</strong> Your application to Mercy General Hospital was submitted</p>
            <p className="small muted" style={{ marginBottom: 4 }}><strong>To:</strong> maya.r@example.com</p>
            <p className="small">
              Hi Maya — good news! Jobfinda AI just submitted your application for
              Registered Nurse — ICU at Mercy General Hospital. You can track it any
              time in Job History.
            </p>
            <p className="small muted" style={{ marginBottom: 0 }}>— The Jobfinda AI team</p>
          </div>
        </div>
      </div>

      <div style={{ textAlign: 'center', marginTop: 32 }}>
        <Link to="/signup" className="btn">Get your 15 free credits — Sign up</Link>
      </div>
    </div>
  );
}
