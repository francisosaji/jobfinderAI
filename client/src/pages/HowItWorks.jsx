import React from 'react';
import { Link } from 'react-router-dom';

const STEPS = [
  { title: 'Start chatting', body: 'Tell the agent what you are looking for — no forms, just a conversation.' },
  { title: 'Answer a few questions', body: 'Role, industry, experience, location, work type, salary and dealbreakers.' },
  { title: 'Upload your resume', body: 'Drop in your resume as a Word or PDF file, right in the chat.' },
  { title: 'Get matched jobs', body: 'Jobfinda scans LinkedIn, Indeed, ZipRecruiter and more, and merges duplicates.' },
  { title: 'Apply live', body: 'Review your tailored packet, then watch the application go in live.' },
  { title: 'Create your account', body: 'Everything you did as a guest carries into your account — nothing is lost. You get 15 free credits on signup, and each job application uses 5 credits.' },
  { title: 'Track everything', body: 'Every submitted application lands in Job History with its status, and you get exactly one email per submitted job.' },
];

// How it works is a SEPARATE page (Muse v34): "From first chat to
// submitted." — 7 steps, with stat cards for 15 free credits, 5 per
// application, Word · PDF. It does NOT appear as a section on the homepage.
export default function HowItWorks() {
  return (
    <div>
      <section className="hero" style={{ paddingBottom: 24 }}>
        <div className="container">
          <h1>From first chat to submitted.</h1>
          <p className="lede">Seven steps from first chat to submitted — with the AI doing the heavy lifting.</p>
          <div className="stats-strip">
            <div className="stat"><strong>15</strong><span>free credits on signup</span></div>
            <div className="stat"><strong>5</strong><span>credits per application</span></div>
            <div className="stat"><strong>Word · PDF</strong><span>resume upload &amp; download</span></div>
          </div>
        </div>
      </section>

      <section className="section section-tint" style={{ paddingTop: 40 }}>
        <div className="container">
          <div className="steps">
            {STEPS.map((step, i) => (
              <div key={step.title} className="card step-card">
                <div className="step-num">{i + 1}</div>
                <h3 style={{ fontSize: '1.05rem' }}>{step.title}</h3>
                <p className="small muted">{step.body}</p>
              </div>
            ))}
          </div>
          <div style={{ textAlign: 'center', marginTop: 36, display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
            <a href="/#sample-demo" className="btn btn-outline">▶ Watch the sample demo</a>
            <Link to="/signup" className="btn">Start chatting — it&apos;s free</Link>
          </div>
        </div>
      </section>
    </div>
  );
}
