import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, FileIcon, PauseIcon, PlayIcon, RestartIcon } from '../lib/icons.jsx';
import { Link } from 'react-router-dom';

// Sample demo — fully self-contained, no login, no credits, nothing is
// actually submitted. Sample applicant: Maya R. Sample job: Registered Nurse.
// This is the inline homepage demo from the Muse version (v34): 8 steps,
// "Watch Jobfinda AI apply, step by step."
const DEMO_STEPS = [
  {
    id: 'chat',
    label: 'Chat with the applicant',
    title: 'Chat with the applicant',
    body: 'Jobfinda greets Maya and asks what job she wants — no forms, just a conversation.',
    chat: [
      { from: 'agent', text: "Hi Maya, I'm your Jobfinda AI agent. What job do you want me to find for you?" },
      { from: 'user', text: 'Registered Nurse roles near Columbus — hospital or clinic, no night shifts.' },
      { from: 'agent', text: "Got it. Add your resume here and I'll tailor it for every job I find." },
    ],
    attachment: 'maya-resume.pdf',
  },
  {
    id: 'reading',
    label: 'Reading the posting',
    title: 'Reading the posting',
    body: 'Jobfinda reads the Registered Nurse — ICU posting at Mercy General Hospital (via Indeed) and pulls out the role, requirements and dealbreakers.',
    job: { title: 'Registered Nurse — ICU', company: 'Mercy General Hospital', location: 'Columbus, OH · Full-time', source: 'Indeed', match: '96% match' },
  },
  {
    id: 'tailoring',
    label: 'Tailoring your resume',
    title: 'Tailoring your resume to this',
    body: 'ICU, triage and patient-care experience moved to the top; keywords matched to the posting. Nothing is invented — only what is on Maya’s resume.',
    bullets: [
      'ICU nursing — 4 years, Mercy General Hospital',
      'Triage, patient assessment and care planning',
      'BLS / ACLS certified · RN licence, Ohio',
    ],
  },
  {
    id: 'cover',
    label: 'Writing your cover letter',
    title: 'Writing your cover letter',
    body: 'A short, specific cover letter written for Mercy General — no generic template.',
    quote: 'Dear hiring team at Mercy General Hospital — I am applying for the Registered Nurse — ICU role. In four years of ICU nursing I have cared for critically ill patients, led triage, and supported families through difficult decisions…',
  },
  {
    id: 'fields',
    label: 'Filling in your application fields',
    title: 'Filling in your application fields',
    body: 'Name, contact, licences, certifications and work history filled in from the resume.',
    fields: [
      ['Full name', 'Maya R.'],
      ['Email', 'maya.r@example.com'],
      ['Licence', 'RN — Ohio'],
      ['Certifications', 'BLS · ACLS'],
    ],
  },
  {
    id: 'review',
    label: 'Review your application packet',
    title: 'Review your application packet',
    body: 'Maya reviews the tailored resume, cover letter and filled fields — and approves. Nothing is submitted until she says so.',
    bullets: [
      'Tailored resume — ICU experience first',
      'Cover letter — written for Mercy General',
      'Application fields — filled from her resume',
    ],
  },
  {
    id: 'applying',
    label: 'Applying for the job',
    title: 'Applying for the job automatically',
    body: 'Jobfinda submits the application while Maya watches the progress live.',
    applying: true,
  },
  {
    id: 'submitted',
    label: 'Application submitted',
    title: 'Application submitted',
    body: 'Confirmed! Mercy General Hospital received Maya’s application. One confirmation email was sent, and the job appears in her Job History.',
    submitted: true,
  },
];

const STEP_MS = 3200;

