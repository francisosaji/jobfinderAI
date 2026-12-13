import React, { useState } from 'react';
import { ArrowRightIcon, PlayIcon, SparkleIcon } from '../lib/icons.jsx';
import { Link, useNavigate } from 'react-router-dom';
import { saveGuestState } from '../lib/api.js';
import BrandLogo from '../lib/logo.jsx';
import SampleDemo from '../components/SampleDemo.jsx';

// Homepage (Muse v34): hero + the full sample demo inline. There is NO
// How it works section and NO stats strip on the homepage — How it works
// is a separate page.
export default function Home() {
  const [query, setQuery] = useState('');
  const navigate = useNavigate();

  const startChatting = (e) => {
    e.preventDefault();
    // Save the query to guest state too: guests are redirected to /login
    // first, which would otherwise drop the navigation state — the agent
    // picks the saved query up after login so nothing is lost.
    if (query.trim()) saveGuestState({ guestQuery: query.trim() });
    navigate('/dashboard', { state: { guestQuery: query } });
  };

  return (
    <div>
      <section className="hero">
        <div className="container">
          <BrandLogo size={64} showWordmark={false} />
          <p className="hero-badge"><SparkleIcon size={15} /> AI agent for job seekers · free to start</p>
          <h1>
            Your next job,<br />
            applied for <span>with you watching.</span>
          </h1>
          <p className="lede">
            Chat with an AI agent that finds matching jobs, tailors your resume,
            and prepares each application in front of you.
          </p>

          <form className="search-pill" onSubmit={startChatting}>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Job title or keyword — e.g. Registered Nurse"
              aria-label="Job title or keyword"
            />
            <button type="submit" className="btn">Search</button>
          </form>

          <p className="small muted">
            Or start chatting — free
          </p>

          <div className="hero-actions">
            <a href="#sample-demo" className="btn btn-outline"><PlayIcon size={16} /> Watch sample demo</a>
            <Link to="/how-it-works" className="btn-ghost">How it works <ArrowRightIcon size={15} /></Link>
          </div>
        </div>
      </section>

      <section className="section section-tint">
        <div className="container">
          <SampleDemo />
        </div>
      </section>
    </div>
  );
}
