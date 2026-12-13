import React from 'react';
import { ArrowLeftIcon, CheckIcon } from '../lib/icons.jsx';
import { Link } from 'react-router-dom';

// How it works — matches the Muse-hosted Jobfinda AI page (v34) exactly:
// "From first chat to submitted." — 7 steps, each "Step N of 7", on a dashed
// vertical timeline (alternating left/right on desktop), with the verbatim
// wording, detail visuals, assurance cards and "Ready when you are." section.
// It is a SEPARATE page; it does NOT appear as a section on the homepage.

const ICONS = {
  chat: (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" /></svg>
  ),
  clipboard: (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="8" y="2" width="8" height="4" rx="1" ry="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="M12 11h4" /><path d="M12 16h4" /><path d="M8 11h.01" /><path d="M8 16h.01" /></svg>
  ),
  upload: (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>
  ),
  search: (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
  ),
  play: (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polygon points="6 3 20 12 6 21 6 3" /></svg>
  ),
  calendar: (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /><path d="M16 14v2.5l1.5 1" /></svg>
  ),
  coins: (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M18.09 10.37A6 6 0 1 1 10.34 18" /><path d="M7 6h1v4" /><path d="m16.71 13.88.7.71-2.82 2.82" /></svg>
  ),
};

const BOARDS = ['LinkedIn', 'Indeed', 'ZipRecruiter', 'Glassdoor', 'Monster', 'SimplyHired', 'Snagajob', 'CareerBuilder', 'Dice', 'USAJOBS'];

const STEPS = [
  {
    icon: 'chat',
    title: 'Start chatting',
    body: 'Type the job you want into the search bar, or just start chatting. You begin as a guest — no account and no card needed — and everything you enter is saved as you go.',
    detail: (
      <div className="how-detail">
        <p className="msg msg-agent" style={{ maxWidth: '100%' }}>Hi! What job do you want me to find for you?</p>
        <p className="msg msg-user" style={{ maxWidth: '100%' }}>Registered Nurse, remote if possible.</p>
      </div>
    ),
  },
  {
    icon: 'clipboard',
    title: 'Answer a few questions',
    body: 'The agent asks about the role, industry, your experience, location, remote / hybrid / on-site, the salary you\u2019re aiming for, your must-haves and your dealbreakers. Tap a suggestion or type your own answer — and you can stop and pick up right where you left off.',
    detail: (
      <div className="chip-row">
        {['Role', 'Location', 'Remote / hybrid / on-site', 'Salary', 'Must-haves', 'Dealbreakers'].map((c) => (
          <span key={c} className="chip">{c}</span>
        ))}
      </div>
    ),
  },
  {
    icon: 'upload',
    title: 'Upload your resume',
    body: 'Add your resume as MS Word (.doc / .docx), PDF or text — or paste the text, or skip it and the agent builds from your answers. It reads your experience and skills so it can tailor everything that follows.',
    detail: (
      <div className="how-detail">
        <p className="how-file"><span className="how-file-check" aria-hidden="true"><CheckIcon size={15} /></span> your-resume.docx</p>
        <div className="chip-row">
          {['.docx', '.doc', 'PDF', 'Paste text', 'Or skip'].map((c) => (
            <span key={c} className="chip">{c}</span>
          ))}
        </div>
      </div>
    ),
  },
  {
    icon: 'search',
    title: 'Get matched jobs',
    body: 'The agent scouts all the major job boards — LinkedIn, Indeed, ZipRecruiter, Glassdoor, Monster, SimplyHired, Snagajob, CareerBuilder, Dice, USAJOBS — plus company career pages, merges cross-posted duplicates so the same job never appears twice, and ranks real postings by how well they fit your answers. Every job shows which board it came from, with the reasons for each match. Scanning is included; it costs no credits.',
    detail: (
      <div className="how-detail">
        <div className="how-match">
          <div className="how-match-head"><strong>Matching posting</strong><span className="pill pill-green">Strong match</span></div>
          <div className="how-match-bar"><span style={{ width: '86%' }} /></div>
          <p className="small muted" style={{ marginBottom: 0 }}>86% match</p>
          <div className="how-match-labels"><span>Location</span><span>Salary</span><span>Why it fits you</span></div>
        </div>
        <div className="chip-row">
          {BOARDS.map((b) => (
            <span key={b} className="chip">{b}</span>
          ))}
        </div>
      </div>
    ),
  },
  {
    icon: 'play',
    title: 'Apply live, with you watching',
    body: 'Pick a job and watch the agent work through the exact steps: 1 Reading the posting, 2 Tailoring your resume to this, 3 Writing your cover letter, 4 Filling in your application fields, 5 Review your application packet. Next, after you review the packet, Jobfinda AI applies for the job automatically. You can also select up to 10 jobs at a go — Select all in the Jobs list, or just say “apply all jobs” — confirm the count and credits, and it applies in order. Each application takes 5 credits, and you receive exactly one email notification for every successfully submitted job.',
    detail: (
      <ul className="how-checklist">
        {['Reading the posting', 'Tailoring your resume to this', 'Writing your cover letter', 'Filling in your application fields', 'Review your application packet', 'Applying for the job automatically'].map((item) => (
          <li key={item}><span className="how-check" aria-hidden="true"><CheckIcon size={15} /></span> {item}</li>
        ))}
      </ul>
    ),
  },
  {
    icon: 'calendar',
    title: 'Automate daily applications',
    body: 'Inside your dashboard, set your Automation / Schedule: the days and time, how many applications a day, which saved search to use, and a maximum credits-per-day cap. Jobfinda AI then scans the boards and applies automatically for you on schedule — never the same job twice, respecting your dealbreakers, and stopping at your cap or below 5 credits. Each submitted job lands in your Job History with exactly one email notification. Where a board requires your own logged-in account, Jobfinda AI says so clearly for that job instead. Pause or cancel anytime.',
    detail: (
      <div className="chip-row">
        {['Choose days & time', 'Applications per day', 'Daily credit cap', 'Pause or cancel anytime'].map((c) => (
          <span key={c} className="chip">{c}</span>
        ))}
      </div>
    ),
  },
  {
    icon: 'coins',
    title: 'Create your account & track everything',
    body: 'When you\u2019re ready to apply, create your free account — you get 15 free credits, enough for your first 3 applications, and everything you did as a guest carries over automatically. Every submitted application lands in your Job History in the dashboard with an email notification for that completed application, track each one as it moves along, and top up credits whenever you need more.',
    detail: (
      <div className="how-detail">
        <div className="chip-row" style={{ marginBottom: 8 }}>
          {['Preparing', 'Ready', 'Applied', 'Interviewing'].map((s) => (
            <span key={s} className="pill">{s}</span>
          ))}
        </div>
        <div className="chip-row">
          {['15 free credits at signup', '5 credits per application', 'Top up anytime'].map((c) => (
            <span key={c} className="chip">{c}</span>
          ))}
        </div>
      </div>
    ),
  },
];

