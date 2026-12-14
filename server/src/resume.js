'use strict';
/**
 * Jobfinda AI — resumes.
 * Upload: PDF or Word (.doc/.docx) only, parsed to text (pdf-parse / mammoth).
 * Tailored resume: re-orders/highlights the applicant's text for a job.
 * Downloads: PDF (pdfkit) or Word (.docx via the `docx` package) ONLY —
 * never .txt.
 * Files are stored under DATA_DIR/uploads (never in the repo).
 */
const fs = require('fs');
const path = require('path');
const mammoth = require('mammoth');
const PDFDocument = require('pdfkit');
const { Document, Packer, Paragraph, TextRun } = require('docx');
const { getDb, uid, nowIso } = require('./db');
const { DATA_DIR } = require('./db');

const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const ALLOWED_MIME = {
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
};

async function parseResumeBuffer(buffer, mime, originalName) {
  if (mime === 'application/pdf') {
    // eslint-disable-next-line global-require
    const pdfParse = require('pdf-parse');
    const data = await pdfParse(buffer);
    return data.text || '';
  }
  if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    const { value } = await mammoth.extractRawText({ buffer });
    return value || '';
  }
  if (mime === 'application/msword') {
    // Legacy .doc is a binary format; mammoth cannot read it. Record the
    // upload and note that text extraction needs conversion (e.g. LibreOffice).
    return '[Legacy .doc uploaded — text extraction requires conversion; the original file is kept as uploaded.]';
  }
  throw Object.assign(new Error('unsupported resume format (PDF or Word only)'), { status: 400 });
}

async function saveResume({ userId = null, guestId = null, file }) {
  const ext = ALLOWED_MIME[file.mimetype] || path.extname(file.originalname).toLowerCase();
  if (!ALLOWED_MIME[file.mimetype] && !['.pdf', '.doc', '.docx'].includes(ext)) {
    throw Object.assign(new Error('resume must be PDF or Word (.doc/.docx)'), { status: 400 });
  }
  const text = await parseResumeBuffer(file.buffer, file.mimetype, file.originalname);
  return storeResume(userId, guestId, file, ext, text);
}

async function saveTextResume(userId, input) {
  const text = typeof input === 'string' ? input.trim() : '';
  if (text.length < 30 || text.length > 50000) {
    throw Object.assign(new Error('Enter between 30 and 50,000 characters.'), { status: 400 });
  }
  const buffer = await resumeToPdfBuffer(text);
  return storeResume(userId, null, { buffer, size: buffer.length, originalname: 'Resume.pdf', mimetype: 'application/pdf' }, '.pdf', text);
}

function storeResume(userId, guestId, file, ext, text) {
  const id = uid('res_');
  const storagePath = path.join(UPLOAD_DIR, id + ext);
  fs.writeFileSync(storagePath, file.buffer, { mode: 0o600 });
  try {
  getDb().prepare(`INSERT INTO resumes (id, user_id, guest_id, original_name, mime_type, size_bytes, storage_path, text_content)
                   VALUES (?,?,?,?,?,?,?,?)`).run(id, userId, guestId, file.originalname, file.mimetype, file.size, storagePath, text);
  } catch (error) {
    fs.rmSync(storagePath, { force: true });
    throw error;
  }
  return getDb().prepare('SELECT * FROM resumes WHERE id=?').get(id);
}

function roleMatchesJob(role, job) {
  if (!role || !job) return false;
  const a = String(role).toLowerCase().trim();
  const b = String(job.title || '').toLowerCase().trim();
  if (!a || !b) return false;
  return b.includes(a) || a.includes(b);
}

function tailorResumeText(resumeText, job, profile, emphasis) {
  const lines = (resumeText || '').split('\n').filter(Boolean);
  const keywords = [job.title, job.company, emphasis, ...(job.description || '').split(/\W+/).filter((w) => w.length > 5).slice(0, 8)];
  const scored = lines.map((line) => {
    let s = 0;
    for (const k of keywords) if (k && line.toLowerCase().includes(String(k).toLowerCase())) s++;
    return { line, s };
  });
  // Keep dates, employers and accomplishments together. Only rank adjacent bullets.
  for (let i = 0; i < scored.length;) {
    let end = i;
    while (end < scored.length && /^\s*[-*•]\s/.test(scored[end].line)) end++;
    if (end === i) { i++; continue; }
    scored.splice(i, end - i, ...scored.slice(i, end).sort((a,b) => b.s - a.s));
    i = end;
  }
  return scored.map(x => x.line).join('\n');
}

