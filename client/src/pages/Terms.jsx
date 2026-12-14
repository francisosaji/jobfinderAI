import React from 'react';
import { Link } from 'react-router-dom';

export default function Terms() {
  return (
    <div className="container" style={{ padding: '40px 0 64px' }}>
      <div className="draft-banner">
        <strong>Draft for the owner to review.</strong> This is a placeholder terms page, not a legal agreement. Francis Osaji should replace it before relying on it.
      </div>
      <h1>Terms of use</h1>
      <p className="small muted">Placeholder · Jobfinda AI · United States · Last updated December 14, 2026</p>
      <div className="card">
        <h3>The service</h3>
        <p>Jobfinda AI helps you search US job listings, tailor a resume, and prepare application packets. You approve a packet before Jobfinda submits anything it is able to submit. For LinkedIn, Indeed, and similar boards, you submit the application yourself.</p>
        <h3>Credits</h3>
        <p>New accounts receive 15 credits. A submitted application uses 5 credits. Optional packs are 50 credits for $19, 150 for $49, and 400 for $99, charged in US dollars by Stripe. Scanning and tailoring are included.</p>
        <h3>Your responsibilities</h3>
        <p>You are responsible for the accuracy of your resume and for complying with each employer’s and job board’s own terms. Do not use Jobfinda to misrepresent yourself.</p>
        <h3>Accounts</h3>
        <p>Keep your password private. You can close your account from Settings. The owner of this product is Francis Osaji.</p>
        <p style={{ marginBottom: 0 }}>See also the <Link to="/privacy">Privacy Policy</Link>.</p>
      </div>
    </div>
  );
}