export default function HowItWorks() {
  return (
    <div>
      <section className="hero" style={{ paddingBottom: 24 }}>
        <div className="container">
          <div style={{ textAlign: 'left', marginBottom: 8 }}>
            <Link to="/" className="back-link" style={{ marginBottom: 0 }}><ArrowLeftIcon size={14} /> Back</Link>
          </div>
          <span className="hero-badge">How it works</span>
          <h1>From first chat to <span>submitted.</span></h1>
          <p className="lede">Jobfinda AI is a conversational AI agent for job seekers. Here&apos;s the whole process, step by step — you watch every application being prepared, review the packet, and Jobfinda AI applies automatically.</p>
          <div className="stats-strip">
            <div className="stat"><strong>15</strong><span>free credits at signup</span></div>
            <div className="stat"><strong>5</strong><span>credits per application</span></div>
            <div className="stat"><strong>Word · PDF</strong><span>resume formats</span></div>
          </div>
        </div>
      </section>

      <section className="section section-tint" style={{ paddingTop: 48 }}>
        <div className="container">
          <div className="how-timeline">
            {STEPS.map((step, i) => (
              <div key={step.title} className={`how-step ${i % 2 === 0 ? 'how-left' : 'how-right'}`}>
                <div className="how-node" aria-hidden="true">
                  <span className="how-node-num">{i + 1}</span>
                  <span className="how-node-icon">{ICONS[step.icon]}</span>
                </div>
                <div className="card how-card">
                  <p className="how-eyebrow">Step {i + 1} of 7</p>
                  <h3>{step.title}</h3>
                  <p className="muted">{step.body}</p>
                  {step.detail}
                </div>
              </div>
            ))}
          </div>

          <div className="grid-2 how-assurance">
            <div className="card">
              <h3>You stay in control.</h3>
              <p className="muted" style={{ marginBottom: 0 }}>The agent prepares everything in front of you and only applies automatically after you review the packet (or confirm a bulk selection / schedule). Where a board needs your own logged-in account, it says so clearly for that job.</p>
            </div>
            <div className="card">
              <h3>Nothing is lost.</h3>
              <p className="muted" style={{ marginBottom: 0 }}>Your answers, resume, jobs, applications and chat are saved as you go — sign up later and it all carries into your account, so you continue where you stopped.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="section" aria-label="Get started">
        <div className="container" style={{ textAlign: 'center' }}>
          <h2>Ready when you are.</h2>
          <p className="muted">Start chatting free — no account or card needed to begin. Create your account whenever you&apos;re ready and get 15 free credits.</p>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap', marginTop: 20 }}>
            <Link to="/" className="btn">Start chatting — free</Link>
            <Link to="/signup" className="btn btn-outline">Create free account</Link>
          </div>
        </div>
      </section>
    </div>
  );
}
