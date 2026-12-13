import React from 'react';
import { ArrowLeftIcon } from '../lib/icons.jsx';
import { Link } from 'react-router-dom';
import SampleDemo from '../components/SampleDemo.jsx';

// /demo — the same inline sample demo that lives on the homepage.
// Fully self-contained: no login, no credits, nothing is actually submitted.
export default function Demo() {
  return (
    <div className="container" style={{ paddingTop: 40, paddingBottom: 56 }}>
      <Link to="/" className="back-link"><ArrowLeftIcon size={14} /> Back to home</Link>
      <SampleDemo />
    </div>
  );
}
