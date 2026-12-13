import React from 'react';
import { ArrowLeftIcon, CalendarIcon, ChatIcon, CheckIcon, ClipboardIcon, CoinsIcon, PlayIcon, SearchIcon, UploadIcon } from '../lib/icons.jsx';
import { Link } from 'react-router-dom';

// How it works — matches the Muse-hosted Jobfinda AI page (v34) exactly:
// "From first chat to submitted." — 7 steps, each "Step N of 7", on a dashed
// vertical timeline (alternating left/right on desktop), with the verbatim
// wording, detail visuals, assurance cards and "Ready when you are." section.
// It is a SEPARATE page; it does NOT appear as a section on the homepage.

// Step icons come from the shared icon library (lib/icons.jsx), not
// duplicated inline SVGs — one source of truth for every icon on the site.
const ICONS = {
  chat: <ChatIcon size={22} />,
  clipboard: <ClipboardIcon size={22} />,
  upload: <UploadIcon size={22} />,
  search: <SearchIcon size={22} />,
  play: <PlayIcon size={22} />,
  calendar: <CalendarIcon size={22} />,
  coins: <CoinsIcon size={22} />,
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
