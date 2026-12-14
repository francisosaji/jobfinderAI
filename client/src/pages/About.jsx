import React from 'react';
import { Link } from 'react-router-dom';

export default function About() {
  return (
    <div className="container" style={{ padding: '40px 0 64px' }}>
      <h1>About Jobfinda AI</h1>
      <p className="lede">Jobfinda AI is a US job-search agent. It helps you find roles, tailor a resume, and prepare an application packet you approve before anything is submitted.</p>
      <div className="card">
        <p>The product is built for job seekers in the United States. Job sources, locations, and Stripe credit packs are US-based.</p>
        <p>Jobfinda AI is owned by Francis Osaji.</p>
        <p style={{ marginBottom: 0 }}>
          <Link to="/how-it-works">How it works</Link>
          {' · '}
          <Link to="/pricing">Pricing</Link>
          {' · '}
          <Link to="/privacy">Privacy</Link>
          {' · '}
          <Link to="/terms">Terms</Link>
        </p>
      </div>
    </div>
  );
}
