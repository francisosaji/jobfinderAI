import React from 'react';
import { Link } from 'react-router-dom';

const PACKS = [
  { name: 'Starter', credits: 50, price: 19 },
  { name: 'Pro', credits: 150, price: 49 },
  { name: 'Max', credits: 400, price: 99 },
];

export default function Pricing({ user }) {
  return (
    <div className="container" style={{ padding: '40px 0 64px' }}>
      <h1>Pricing</h1>
      <p className="lede">{!user && 'Start with 3 applications free. '}Top up in US dollars through Stripe when you need more.</p>
      <div className="card" style={{ marginBottom: 20 }}>
        {!user && <p style={{ marginTop: 0 }}><strong>15 free credits</strong> when you create an account.</p>}
        <p style={{ marginBottom: 0 }}><strong>5 credits</strong> per confirmed application. For approved email applications, confirmation means mail server acceptance, which does not guarantee inbox delivery. Scanning jobs, tailoring a resume, and writing a cover letter are included.</p>
      </div>
      <div className="grid-3">
        {PACKS.map((pack) => (
          <div key={pack.name} className="card pack">
            <strong>{pack.name}</strong>
            <p className="price">${pack.price}</p>
            <p className="small muted"><strong>{pack.credits / 5} applications</strong> · {pack.credits} credits</p>
            <p className="small">${(pack.price * 5 / pack.credits).toFixed(2)} per application</p>
          </div>
        ))}
      </div>
      <p style={{ marginTop: 20 }}>
        {user ? (
          <Link to="/dashboard/credits" className="btn">Top up credits</Link>
        ) : (
          <Link to="/signup" className="btn">Create a free account</Link>
        )}
      </p>
    </div>
  );
}
