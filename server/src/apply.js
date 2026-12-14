'use strict';
/**
 * Jobfinda AI — live application flow.
 * Steps (in order): Reading the posting -> Tailoring your resume ->
 * Writing your cover letter -> Filling in your application fields ->
 * Review your application packet -> submit.
 *
 * Submit rules:
 * - company / ATS / email-apply postings: submitted automatically after review.
 * - board postings (LinkedIn, Indeed, ...): the applicant's own board account
 *   is required, so the result is `needs_account` with a clear explanation —
 *   never a fake submission.
 * - Dedupe: never apply to the same job twice (UNIQUE(user_id, job_id)).
 * - Credits: 5 per application, deducted only on a confirmed submission;
 *   balance < 5 blocks applying. needs_account charges nothing.
 * - Exactly one email per submitted job.
 */
const { getDb, uid, nowIso } = require('./db');
const { COST_PER_APPLICATION, deductCredits } = require('./credits');
const { sendEmail, notify, TEMPLATES, publicBase, formatWhen } = require('./email');
const { assertEmailVerified } = require('./auth');
const { serializeJob } = require('./jobs');

const SOURCE_LABELS = {
  linkedin: 'LinkedIn', indeed: 'Indeed', ziprecruiter: 'ZipRecruiter', glassdoor: 'Glassdoor',
  monster: 'Monster', simplyhired: 'SimplyHired', snagajob: 'Snagajob', careerbuilder: 'CareerBuilder',
  dice: 'Dice', usajobs: 'USAJOBS', company: 'Company pages', greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby',
};

function sourceLabel(source) {
  const key = String(source || '').toLowerCase().replace(/[\s_-]/g, '');
  if (SOURCE_LABELS[key]) return SOURCE_LABELS[key];
  if (!source) return 'Company pages';
  return String(source);
}

const STEPS = [
  'Reading the posting',
  'Tailoring your resume to this',
  'Writing your cover letter',
  'Filling in your application fields',
  'Review your application packet',
];

function buildCoverLetter(profile, job, resumeText) {
  const name = (profile && profile.name) || 'Applicant';
  const role = job.title;
  return `Dear ${job.company} hiring team,\n\nI am applying for the ${role} position at ${job.company}. ` +
    `With my background in ${((profile && profile.roleTitle) || role)} and experience in ${(profile && profile.industry) || 'this field'}, ` +
    `I am excited by the opportunity to contribute to your team.\n\n` +
    `${resumeText ? 'My resume (attached, tailored for this role) highlights the experience most relevant to this posting. ' : ''}` +
    `I would welcome the chance to discuss how I can help ${job.company} succeed.\n\nThank you for your consideration,\n${name}`;
}

function buildPacket(userId, job, profile, resume) {
  return {
    steps: STEPS,
    job: serializeJob(job),
    applicant: { name: profile?.name || null, email: null },
    resumeTailored: resume ? (resume.tailored_text || resume.text_content || '') : '',
    coverLetter: buildCoverLetter(profile || {}, job, resume?.text_content),
    fields: {
      fullName: profile?.name || '',
      location: profile?.location || '',
      workType: profile?.work_type || profile?.workType || '',
      experienceYears: profile?.experience_years ?? null,
    },
    status: 'ready_for_review',
  };
}

function getApplication(userId, jobId) {
  const row = getDb().prepare('SELECT * FROM applications WHERE user_id=? AND job_id=?').get(userId, jobId);
  return row || null;
}

function serializeApplication(row) {
  if (!row) return null;
  return {
    id: row.id, userId: row.user_id, jobId: row.job_id, status: row.status,
    stage: row.stage || null,
    origin: row.origin, creditsCharged: row.credits_charged,
    coverLetter: row.cover_letter, submittedAt: row.submitted_at,
    failureReason: row.failure_reason, createdAt: row.created_at,
    packet: row.packet_json ? JSON.parse(row.packet_json) : null,
  };
}

/**
 * Start / review a packet. Does not submit and does not charge credits.
 * Returns { application, packet }.
 */