export default function SampleDemo() {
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

  const current = DEMO_STEPS[step];
  const finished = step === DEMO_STEPS.length - 1;

  return (
    <div className="sample-demo" id="sample-demo">
      <div className="demo-head">
        <h2>Watch Jobfinda AI apply, <span>step by step.</span></h2>
        <p className="muted">
          A sample application with a sample applicant and a sample job — from the
          first chat to the automatic submission. Nothing here is real, and nothing is sent.
        </p>
      </div>

      <div className="card demo-card">
        <div className="demo-card-head">
          <div>
            <strong>Sample demo application</strong>
            <p className="small muted" style={{ margin: 0 }}>Registered Nurse · sample applicant Maya R. · demo only</p>
          </div>
          <span className="pill pill-grey">SAMPLE</span>
        </div>

        <div className="demo-segments" aria-hidden="true">
          {DEMO_STEPS.map((s, i) => (
            <span key={s.id} className={`demo-seg ${i < step ? 'done' : ''} ${i === step ? 'active' : ''}`} />
          ))}
        </div>

        <div className="demo-body">
          <ol className="demo-rail">
            {DEMO_STEPS.map((s, i) => (
              <li key={s.id}>
                <button
                  type="button"
                  className={`demo-rail-item ${i === step ? 'active' : ''} ${i < step ? 'done' : ''}`}
                  onClick={() => { setPlaying(false); setStep(i); }}
                >
                  <span className="demo-rail-num">{i < step ? <CheckIcon size={14} /> : i + 1}</span>
                  {s.label}
                </button>
              </li>
            ))}
          </ol>

          <div className="demo-stage">
            <p className="small demo-step-count">STEP {step + 1} OF {DEMO_STEPS.length} · SAMPLE DEMO</p>
            <h3>{current.title}</h3>
            <p className="muted">{current.body}</p>

            {current.chat && (
              <div className="chat-box">
                <div className="chat-messages" style={{ maxHeight: 'none' }}>
                  {current.chat.map((m, i) => (
                    <div key={i} className={`msg ${m.from === 'agent' ? 'msg-agent' : 'msg-user'}`}>{m.text}</div>
                  ))}
                </div>
                {current.attachment && (
                  <p className="small muted" style={{ margin: '8px 0 0' }}><FileIcon size={14} /> {current.attachment}</p>
                )}
              </div>
            )}

            {current.job && (
              <div className="demo-job">
                <p style={{ marginBottom: 4 }}><strong>{current.job.title}</strong></p>
                <p className="small muted" style={{ marginBottom: 8 }}>{current.job.company} · {current.job.location}</p>
                <span className="pill pill-green">{current.job.match}</span>{' '}
                <span className="pill">{current.job.source}</span>
              </div>
            )}

            {current.bullets && (
              <ul className="demo-list">
                {current.bullets.map((b) => (<li key={b}><CheckIcon size={14} /> {b}</li>))}
              </ul>
            )}

            {current.quote && <blockquote className="demo-quote">{current.quote}</blockquote>}

            {current.fields && (
              <dl className="demo-fields">
                {current.fields.map(([k, v]) => (
                  <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
                ))}
              </dl>
            )}

            {current.applying && (
              <div className="demo-applying">
                <div className="progress-track"><div className="progress-fill" style={{ width: '68%' }} /></div>
                <p className="small muted" style={{ margin: '8px 0 0' }}>Submitting application to Mercy General Hospital…</p>
              </div>
            )}

            {current.submitted && (
              <div className="success" style={{ marginTop: 12 }}>
                <strong><CheckIcon size={15} /> Application submitted</strong> — Mercy General Hospital received Maya&apos;s
                application. Confirmation email sent, and the job is now in Job History.
                <p className="small muted" style={{ margin: '8px 0 0' }}>No application was sent and no credits were used — this is a sample.</p>
              </div>
            )}
          </div>
        </div>

        <div className="toolbar demo-controls">
          <button type="button" className="btn btn-sm" onClick={() => setPlaying((p) => !p)}>
            {playing ? <><PauseIcon size={15} /> Pause</> : <><PlayIcon size={15} /> Play</>}
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}><ArrowLeftIcon size={14} /> Back</button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setStep((s) => Math.min(DEMO_STEPS.length - 1, s + 1))} disabled={finished}>Next <ArrowRightIcon size={14} /></button>
          <button type="button" className="btn-ghost btn-sm" onClick={restart}><RestartIcon size={14} /> Restart</button>
          <span className="spacer" />
          <span className="small muted">Step {step + 1} of {DEMO_STEPS.length}</span>
        </div>
      </div>

      <div style={{ textAlign: 'center', marginTop: 24 }}>
        <Link to="/dashboard" className="btn">Try it with your own resume — start chatting</Link>
        <p className="small muted" style={{ marginTop: 10 }}>No application was sent and no credits were used in this demo.</p>
      </div>
    </div>
  );
}
