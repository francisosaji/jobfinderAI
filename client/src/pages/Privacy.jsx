import React from 'react';
import { Link } from 'react-router-dom';

export default function Privacy() {
  return (
    <div className="container" style={{ padding: '40px 0 64px' }}>
      <div className="draft-banner">
        <strong>Draft for the owner to review.</strong> This is a placeholder privacy policy, not legal advice. Francis Osaji should replace it before treating it as the live policy.
      </div>
      <h1>Privacy Policy</h1>
      <p className="small muted">Placeholder · Jobfinda AI · United States · Last updated December 14, 2026</p>
      <div className="card">
        <h3>What this app stores</h3>
        <p>Account email, name, password hash, profile answers (role, location, work type, and similar), resumes you upload, saved jobs, application packets, credit balance, and email notification preferences.</p>
        <h3>Job data</h3>
        <p>Job listings are fetched from US job sources you search. Descriptions and posting dates are stored so you can review them. Jobfinda does not sell that data.</p>
        <h3>Board passwords</h3>
        <p>Jobfinda does not collect new LinkedIn or Indeed passwords. Those sites do not allow an agent to apply for you. Older saved board passwords, if any, can be removed in Settings and are not used to submit applications.</p>
        <h3>Payments</h3>
        <p>Credit purchases go through Stripe. Jobfinda does not store your card number.</p>
        <h3>Email</h3>
        <p>Sign-in, application, and credit emails are sent only when mail delivery is configured on the server and you have not turned that type off. Password-reset emails are always attempted.</p>
        <h3>Contact</h3>
        <p style={{ marginBottom: 0 }}>Questions: info@jobfinda.app. See also the <Link to="/terms">Terms</Link>.</p>
      </div>
    </div>
  );
}
