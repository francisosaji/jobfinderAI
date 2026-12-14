import React from 'react';
import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <div className="container" style={{ padding: '48px 0 64px' }}>
      <h1>Page not found</h1>
      <p className="muted">That address is not a page on Jobfinda AI.</p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Link to="/" className="btn">Back home</Link>
        <Link to="/pricing" className="btn btn-outline">Pricing</Link>
        <Link to="/how-it-works" className="btn btn-outline">How it works</Link>
      </div>
    </div>
  );
}