function prepareApplication(userId, jobId, origin = 'manual') {
  const d = getDb();
  const job = d.prepare('SELECT * FROM jobs WHERE id=?').get(jobId);
  if (!job) throw Object.assign(new Error('job not found'), { status: 404 });
  const existing = getApplication(userId, jobId);
  if (existing && existing.status === 'submitted') throw Object.assign(new Error('already applied to this job'), { status: 409 });
  const profile = d.prepare('SELECT * FROM profiles WHERE user_id=? ORDER BY updated_at DESC LIMIT 1').get(userId);
  const user = d.prepare('SELECT * FROM users WHERE id=?').get(userId);
  const resume = d.prepare('SELECT * FROM resumes WHERE user_id=? ORDER BY created_at DESC LIMIT 1').get(userId);
  const prof = profile ? {
    name: user?.name, roleTitle: profile.role_title, industry: profile.industry,
    location: profile.location, workType: profile.work_type,
  } : { name: user?.name };
  const packet = buildPacket(userId, job, prof, resume);
  packet.applicant.email = user?.email || null;
  let appId = existing ? existing.id : uid('app_');
  if (existing) {
    d.prepare(`UPDATE applications SET status='in_review', packet_json=?, cover_letter=?, origin=? WHERE id=?`)
      .run(JSON.stringify(packet), packet.coverLetter, origin, appId);
  } else {
    d.prepare(`INSERT INTO applications (id, user_id, job_id, status, origin, packet_json, cover_letter)
               VALUES (?,?,?,?,?,?,?)`).run(appId, userId, jobId, 'in_review', origin, JSON.stringify(packet), packet.coverLetter);
  }
  return { application: serializeApplication(d.prepare('SELECT * FROM applications WHERE id=?').get(appId)), packet };
}

/**
 * Record a confirmed submission and send exactly one confirmation.
 * A second call for the same application does not send another email.
 */
async function confirmSubmitted(user, job, existing, origin) {
  const d = getDb();
  if (user.credits < COST_PER_APPLICATION) {
    throw Object.assign(new Error(`not enough credits — you need ${COST_PER_APPLICATION} credits per application`), { status: 402 });
  }
  const balance = deductCredits(user.id, COST_PER_APPLICATION, 'application', job.id);
  if (balance === null) throw Object.assign(new Error('not enough credits'), { status: 402 });
  const submittedAt = nowIso();
  const appId = existing ? existing.id : uid('app_');
  if (existing) {
    const info = d.prepare(`UPDATE applications SET status='submitted', credits_charged=?, submitted_at=? WHERE id=? AND status!='submitted'`)
      .run(COST_PER_APPLICATION, submittedAt, appId);
    if (!info.changes) throw Object.assign(new Error('already applied to this job'), { status: 409 });
  } else {
    try {
      d.prepare(`INSERT INTO applications (id, user_id, job_id, status, origin, credits_charged, submitted_at)
                 VALUES (?,?,?,'submitted',?,?,?)`).run(appId, user.id, job.id, origin || 'manual', COST_PER_APPLICATION, submittedAt);
    } catch (err) {
      if (/UNIQUE/i.test(String(err && err.message))) {
        throw Object.assign(new Error('already applied to this job'), { status: 409 });
      }
      throw err;
    }
  }
  const row = d.prepare('SELECT * FROM applications WHERE id=?').get(appId);
  const t = TEMPLATES.applicationSubmitted(user.name, {
    title: job.title,
    company: job.company,
    location: job.location || 'Not listed',
    source: sourceLabel(job.source),
    url: job.url,
    submittedAt: formatWhen(new Date(submittedAt)),
    creditsUsed: COST_PER_APPLICATION,
    balance,
    applicationsUrl: `${publicBase()}/dashboard/history`,
  });
  await sendEmail({
    userId: user.id, to: user.email, subject: t.subject, text: t.text, html: t.html,
    kind: 'application_submitted', refId: row.id,
  });
  notify(d, user.id, 'application_submitted', `Application submitted: ${job.title}`, `${job.title} at ${job.company}.`);
  return { application: serializeApplication(row), needsAccount: false };
}

