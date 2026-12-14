import React, { useState } from 'react';
import { ArrowRightIcon, PlayIcon, SparkleIcon } from '../lib/icons.jsx';
import { Link, useNavigate } from 'react-router-dom';
import { getToken, saveGuestState } from '../lib/api.js';
import SampleDemo from '../components/SampleDemo.jsx';

// Homepage (Muse v34): hero + the full sample demo inline. There is NO
// How it works section and NO stats strip on the homepage — How it works
// is a separate page.
export default function Home() {
  const [query, setQuery] = useState('');
  const navigate = useNavigate();

  const startChatting = (e) => {
    e.preventDefault();
    // Keep the initial search during navigation to the guest agent.
    if (query.trim()) saveGuestState({ guestQuery: query.trim() });
    navigate(getToken() ? '/dashboard' : '/chat', { state: { guestQuery: query.trim() ? 'Find jobs for ' + query.trim() : '' } });
  };

  return (
    <div>
      <section className="hero">
        <div className="container">
          <p className="hero-badge"><SparkleIcon size={15} /> AI agent for job seekers · free to start</p>
          <h1>
            Find the right jobs.<br />
            <span>Choose how to apply.</span>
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
            <Link to="/chat">Start chatting for free</Link> · 3 applications included at signup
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
