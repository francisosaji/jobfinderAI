import React, { useContext } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { AuthContext } from '../App.jsx';

export default function JobsLanding() {
  const { user } = useContext(AuthContext);
  if (user) return <Navigate to="/dashboard/jobs" replace />;
  return (
    <div className="container" style={{ padding: '40px 0 64px' }}>
      <h1>Job search</h1>
      <p className="lede">US job listings are scanned inside your account. Sign in to search by role and location.</p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Link to="/login" className="btn">Log in</Link>
        <Link to="/signup" className="btn btn-outline">Sign up</Link>
      </div>
    </div>
  );
}
