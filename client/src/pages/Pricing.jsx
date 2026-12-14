import React from 'react';
import { Link } from 'react-router-dom';

const PACKS = [
  { name: 'Starter', credits: 50, price: 19 },
  { name: 'Pro', credits: 150, price: 49 },
  { name: 'Max', credits: 400, price: 99 },
];

export default function Pricing() {
  return (
    <div className="container" style={{ padding: '40px 0 64px' }}>
      <h1>Pricing</h1>
      <p className="lede">Jobfinda AI is US-first. Credits are billed in US dollars through Stripe.</p>
      <div className="card" style={{ marginBottom: 20 }}>
        <p style={{ marginTop: 0 }}><strong>15 free credits</strong> when you create an account.</p>
        <p style={{ marginBottom: 0 }}><strong>5 credits</strong> each time an application is submitted. Scanning jobs, tailoring a resume, and writing a cover letter are included.</p>
      </div>
      <div className="grid-3">
        {PACKS.map((pack) => (
          <div key={pack.name} className="card pack">
            <strong>{pack.name}</strong>
            <p className="price">${pack.price}</p>
            <p className="small muted">{pack.credits} credits · about {Math.floor(pack.credits / 5)} applications</p>
          </div>
        ))}
      </div>
      <p style={{ marginTop: 20 }}>
        <Link to="/signup" className="btn">Create a free account</Link>
      </p>
    </div>
  );
}
