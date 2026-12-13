import React from 'react';
import { Link } from 'react-router-dom';

const STEPS = [
  { title: 'Start chatting as a guest', body: 'Open Jobfinda AI and just start talking. No account, no forms — tell the agent what kind of work you want.' },
  { title: 'Answer a few questions', body: 'The agent asks about your role, industry, experience, location, work type, salary range, must-haves and dealbreakers — so it only shows you jobs that actually fit.' },
  { title: 'Upload your resume', body: 'Drop in your resume as a Word (.doc / .docx) or PDF file, right in the chat. Jobfinda reads it and uses it to tailor every application.' },
  { title: 'Get matched jobs', body: 'Jobfinda scouts LinkedIn, Indeed, ZipRecruiter, Glassdoor, Monster, SimplyHired, Snagajob, CareerBuilder, Dice, USAJOBS and company career pages — merging cross-posted duplicates and ranking by match.' },
  { title: 'Apply live, with you watching', body: 'Pick a job and review your tailored packet first. Then Jobfinda fills in the application and submits it while you watch — or prepares the packet and flags it clearly when a job needs your own board account.' },
  { title: 'Create your account', body: 'Everything you did as a guest carries into your account — nothing is lost. You get 15 free credits on signup, and each job application uses 5 credits.' },
  { title: 'Track everything in Job History', body: 'Every submitted application lands in Job History with its status, and you get exactly one email per submitted job. Schedule daily applications with Automation and let Jobfinda work while you get on with your day.' },
];

export default function HowItWorks() {
  return (
    <div>
      <section className="hero" style={{ paddingBottom: 24 }}>
        <div className="container">
          <h1>How Jobfinda AI works</h1>
          <p className="lede">Seven steps from first chat to hired — with the AI doing the heavy lifting.</p>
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
            <Link to="/demo" className="btn btn-outline">▶ Watch the sample demo</Link>
            <Link to="/signup" className="btn">Start chatting — it&apos;s free</Link>
          </div>
        </div>
      </section>
    </div>
  );
}