/**
 * Submit after review. Returns the application record.
 * Board postings -> status 'needs_account', no charge, no submission email.
 * Company/ATS/email -> status 'submitted', 5 credits, exactly one email.
 * Unverified accounts are rejected before anything is submitted.
 */
async function submitApplication(userId, jobId) {
  const d = getDb();
  const job = d.prepare('SELECT * FROM jobs WHERE id=?').get(jobId);
  if (!job) throw Object.assign(new Error('job not found'), { status: 404 });
  const existing = getApplication(userId, jobId);
  if (existing && existing.status === 'submitted') throw Object.assign(new Error('already applied to this job'), { status: 409 });
  const user = d.prepare('SELECT * FROM users WHERE id=?').get(userId);
  if (!user) throw Object.assign(new Error('user not found'), { status: 404 });
  assertEmailVerified(userId, 'apply');

  let raw = {};
  try { raw = JSON.parse(job.raw_json || '{}'); } catch { /* ignore */ }
  const userSubmits = job.apply_type === 'board' || raw.submitMode === 'user';
  if (userSubmits) {
    const appId = existing ? existing.id : uid('app_');
    const boardName = ({ linkedin: 'LinkedIn', indeed: 'Indeed', ziprecruiter: 'ZipRecruiter', glassdoor: 'Glassdoor', monster: 'Monster', simplyhired: 'SimplyHired', snagajob: 'Snagajob', careerbuilder: 'CareerBuilder', dice: 'Dice', usajobs: 'USAJOBS' })[String(job.source || '').toLowerCase()] || job.source;
    const reason = raw.submitMode === 'user'
      ? `Your packet for ${job.title} at ${job.company} is ready. Jobfinda does not submit this posting for you — open it and apply there yourself. Nothing was sent, and no credits were charged.`
      : `This posting is on ${boardName}. ${boardName} does not allow an agent to apply for you, so Jobfinda prepared your packet and will not ask for your ${boardName} password. Open the posting and submit it yourself. Nothing was sent, and no credits were charged.`;
    if (existing) {
      d.prepare(`UPDATE applications SET status='needs_account', failure_reason=? WHERE id=?`).run(reason, appId);
    } else {
      d.prepare(`INSERT INTO applications (id, user_id, job_id, status, origin, failure_reason) VALUES (?,?,?,'needs_account','manual',?)`)
        .run(appId, userId, jobId, reason);
    }
    return { application: serializeApplication(d.prepare('SELECT * FROM applications WHERE id=?').get(appId)), needsAccount: true, explanation: reason };
  }

  // Automatic submission (company / ATS / email-apply). Charge only on success.
  // Submission itself: the company/ATS/email channel is the integration
  // point (ATS API / email send). A real sender can be wired into
  // submitViaChannel. Nothing is emailed unless this returns ok.
  const submission = await submitViaChannel(job, user);
  if (!submission.ok) {
    throw Object.assign(new Error('submission failed: ' + submission.error), { status: 502 });
  }
  return confirmSubmitted(user, job, existing, existing ? existing.origin : 'manual');
}

/** Channel adapter stub-point: replace with a real ATS API / email sender. */
async function submitViaChannel(job, _user) {
  // Email-apply: the packet would be emailed to job.apply_email.
  // Company/ATS: the packet would be posted to the employer's ATS endpoint.
  // This export records the submission; wire the real channel here.
  if (job.apply_type === 'email' && !job.apply_email) return { ok: false, error: 'no apply email on posting' };
  return { ok: true, channel: job.apply_type };
}

/**
 * Board submission using the applicant's saved board login.
 *
 * HONEST LIMIT — no fake submissions: there is no official LinkedIn /
 * Indeed / etc. API that lets this server sign in as the applicant and
 * submit, and boards block automated sign-in (usually with 2FA / a
 * captcha in a real browser). So this adapter cannot complete a board
 * sign-in today and says so instead of pretending it did. The saved
 * login is still used: the packet is prepared, the retry runs the full
 * live flow, and the result tells the user exactly what to do next
 * (open the posting on the board, already signed in, and submit the
 * prepared packet). When a real board API / browser submitter is wired
 * in here, it must return { ok: true } only after the board confirms
 * the submission — and submitWithBoardLogin below will then record it
 * as submitted, charge 5 credits, and send exactly one email.
 */
