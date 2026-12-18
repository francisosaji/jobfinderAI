import React, { useRef, useState } from 'react';
import './ResumePreview.css';

const heading = /^(?:professional summary|summary|profile|objective|(?:professional |relevant |work |employment )?experience|employment history|education|(?:technical |core )?skills|certifications|projects|awards|languages|publications|references):?$/i;

function Document({ text }) {
  return text.split(/\r\n?|\n/).map((line, index) => {
    const label = line.trim();
    if (!label) return <div key={index} style={{height: '0.6em'}} />;
    if (heading.test(label) || (/^[A-Z][A-Z &/,-]{3,55}$/.test(label))) {
      return <h3 key={index}>{line}</h3>;
    }
    return <div key={index} className={/^[•▪●*-]\s/.test(label) ? 'jf-bullet' : undefined}>{line}</div>;
  });
}

export default function ResumePreview({ text }) {
  const dialog = useRef(null);
  const [open, setOpen] = useState(false);
  if (typeof text !== 'string' || !text.trim()) return null;
  return (
    <>
      <button type="button" className="btn btn-outline btn-sm" aria-haspopup="dialog"
        onClick={() => { setOpen(true); dialog.current.showModal(); }}>
        View résumé
      </button>
      <dialog className="jf-resume" aria-label="Résumé preview" ref={dialog}
        onClose={() => setOpen(false)}>
        <div className="jf-resume-bar">
          <strong>Résumé preview</strong>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => dialog.current.close()}>Close</button>
        </div>
        {open && <article tabIndex={0} aria-label="Résumé text"><Document text={text} /></article>}
      </dialog>
    </>
  );
}
