import React, { useState } from 'react';
import { api } from '../lib/api.js';

// Resume Studio — downloads are PDF or Word (.docx) only. Never text.
export default function Resume({ user }) {
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const download = async (format) => {
    setNotice('');
    setError('');
    try {
      const url = api.resumeDownloadUrl(format);
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${localStorage.getItem('jobfinda_token') || ''}` },
      });
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `Jobfinda_Resume_${(user?.name || 'applicant').replace(/\s+/g, '_')}.${format === 'docx' ? 'docx' : 'pdf'}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(a.href);
      setNotice(`✓ Resume downloaded as ${format === 'docx' ? 'Word (.docx)' : 'PDF'}.`);
    } catch (err) {
      setError(err.message || 'Download failed. Make sure a resume has been uploaded in the Agent tab.');
    }
  };

  return (
    <div>
      <h1>Resume Studio</h1>
      <p className="muted">
        Your resume, tailored by Jobfinda AI for each job you apply to. Download it as
        PDF or Word — never as plain text.
      </p>

      {notice && <div className="success">{notice}</div>}
      {error && <div className="error">{error}</div>}

      <div className="grid-2">
        <div className="card">
          <h3>Your resume</h3>
          <p className="small muted">
            Upload your resume in the Agent tab (PDF or Word). Jobfinda tailors a copy for
            every application — reordering experience, matching keywords and sharpening
            your summary for that specific posting.
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={() => download('pdf')}>⬇ Download as PDF</button>
            <button type="button" className="btn btn-outline" onClick={() => download('docx')}>⬇ Download as Word (.docx)</button>
          </div>
        </div>

        <div className="card">
          <h3>What tailoring does</h3>
          <ul className="small" style={{ paddingLeft: 18, margin: 0 }}>
            <li>Moves your most relevant experience to the top for each role.</li>
            <li>Matches keywords from the job posting.</li>
            <li>Rewrites your summary for the specific employer.</li>
            <li>Your original resume is never overwritten — each application keeps its own tailored copy.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