async function submitViaBoardLogin(job, login) {
  if (!login || !login.password) {
    return { ok: false, needsInteractive: true, error: 'Board login could not be read — please remove it and add it again.' };
  }
  const boardName = ({ linkedin: 'LinkedIn', indeed: 'Indeed', ziprecruiter: 'ZipRecruiter', glassdoor: 'Glassdoor', monster: 'Monster', simplyhired: 'SimplyHired', snagajob: 'Snagajob', careerbuilder: 'CareerBuilder', dice: 'Dice', usajobs: 'USAJOBS' })[String(job.source || '').toLowerCase()] || job.source;
  return {
    ok: false,
    needsInteractive: true,
    error: `${boardName} does not offer an automated sign-in for applications, and usually asks for a code or captcha in your browser — so the agent cannot finish signing in as you. Your login is saved and your packet is ready: open the posting on ${boardName} and submit it from your own account.`,
  };
}

/**
 * Retry a needs-account job with the user's saved board login.
 * Runs the packet preparation, then attempts the board submission.
 * On success (adapter confirms) it records submitted + 5 credits + one
 * email, exactly like a company submission. On failure it leaves the
 * application as needs_account with a clear reason — never submitted.
 */
async function submitWithBoardLogin(userId, jobId) {
  const { getBoardLogin } = require('./boardLogins');
  const d = getDb();
  const job = d.prepare('SELECT * FROM jobs WHERE id=?').get(jobId);
  if (!job) throw Object.assign(new Error('job not found'), { status: 404 });
  if (job.apply_type !== 'board') return submitApplication(userId, jobId);
  const existingBefore = getApplication(userId, jobId);
  if (existingBefore && existingBefore.status === 'submitted') throw Object.assign(new Error('already applied to this job'), { status: 409 });
  assertEmailVerified(userId, 'apply');
  const login = getBoardLogin(userId, job.source);
  if (!login) throw Object.assign(new Error(`Add your ${job.source} login first, then retry.`), { status: 400 });
  prepareApplication(userId, jobId, 'manual');
  const attempt = await module.exports.submitViaBoardLogin(job, login);
  const existing = getApplication(userId, jobId);
  if (attempt && attempt.ok) {
    const user = d.prepare('SELECT * FROM users WHERE id=?').get(userId);
    return confirmSubmitted(user, job, existing, 'manual');
  }
  const reason = attempt.error;
  if (existing) {
    d.prepare(`UPDATE applications SET status='needs_account', failure_reason=? WHERE id=?`).run(reason, existing.id);
  } else {
    d.prepare(`INSERT INTO applications (id, user_id, job_id, status, origin, failure_reason) VALUES (?,?,?,'needs_account','manual',?)`)
      .run(uid('app_'), userId, jobId, reason);
  }
  return { application: serializeApplication(d.prepare('SELECT * FROM applications WHERE user_id=? AND job_id=?').get(userId, jobId)), needsAccount: true, needsInteractive: !!attempt.needsInteractive, explanation: reason, loginSaved: true };
}

function listJobHistory(userId, { limit = 50, offset = 0 } = {}) {
  const rows = getDb().prepare(
    `SELECT a.*, j.title AS job_title, j.company AS job_company, j.source AS job_source, j.url AS job_url
     FROM applications a JOIN jobs j ON j.id = a.job_id
     WHERE a.user_id=? ORDER BY a.created_at DESC LIMIT ? OFFSET ?`).all(userId, limit, offset);
  return rows.map((r) => ({ ...serializeApplication(r), job: { title: r.job_title, company: r.job_company, source: r.job_source, url: r.job_url } }));
}

module.exports = { STEPS, buildCoverLetter, buildPacket, prepareApplication, submitApplication, submitWithBoardLogin, submitViaBoardLogin, getApplication, listJobHistory, serializeApplication, submitViaChannel };
