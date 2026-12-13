import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import BrandLogo from '../lib/logo.jsx';

const SAMPLE_STEPS = [
  'Start chatting',
  'Answer a few questions',
  'Upload your resume',
  'Get matched jobs',
  'Apply live',
];

export default function Home() {
  const [query, setQuery] = useState('');
  const navigate = useNavigate();

  const startChatting = (e) => {
    e.preventDefault();
    navigate('/dashboard', { state: { guestQuery: query } });
  };

  return (
    <div>
      <section className="hero">
        <div className="container">
          <BrandLogo size={64} showWordmark={false} />
          <h1 style={{ marginTop: 20 }}>
            Your AI agent finds the job — <span>and applies for you, live.</span>
          </h1>
          <p className="lede">
            Chat with Jobfinda AI, answer a few questions, upload your resume, and watch it
            scout every major job board and submit your application while you watch.
          </p>

          <form className="search-pill" onSubmit={startChatting}>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Job title, keyword or company — e.g. Registered Nurse"
              aria-label="Job title or keyword"
            />
            <button type="submit" className="btn">Start chatting</button>
          </form>

          <p className="small muted">
            Start as a guest — no account needed. Your progress carries into your account when you sign up.
          </p>

          <div style={{ marginTop: 16 }}>
            <Link to="/demo" className="btn btn-outline">▶ Watch sample demo</Link>
          </div>

          <div className="stats-strip">
            <div className="stat"><strong>15</strong><span>free credits on signup</span></div>
            <div className="stat"><strong>5</strong><span>credits per application</span></div>
            <div className="stat"><strong>Word · PDF</strong><span>resume upload &amp; download</span></div>
          </div>
        </div>
      </section>

      <section className="section section-tint">
        <div className="container">
          <h2 style={{ textAlign: 'center' }}>How it works</h2>
          <div className="steps" style={{ marginTop: 24 }}>
            {SAMPLE_STEPS.map((label, i) => (
              <div key={label} className="card step-card">
                <div className="step-num">{i + 1}</div>
                <h3 style={{ fontSize: '1.05rem' }}>{label}</h3>
                <p className="small muted">
                  {[
                    'Tell the agent what you are looking for — no forms, just a conversation.',
                    'Role, industry, experience, location, work type, salary and dealbreakers.',
                    'Drop in your resume as a Word or PDF file, right in the chat.',
                    'Jobfinda scans LinkedIn, Indeed, ZipRecruiter and more, and merges duplicates.',
                    'Review your tailored packet, then watch the application go in live.',
                  ][i]}
                </p>
              </div>
            ))}
          </div>
          <div style={{ textAlign: 'center', marginTop: 28 }}>
            <Link to="/how-it-works" className="btn btn-outline">See the full 7-step journey</Link>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <div className="card" style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ flex: '1 1 300px' }}>
              <h2>See it apply — before you sign up</h2>
              <p className="muted">
                Watch a sample run: Maya R., a Registered Nurse, chats with the agent, uploads
                her resume, and Jobfinda AI applies to a real-style posting while she watches.
                No login, no credits, nothing actually submitted.
              </p>
              <Link to="/demo" className="btn">▶ Play the sample demo</Link>
            </div>
            <div style={{ flex: '1 1 260px', background: 'var(--section)', borderRadius: 12, padding: 20 }}>
              <p className="small" style={{ marginBottom: 8 }}><strong>Sample job</strong></p>
              <p style={{ marginBottom: 4 }}><strong>Registered Nurse — ICU</strong></p>
              <p className="small muted" style={{ marginBottom: 4 }}>Mercy General Hospital · New York, NY · Full-time</p>
              <span className="pill pill-green">96% match</span>{' '}
              <span className="pill">Indeed</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