function tailorResume(userId, resumeId, jobIdOrOptions) {
  const options = typeof jobIdOrOptions === 'string' || jobIdOrOptions == null
    ? { jobId: jobIdOrOptions } : (jobIdOrOptions || {});
  const d = getDb();
  const resume = d.prepare('SELECT * FROM resumes WHERE id=? AND user_id=?').get(resumeId, userId);
  if (!resume) throw Object.assign(new Error('resume not found'), { status: 404 });
  const role = String(options.role || '').trim();
  const emphasis = String(options.emphasis || '').trim();
  let job = options.jobId ? d.prepare('SELECT * FROM jobs WHERE id=?').get(options.jobId) : null;
  if (job && role && !roleMatchesJob(role, job)) job = null;
  if (!job && role) {
    const recent = d.prepare('SELECT * FROM jobs ORDER BY created_at DESC LIMIT 80').all();
    job = recent.find((row) => roleMatchesJob(role, row)) || null;
  }
  if (!job && !role) throw Object.assign(new Error('say which role to tailor for'), { status: 400 });
  const target = {
    title: role || (job && job.title) || 'Role',
    company: job && (!role || roleMatchesJob(role, job)) ? job.company : 'your target role',
    description: `${(job && job.description) || ''} ${emphasis}`.trim(),
  };
  const label = role || (job ? `${job.title} at ${job.company}` : target.title);
  const profile = d.prepare('SELECT * FROM profiles WHERE user_id=? ORDER BY updated_at DESC LIMIT 1').get(userId);
  const tailored = tailorResumeText(resume.text_content || '', target, profile, emphasis);
  const id = uid('res_');
  d.prepare(`INSERT INTO resumes (id, user_id, original_name, mime_type, size_bytes, storage_path, text_content, tailored_text, tailored_for_job_id, tailored_label)
             VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
    id, userId, `Tailored — ${label}`, resume.mime_type, resume.size_bytes, resume.storage_path,
    resume.text_content, tailored, job ? job.id : null, label);
  return d.prepare('SELECT * FROM resumes WHERE id=?').get(id);
}

function resumeToPdfBuffer(text, name) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    if (name) doc.fontSize(18).text(name, { align: 'left' }).moveDown(0.5);
    doc.fontSize(11).text(text || '', { align: 'left' });
    doc.end();
  });
}

async function resumeToDocxBuffer(text, name) {
  const paras = [];
  if (name) paras.push(new Paragraph({ children: [new TextRun({ text: name, bold: true, size: 32 })] }));
  for (const line of (text || '').split('\n')) paras.push(new Paragraph({ children: [new TextRun({ text: line, size: 22 })] }));
  const doc = new Document({ sections: [{ children: paras }] });
  return Packer.toBuffer(doc);
}

/** Download a resume as PDF or Word only. format: 'pdf' | 'docx'. */
async function downloadResume(userId, resumeId, format) {
  if (!['pdf', 'docx'].includes(format)) throw Object.assign(new Error('resume downloads are PDF or Word only'), { status: 400 });
  const d = getDb();
  const resume = d.prepare('SELECT * FROM resumes WHERE id=? AND user_id=?').get(resumeId, userId);
  if (!resume) throw Object.assign(new Error('resume not found'), { status: 404 });
  const user = d.prepare('SELECT name FROM users WHERE id=?').get(userId);
  const text = resume.tailored_text || resume.text_content || '';
  if (format === 'pdf') {
    return { buffer: await resumeToPdfBuffer(text, user?.name), mime: 'application/pdf', filename: 'resume.pdf' };
  }
  return { buffer: await resumeToDocxBuffer(text, user?.name), mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', filename: 'resume.docx' };
}

module.exports = { saveTextResume, saveResume, parseResumeBuffer, tailorResume, tailorResumeText, downloadResume, resumeToPdfBuffer, resumeToDocxBuffer, UPLOAD_DIR, ALLOWED_MIME };
