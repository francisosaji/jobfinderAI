import React, { useEffect, useRef, useState } from 'react';
import { CheckIcon } from '../lib/icons.jsx';
import { api } from '../lib/api.js';
import { DownloadIcon, FileIcon } from '../lib/icons.jsx';

// Resume Studio (Muse v34) — two columns: left "Your resume" card + "Tailor
// for a job type" form; right "Tailored versions" list. Downloads are PDF or
// Word (.docx) only. Never text.
const ACCEPTED = '.pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export default function Resume({ user }) {
  const [resumes, setResumes] = useState([]);
  const [tailored, setTailored] = useState([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [targetRole, setTargetRole] = useState('');
  const [emphasis, setEmphasis] = useState('');
  const [tailoring, setTailoring] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [previewId, setPreviewId] = useState(null);
  const [parsing, setParsing] = useState(false);
  const fileRef = useRef(null);

  const reparse = async () => {
    if (!latest) return;
    setParsing(true);
    setNotice('');
    setError('');
    try {
      const { resume } = await api.parseResume(latest.id);
      const warnings = resume?.parseWarnings || [];
      const edu = resume?.parsed?.education?.length || 0;
      const jobs = resume?.parsed?.employment?.length || 0;
      setNotice(warnings.includes('dates_unreadable')
        ? `Resume read: ${edu} education and ${jobs} jobs found, but the dates could not be extracted from this file. Add them once in Settings → Education & employment.`
        : `Resume read: ${edu} education and ${jobs} jobs found. Check them in Settings → Education & employment.`);
      load();
    } catch (err) { setError(err.message || 'Could not read this resume.'); }
    finally { setParsing(false); }
  };

  const load = () => {
    api.getResumes()
      .then((data) => {
        const list = data.resumes || data || [];
        setResumes(list);
        setTailored(list.filter((r) => r.tailored_label || r.tailored_for_job_id || r.tailoredForJobId).map((r) => ({
          id: r.id,
          name: r.tailored_label || r.original_name || r.originalName,
          label: r.tailored_label,
          text: r.tailored_text || '',
        })));
      })
      .catch(err => setError(err.message || 'Could not load resumes.'));
  };

  useEffect(() => { load(); }, []);

  const latest = resumes.find((r) => !r.tailored_label && !r.tailored_for_job_id) || null;

  const upload = async (file) => {
    if (!file) return;
    setNotice('');
    setError('');
    try {
      const data = await api.uploadResume(file);
      setNotice(`Resume uploaded: ${data.resume?.originalName || file.name}.`);
      load();
    } catch (err) {
      setError(err.message || 'Resume upload failed. Please try a PDF or Word file.');
    }
  };

  const download = async (format, id = latest?.id) => {
    setNotice('');
    setError('');
    if (!id) {
      setError('Upload a resume first, then download it as PDF or Word.');
      return;
    }
    try {
      const url = api.resumeDownloadUrl(id, format);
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
      setNotice(`Resume downloaded as ${format === 'docx' ? 'Word (.docx)' : 'PDF'}.`);
    } catch (err) {
      setError(err.message || 'Download failed. Make sure a resume has been uploaded in the Agent tab.');
    }
  };

  const tailor = async (e) => {
    e.preventDefault();
    setNotice('');
    setError('');
    if (!latest) {
      setError('Upload a resume first, then tailor it for a job type.');
      return;
    }
    if (!targetRole.trim()) {
      setError('Enter a target role to tailor for.');
      return;
    }
    setTailoring(true);
    try {
      const data = await api.tailorResume(latest.id, { role: targetRole.trim(), emphasis: emphasis.trim() });
      const label = data.resume?.label || targetRole.trim();
      setTailored((t) => [{ id: data.resume?.id || latest.id, name: label, label, text: data.resume?.tailoredText || '' }, ...t]);
      setPreviewId(data.resume?.id || null);
      setNotice(`Resume tailored for ${label}.`);
      load();
    } catch (err) {
      setError(err.message || 'Tailoring failed. Please try again.');
    } finally {
      setTailoring(false);
    }
  };

  return (
    <div>
      <h1>Resume Studio</h1>
      <p className="muted">
        Your resume, tailored by Jobfinda AI for each job you apply to. Download it as
        PDF or Word — never as plain text.
      </p>

      {notice && <div className="success"><CheckIcon size={15} /> {notice}</div>}
      {error && <div className="error">{error}</div>}

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div>
          <div className="card" style={{ marginBottom: 20 }}>
            <h3>Your resume</h3>
            {latest ? (
              <>
                <p style={{ marginBottom: 4 }}><strong><FileIcon size={16} /> {latest.original_name || latest.originalName}</strong></p>
                <p className="small muted">
                  Uploaded {latest.created_at ? new Date(latest.created_at).toLocaleDateString() : ''}
                  {latest.size_bytes ? ` · ${Math.round(latest.size_bytes / 1024)} KB` : ''}
                </p>
              </>
            ) : (
              <p className="small muted">No resume uploaded yet. Upload one and Jobfinda will tailor a copy for every application.</p>
            )}
            <input
              ref={fileRef}
              type="file"
              accept={ACCEPTED}
              style={{ display: 'none' }}
              onChange={(e) => upload(e.target.files?.[0])}
            />
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-sm" onClick={() => fileRef.current?.click()}>
                {latest ? 'Replace resume' : 'Upload resume (Word / PDF)'}
              </button>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setPasteOpen((v) => !v)}>
                Paste text instead
              </button>
            </div>
            {pasteOpen && (
              <div style={{ marginTop: 12 }}>
                <textarea
                  rows={5}
                  aria-label="Resume text" maxLength={50000} value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder="Paste your resume text here…"
                  style={{ width: '100%', padding: '12px 14px', border: '1.5px solid var(--border)', borderRadius: 10 }}
                />
                <p className="small muted">Save as your primary resume for matching and applications. A PDF will be created in your account.</p>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={saving || pasteText.trim().length < 30}
                  onClick={async () => {
                    setSaving(true);
                    setError('');
                    setNotice('');
                    try {
                      await api.saveTextResume(pasteText);
                      setNotice('Resume saved to your account.');
                      setPasteText('');
                      setPasteOpen(false);
                      load();
                    } catch (err) { setError(err.message); }
                    finally { setSaving(false); }
                  }}
                >
                  {saving ? 'Saving…' : 'Save pasted text'}
                </button>
                <span className="small muted"> {pasteText.trim().length} characters · minimum 30</span>
              </div>
            )}
            <p className="small muted" style={{ marginTop: 12, marginBottom: 0 }}>
              Accepted formats: MS Word (.doc / .docx), PDF. Your original resume is never overwritten — each application keeps its own tailored copy.
            </p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 16 }}>
              <button type="button" className="btn btn-outline btn-sm" disabled={!latest} title={latest ? '' : 'Upload a resume first'} onClick={() => download('pdf')}><DownloadIcon size={15} /> Download as PDF</button>
              <button type="button" className="btn btn-outline btn-sm" disabled={!latest} title={latest ? '' : 'Upload a resume first'} onClick={() => download('docx')}><DownloadIcon size={15} /> Download as Word (.docx)</button>
              <button type="button" className="btn btn-outline btn-sm" disabled={!latest || parsing} title={latest ? 'Read education and employment history with dates' : 'Upload a resume first'} onClick={reparse}>{parsing ? 'Reading…' : 'Read education & jobs'}</button>
            </div>
            {latest?.parseWarnings?.includes('dates_unreadable') && (
              <p className="small" style={{ marginTop: 10 }}>
                The dates in this resume could not be extracted — add them once in Settings → Education &amp; employment so the agent can fill employer forms.
              </p>
            )}
          </div>

          <div className="card">
            <h3>Tailor for a job type</h3>
            <form onSubmit={tailor}>
              <div className="field">
                <label htmlFor="tailor-role">Target role</label>
                <input id="tailor-role" type="text" value={targetRole} onChange={(e) => setTargetRole(e.target.value)} placeholder="e.g. Registered Nurse" />
              </div>
              <div className="field">
                <label htmlFor="tailor-emphasis">Anything to emphasize? (optional)</label>
                <input id="tailor-emphasis" type="text" value={emphasis} onChange={(e) => setEmphasis(e.target.value)} placeholder="e.g. ICU experience, night shifts" />
              </div>
              <button type="submit" className="btn" disabled={tailoring}>{tailoring ? 'Tailoring…' : 'Tailor my resume'}</button>
            </form>
          </div>
        </div>

        <div className="card">
          <h3>Tailored versions</h3>
          {tailored.length === 0 ? (
            <p className="small muted">No tailored resumes yet</p>
          ) : (
            tailored.map((t) => (
              <div key={t.id} style={{ borderBottom: '1px solid var(--border)', padding: '10px 0' }}>
                <strong>{t.label || t.name || 'Resume'}</strong>
                <p className="small muted" style={{ margin: '2px 0 8px' }}>Named for the role you entered</p>
                {t.text && (
                  <>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setPreviewId(previewId === t.id ? null : t.id)}>
                      {previewId === t.id ? 'Hide preview' : 'Preview'}
                    </button>
                    <button type="button" className="btn-ghost btn-sm" onClick={() => download('pdf', t.id)}>Download PDF</button>
                    <button type="button" className="btn-ghost btn-sm" onClick={() => download('docx', t.id)}>Download Word</button>
                    {previewId === t.id && <pre className="resume-preview">{t.text}</pre>}
                  </>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
