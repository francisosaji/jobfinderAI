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
const { getDb, uid, nowIso, withTransaction } = require('./db');
const { COST_PER_APPLICATION, deductCredits } = require('./credits');
const { sendEmail, notify, TEMPLATES, publicBase, formatWhen } = require('./email');
const { assertEmailVerified } = require('./auth');
const { serializeJob } = require('./jobs');
const { isAtsJob, resolveAtsSubmission, attachAtsToPacket } = require('./ats/submit');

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
  const words = text => String(text).toLowerCase().match(/[a-z]{3,}/g) || [];
  const terms = new Set(words(role + ' ' + (job.description || '')).filter(w =>
    !'and the for with from you your our are will have this that work team role position years experience'.split(' ').includes(w)));
  const highlights = [...new Set((resumeText || '').split(/\n|(?<=[.!?])\s+/)
    .map(line => line.replace(/^[•*\s-]+/, '').trim())
    .filter(line => line.length >= 30 && line.length <= 280 && !/@|https?:|\d[\d ()-]{8,}/i.test(line)))]
    .map(line => ({ line, score: new Set(words(line).filter(w => terms.has(w))).size }))
    .filter(item => item.score).sort((a,b) => b.score - a.score).slice(0, 2);
  const evidence = highlights.map(({line}) => {
    const sentence = /^(managed|led|built|implemented|developed|maintained|supported|reduced|improved|secured|administered|designed|created|delivered|automated|monitored)\b/i.test(line)
      ? 'I ' + line[0].toLowerCase() + line.slice(1) : line;
    return /[.!?]$/.test(sentence) ? sentence : sentence + '.';
  }).join(' ');
  const focus = /systems? admin|it support/i.test(role) ? 'keeping systems reliable, managing access and resolving issues for users'
    : /security/i.test(role) ? 'identifying risks and helping teams resolve them' : '';
  const close = focus ? 'I would welcome a conversation about your priorities for ' + focus + '.'
    : 'I would welcome a conversation about the first projects I could contribute to at ' + job.company + '.';
  return ['Dear ' + job.company + ' hiring team,', 'I am applying for the ' + role + ' position at ' + job.company + '.',
    evidence, close, 'Thank you for your consideration,\n' + name].filter(Boolean).join('\n\n');

}

function buildPacket(userId, job, profile, resume) {
  const saved = require('./ats/answers').answersMap(userId, job.id);
  return {
    resumeId: resume?.id || null,
    steps: STEPS,
    job: serializeJob(job),
    applicant: { name: profile?.name || null, email: null },
    resumeTailored: resume?.text_content ? require('./resume').tailorResumeText(resume.text_content, job, profile, '') : '',
    coverLetter: buildCoverLetter(profile || {}, job, resume?.text_content),
    fields: {
      fullName: profile?.name || '',
      location: saved.location || '',
      workType: profile?.work_type || profile?.workType || '',
      experienceYears: profile?.experience_years ?? null,
      // Reusable screening answers from Settings — a start date is a
      // date, never a "notice period in days".
      startDate: saved.start_date || '',
      officeDaysPerWeek: saved.office_days_per_week || '',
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
  const packet = row.packet_json ? JSON.parse(row.packet_json) : null;
  let confirmation = null;
  try { confirmation = row.confirmation_json ? JSON.parse(row.confirmation_json) : null; } catch { confirmation = null; }
  if (!confirmation && packet && packet.confirmation) confirmation = packet.confirmation;
  return {
    id: row.id, userId: row.user_id, jobId: row.job_id, status: row.status,
    stage: row.stage || null,
    archived: !!row.archived_at,
    awaitingReceipt: liveSessions.awaitingReceipt(row.user_id, row.id),
    origin: row.origin, creditsCharged: row.credits_charged,
    coverLetter: row.cover_letter, submittedAt: row.submitted_at,
    failureReason: row.failure_reason, createdAt: row.created_at,
    resumeId: (packet && packet.resumeId) || row.tailored_resume_id || null,
    packet,
    reasonCode: row.reason_code || (packet && packet.atsDiagnostics && packet.atsDiagnostics.reason) || null,
    confirmation,
    attempts: row.attempt_count || 0,
  };
}

/** One row per submit attempt — the audit trail for "why did it stop?". */
function recordAttempt(d, { applicationId, userId, jobId, stage, reasonCode, diagnostics, confirmation, creditsCharged }) {
  if (!applicationId || !userId || !jobId) return;
  try {
    d.prepare(`INSERT INTO application_attempts (id, application_id, user_id, job_id, started_at, ended_at, stage, reason_code, diagnostics_json, confirmation_json, credits_charged)
      VALUES (?,?,?,?,datetime('now'),datetime('now'),?,?,?,?,?)`)
      .run(uid('att_'), applicationId, userId, jobId, stage || null, reasonCode || null,
        diagnostics ? JSON.stringify(diagnostics) : null,
        confirmation ? JSON.stringify(confirmation) : null, creditsCharged || 0);
    d.prepare(`UPDATE applications SET attempt_count=COALESCE(attempt_count,0)+1, last_attempt_at=datetime('now') WHERE id=?`).run(applicationId);
  } catch { /* attempts must never break a submit */ }
}

/** Delete claims whose 15-minute window has passed (crashed-process safety). */
function clearExpiredClaims(d) {
  try { d.prepare(`DELETE FROM submission_claims WHERE expires_at <= datetime('now')`).run(); } catch { /* table may predate the migration in tests */ }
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
  if (existing && ['needs_live','needs_captcha'].includes(existing.status)) throw Object.assign(new Error('Finish the open application in Job History.'), {status:409});
  if (existing && existing.status === 'submitted') throw Object.assign(new Error('already applied to this job'), { status: 409 });
  // Awaiting confirmation must survive re-preparation: resetting it to
  // in_review would silently reopen a submission the employer may already
  // have. Only POST /applications/:id/verify can move it.
  if (existing && existing.status === 'needs_verification') throw Object.assign(new Error('This application may already have been sent — check with the employer before retrying.'), { status: 409 });
  const profile = d.prepare('SELECT * FROM profiles WHERE user_id=? ORDER BY updated_at DESC LIMIT 1').get(userId);
  const user = d.prepare('SELECT * FROM users WHERE id=?').get(userId);
  const resume = d.prepare('SELECT * FROM resumes WHERE user_id=? AND tailored_label IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1').get(userId);
  const prof = profile ? {
    name: user?.name, roleTitle: profile.role_title, industry: profile.industry,
    location: profile.location, workType: profile.work_type,
  } : { name: user?.name };
  const packet = buildPacket(userId, job, prof, resume);
  if (existing && JSON.parse(existing.packet_json || '{}').coverLetterEdited) {
    packet.coverLetter = existing.cover_letter;
    packet.coverLetterEdited = true;
  }
  packet.applicant.email = user?.email || null;
  let appId = existing ? existing.id : uid('app_');
  if (existing) {
    d.prepare(`UPDATE applications SET status='in_review', failure_reason=NULL, packet_json=?, cover_letter=?, origin=? WHERE id=?`)
      .run(JSON.stringify(packet), packet.coverLetter, origin, appId);
  } else {
    d.prepare(`INSERT INTO applications (id, user_id, job_id, status, origin, packet_json, cover_letter)
               VALUES (?,?,?,?,?,?,?)`).run(appId, userId, jobId, 'in_review', origin, JSON.stringify(packet), packet.coverLetter);
  }
  return { application: serializeApplication(d.prepare('SELECT * FROM applications WHERE id=?').get(appId)), packet };
}

/** Prepare the packet, then attach ATS questions and mapped answers when the posting is on a company board. */
async function prepareApplicationAsync(userId, jobId, origin = 'manual') {
  const prepared = prepareApplication(userId, jobId, origin);
  // A board posting may link out to a live ATS form. Resolve it now so
  // the packet (and the submit that follows) routes through the ATS
  // adapter instead of stopping at "needs your board account".
  try {
    const d = getDb();
    const jobRow = d.prepare('SELECT * FROM jobs WHERE id=?').get(jobId);
    const resolved = await require('./jobs').resolveJobAts(jobRow);
    if (resolved) prepared.packet.job = resolved;
  } catch { /* lookup failure keeps the honest board path */ }
  const extra = await attachAtsToPacket(userId, prepared);
  if (!extra) return prepared;
  const d = getDb();
  d.prepare('UPDATE applications SET packet_json=?, cover_letter=? WHERE id=?')
    .run(JSON.stringify(extra.packet), extra.packet.coverLetter || prepared.packet.coverLetter, prepared.application.id);
  const application = serializeApplication(d.prepare('SELECT * FROM applications WHERE id=?').get(prepared.application.id));
  return { application, packet: extra.packet, unknownQuestions: extra.unknownQuestions || [] };
}

/**
 * Record a confirmed submission and send exactly one confirmation.
 * A second call for the same application does not send another email.
 */
async function confirmSubmitted(user, job, existing, origin, applicationId) {
  const d = getDb();
  if (user.credits < COST_PER_APPLICATION) {
    throw Object.assign(new Error(`not enough credits — you need ${COST_PER_APPLICATION} credits per application`), { status: 402 });
  }
  const { row, balance, submittedAt } = withTransaction(d, () => {
    const balance = deductCredits(user.id, COST_PER_APPLICATION, 'application', job.id, true);
    if (balance === null) throw Object.assign(new Error('not enough credits'), { status: 402 });
    const submittedAt = nowIso();
    const appId = (existing && existing.id) || applicationId || uid('app_');
    if (existing) {
      const info = d.prepare(`UPDATE applications SET status='submitted', failure_reason=NULL, credits_charged=?, submitted_at=? WHERE id=? AND status!='submitted'`)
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
    return { row, balance, submittedAt };
  });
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
async function submitApplication(userId, jobId, { reviewFirst = false } = {}) {
  const db = getDb();
  // Serialize outbound work across workers. Claims are per (user, job) and
  // expire after 15 minutes, so a crashed sender can never block a user
  // forever; recoverInterruptedRuns() also clears them on boot.
  clearExpiredClaims(db);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const claim = db.prepare('INSERT OR IGNORE INTO submission_claims VALUES (?,?,?,?)').run(userId, jobId, nowIso(), expiresAt);
  if (!claim.changes) throw Object.assign(new Error('Another submission is pending verification.'), { status: 409 });
  try {
    return await sendApplication(userId, jobId, reviewFirst);
  } finally {
    db.prepare('DELETE FROM submission_claims WHERE user_id=? AND job_id=?').run(userId, jobId);
  }
}

async function sendApplication(userId, jobId, reviewFirst) {
  const d = getDb();
  let job = d.prepare('SELECT * FROM jobs WHERE id=?').get(jobId);
  if (!job) throw Object.assign(new Error('job not found'), { status: 404 });
  const existing = getApplication(userId, jobId);
  if (existing && existing.status === 'submitted') throw Object.assign(new Error('already applied to this job'), { status: 409 });
  // needs_verification means a click may already have happened. Never retry
  // automatically — the user must confirm with the employer first via
  // POST /applications/:id/verify, or the row stays blocked.
  if (existing && existing.status === 'needs_verification') throw Object.assign(new Error('This application may already have been sent — check with the employer before retrying.'), { status: 409 });
  if (existing && ['needs_live','needs_captcha'].includes(existing.status)) throw Object.assign(new Error('Finish the open application in Job History.'), {status:409});
  const user = d.prepare('SELECT * FROM users WHERE id=?').get(userId);
  if (!user) throw Object.assign(new Error('user not found'), { status: 404 });
  assertEmailVerified(userId, 'apply');
  if (user.status !== 'active') throw Object.assign(new Error('Account unavailable'), { status: 403 });
  if (user.credits < COST_PER_APPLICATION) throw Object.assign(new Error('not enough credits'), { status: 402 });

  let raw = {};
  try { raw = JSON.parse(job.raw_json || '{}'); } catch { /* ignore */ }

  // Direct submits (bulk retry, reopen) may skip prepare: resolve a
  // board posting's ATS form here too, so the routing decision below
  // sees it. A failed lookup leaves the job on the board path.
  try {
    const resolved = await require('./jobs').resolveJobAts(job);
    if (resolved) {
      job = getDb().prepare('SELECT * FROM jobs WHERE id=?').get(jobId);
      raw = JSON.parse(job.raw_json || '{}');
    }
  } catch { /* keep the board path */ }

  if (reviewFirst && !isAtsJob(job)) throw Object.assign(new Error('Browser review unavailable for this posting.'), { status: 409 });
  let atsConfirmation = null;
  let atsPacket = null;
  let applicationId = existing ? existing.id : null;
  if (isAtsJob(job)) {
    if (!applicationId) applicationId = uid('app_');
    const outcome = await resolveAtsSubmission({ userId, user, job, existing, applicationId, reviewFirst });
    if (outcome && outcome.action === 'blocked') {
      throw Object.assign(new Error(outcome.reason), { status: 402 });
    }
    if (!outcome || outcome.action !== 'submitted') {
      return holdAtsApplication(userId, job, existing, outcome || {
        action: 'needs_click',
        reason: 'Ready — needs your click. Nothing was submitted and no credits were charged.',
        packet: null,
      }, applicationId);
    }
    atsConfirmation = outcome.confirmation || null;
    atsPacket = outcome.packet || null;
  }

  const userSubmits = !isAtsJob(job) && (job.apply_type === 'board' || raw.submitMode === 'user');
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

  // Company/email channel, or a Greenhouse/Lever/Ashby submit that already
  // confirmed in the browser. confirmSubmitted charges 5 credits and sends
  // one deduped confirmation email. needs_click never reaches this.
  if (!isAtsJob(job)) {
    const sent = await module.exports.submitViaChannel(job, user, existing);
    if (!sent?.ok || !sent.confirmation) {
      return holdAtsApplication(userId, job, existing, {
        action: 'needs_click', reason: sent?.error || 'Ready — needs your click. No submission confirmation received.',
      }, applicationId);
    }
    atsConfirmation = sent.confirmation;
  }
  const result = await confirmSubmitted(user, job, existing, existing ? existing.origin : 'manual', applicationId);
  if (atsConfirmation || atsPacket) {
    const appId = result.application.id;
    let stored = {};
    try { stored = JSON.parse((d.prepare('SELECT packet_json FROM applications WHERE id=?').get(appId) || {}).packet_json || '{}'); } catch { stored = {}; }
    const merged = { ...stored, ...(atsPacket || {}) };
    if (atsConfirmation) merged.confirmation = { ...atsConfirmation, at: nowIso() };
    d.prepare('UPDATE applications SET packet_json=?, confirmation_json=?, reason_code=? WHERE id=?')
      .run(JSON.stringify(merged), atsConfirmation ? JSON.stringify({ ...atsConfirmation, at: nowIso() }) : null, 'confirmed', appId);
    result.application = serializeApplication(d.prepare('SELECT * FROM applications WHERE id=?').get(appId));
  }
  recordAttempt(d, {
    applicationId: result.application.id, userId, jobId,
    stage: 'confirmation', reasonCode: 'confirmed',
    diagnostics: atsPacket && atsPacket.atsDiagnostics ? atsPacket.atsDiagnostics : null,
    confirmation: atsConfirmation, creditsCharged: COST_PER_APPLICATION,
  });
  return result;
}

function holdStatus(outcome) {
  if (outcome && outcome.action === 'ask') return 'needs_answers';
  if (outcome && outcome.action === 'needs_verification') return 'needs_verification';
  if (outcome && outcome.action === 'needs_live') return outcome.liveKind === 'captcha' ? 'needs_captcha' : 'needs_live';
  return 'needs_click';
}

function holdAtsApplication(userId, job, existing, outcome, applicationId) {
  const d = getDb();
  const status = holdStatus(outcome);
  const reason = outcome.reason || 'Ready — needs your click. Nothing was submitted and no credits were charged.';
  const packet = outcome.packet ? { ...outcome.packet } : null;
  if (packet && outcome.action === 'needs_live') packet.liveKind = outcome.liveKind || 'review';
  const appId = (existing && existing.id) || applicationId || uid('app_');
  const reasonCode = outcome.reason_code || (packet && packet.atsDiagnostics && packet.atsDiagnostics.reason) || null;
  if (existing) {
    d.prepare(`UPDATE applications SET status=?, failure_reason=?, packet_json=COALESCE(?, packet_json), credits_charged=0, reason_code=? WHERE id=?`)
      .run(status, reason, packet ? JSON.stringify(packet) : null, reasonCode, appId);
  } else {
    d.prepare(`INSERT INTO applications (id, user_id, job_id, status, origin, failure_reason, packet_json, credits_charged, reason_code)
      VALUES (?,?,?,?, 'manual', ?, ?, 0, ?)`)
      .run(appId, userId, job.id, status, reason, packet ? JSON.stringify(packet) : null, reasonCode);
  }
  recordAttempt(d, {
    applicationId: appId, userId, jobId: job.id,
    stage: packet && packet.atsDiagnostics ? packet.atsDiagnostics.stage : 'submit',
    reasonCode, diagnostics: packet && packet.atsDiagnostics ? packet.atsDiagnostics : null,
    confirmation: null, creditsCharged: 0,
  });
  return {
    application: serializeApplication(d.prepare('SELECT * FROM applications WHERE id=?').get(appId)),
    needsAccount: false,
    needsClick: status === 'needs_click',
    needsLive: status === 'needs_captcha' || status === 'needs_live',
    needsCaptcha: status === 'needs_captcha',
    needsAnswers: outcome.action === 'ask',
    needsVerification: status === 'needs_verification',
    explanation: reason,
    questions: outcome.questions || [],
  };
}

/**
 * The user checked with the employer about a needs_verification row.
 * confirmed=true: the employer received it — record it as submitted with
 * the user's attestation. No credits are charged here (the row never
 * charged, and the charge policy for a user-attested submission is to
 * leave the balance unchanged); exactly one application_submitted email
 * is sent, deduped by ref_id, since none was sent for this row before.
 * confirmed=false: the employer did not receive it — mark failed so the
 * application can be prepared again. Never auto-retries.
 */
async function verifyApplication(userId, applicationId, confirmed) {
  const d = getDb();
  const row = d.prepare('SELECT * FROM applications WHERE id=? AND user_id=?').get(applicationId, userId);
  if (!row) throw Object.assign(new Error('application not found'), { status: 404 });
  if (row.status !== 'needs_verification') {
    throw Object.assign(new Error('Only an application awaiting confirmation can be verified.'), { status: 409 });
  }
  const job = d.prepare('SELECT * FROM jobs WHERE id=?').get(row.job_id);
  const user = d.prepare('SELECT * FROM users WHERE id=?').get(userId);
  if (!job || !user) throw Object.assign(new Error('application not found'), { status: 404 });
  if (confirmed) {
    const submittedAt = nowIso();
    let stored = {};
    try { stored = JSON.parse(row.packet_json || '{}'); } catch { stored = {}; }
    const confirmation = { text: 'Confirmed with the employer by the applicant', attestedBy: 'user', at: submittedAt };
    stored.confirmation = { ...confirmation };
    d.prepare(`UPDATE applications SET status='submitted', submitted_at=?, failure_reason=NULL, reason_code='user_verified', confirmation_json=?, packet_json=? WHERE id=?`)
      .run(submittedAt, JSON.stringify(confirmation), JSON.stringify(stored), row.id);
    recordAttempt(d, {
      applicationId: row.id, userId, jobId: row.job_id,
      stage: 'confirmation', reasonCode: 'user_verified', diagnostics: null,
      confirmation, creditsCharged: 0,
    });
    const t = TEMPLATES.applicationSubmitted(user.name, {
      title: job.title, company: job.company, location: job.location || 'Not listed',
      source: sourceLabel(job.source), url: job.url, submittedAt: formatWhen(new Date(submittedAt)),
      creditsUsed: 0, balance: user.credits, applicationsUrl: `${publicBase()}/dashboard/history`,
    });
    await sendEmail({
      userId: user.id, to: user.email, subject: t.subject, text: t.text, html: t.html,
      kind: 'application_submitted', refId: row.id,
    });
    notify(d, user.id, 'application_submitted', `Application confirmed: ${job.title}`, `${job.title} at ${job.company} — confirmed with the employer.`);
    return { application: serializeApplication(d.prepare('SELECT * FROM applications WHERE id=?').get(row.id)) };
  }
  const reason = 'Checked with the employer — the application was not received. No credits were charged.';
  d.prepare(`UPDATE applications SET status='failed', failure_reason=?, reason_code='not_received' WHERE id=?`).run(reason, row.id);
  recordAttempt(d, {
    applicationId: row.id, userId, jobId: row.job_id,
    stage: 'confirmation', reasonCode: 'not_received', diagnostics: null, confirmation: null, creditsCharged: 0,
  });
  return { application: serializeApplication(d.prepare('SELECT * FROM applications WHERE id=?').get(row.id)) };
}

/**
 * The applicant submitted the application themselves on the employer /
 * board site (e.g. the Dec 17 OpenAI role, submitted by hand while the
 * Jobfinda row sat under "Needs your attention" at 0 credits). Record
 * it as Submitted with the employer's confirmation, exactly as the
 * applicant reports it — without charging credits: Jobfinda did not
 * submit it, so there is nothing to charge, and charging here would
 * double-charge if the row is ever confirmed again. Exactly one
 * application_submitted email is sent, deduped by ref_id, since none
 * was sent for this row before.
 * Allowed only for rows that never submitted through Jobfinda
 * (in_review / needs_click / needs_account). A row awaiting
 * verification uses POST /applications/:id/verify instead, and an open
 * live session must finish first.
 */
async function markManualSubmitted(userId, applicationId, confirmationText) {
  const d = getDb();
  const row = d.prepare('SELECT * FROM applications WHERE id=? AND user_id=?').get(applicationId, userId);
  if (!row) throw Object.assign(new Error('application not found'), { status: 404 });
  if (row.status === 'submitted') throw Object.assign(new Error('already applied to this job'), { status: 409 });
  if (row.status === 'needs_verification') {
    throw Object.assign(new Error('This application is awaiting confirmation — use the “Did the employer receive it?” check instead.'), { status: 409 });
  }
  if (['needs_live', 'needs_captcha'].includes(row.status)) {
    throw Object.assign(new Error('Finish the open application in Job History first.'), { status: 409 });
  }
  if (!['in_review', 'needs_click', 'needs_account'].includes(row.status)) {
    throw Object.assign(new Error('Only an application that was never submitted can be marked as submitted by you.'), { status: 409 });
  }
  const claim = d.prepare('SELECT 1 FROM submission_claims WHERE user_id=? AND job_id=?').get(userId, row.job_id);
  if (claim) throw Object.assign(new Error('Another submission is pending verification.'), { status: 409 });
  const job = d.prepare('SELECT * FROM jobs WHERE id=?').get(row.job_id);
  const user = d.prepare('SELECT * FROM users WHERE id=?').get(userId);
  if (!job || !user) throw Object.assign(new Error('application not found'), { status: 404 });
  const text = String(confirmationText || '').trim().slice(0, 500) || 'Submitted on the employer site by the applicant';
  const submittedAt = nowIso();
  const confirmation = { text, attestedBy: 'user', at: submittedAt };
  let stored = {};
  try { stored = JSON.parse(row.packet_json || '{}'); } catch { stored = {}; }
  stored.confirmation = { ...confirmation };
  d.prepare(`UPDATE applications SET status='submitted', submitted_at=?, failure_reason=NULL, reason_code='manual_submitted',
    confirmation_json=?, packet_json=? WHERE id=?`)
    .run(submittedAt, JSON.stringify(confirmation), JSON.stringify(stored), row.id);
  recordAttempt(d, {
    applicationId: row.id, userId, jobId: row.job_id,
    stage: 'confirmation', reasonCode: 'manual_submitted', diagnostics: null,
    confirmation, creditsCharged: 0,
  });
  const t = TEMPLATES.applicationSubmitted(user.name, {
    title: job.title, company: job.company, location: job.location || 'Not listed',
    source: sourceLabel(job.source), url: job.url, submittedAt: formatWhen(new Date(submittedAt)),
    creditsUsed: 0, balance: user.credits, applicationsUrl: `${publicBase()}/dashboard/history`,
  });
  await sendEmail({
    userId: user.id, to: user.email, subject: t.subject, text: t.text, html: t.html,
    kind: 'application_submitted', refId: row.id,
  });
  notify(d, user.id, 'application_submitted', `Application submitted: ${job.title}`, `${job.title} at ${job.company} — submitted by you on the employer site.`);
  return { application: serializeApplication(d.prepare('SELECT * FROM applications WHERE id=?').get(row.id)) };
}

async function settleLiveSession(session, result) {
  const d = getDb();
  const row = d.prepare('SELECT * FROM applications WHERE id=? AND user_id=?').get(session.applicationId, session.userId);
  if (!row) return { confirmed: false, reason: result && result.reason };
  if (row.status === 'submitted') return { confirmed: true, confirmationText: result && result.confirmationText };
  if (result && result.confirmed) {
    const user = d.prepare('SELECT * FROM users WHERE id=?').get(session.userId);
    const job = d.prepare('SELECT * FROM jobs WHERE id=?').get(session.jobId || row.job_id);
    try {
      await confirmSubmitted(user, job, row, row.origin || 'manual', row.id);
    } catch (err) {
      const now = d.prepare('SELECT status FROM applications WHERE id=?').get(row.id);
      if (now && now.status === 'submitted') return { confirmed: true, confirmationText: result.confirmationText };
      const reason = `Ready — needs your click. ${err && err.message ? err.message : 'The application could not be recorded.'} Your answers are below; the company site can't receive them automatically.`;
      d.prepare(`UPDATE applications SET status='needs_click', failure_reason=? WHERE id=? AND status!='submitted'`).run(reason, row.id);
      return { confirmed: false, reason };
    }
    let stored = {};
    try { stored = JSON.parse((d.prepare('SELECT packet_json FROM applications WHERE id=?').get(row.id) || {}).packet_json || '{}'); } catch { stored = {}; }
    stored.confirmation = {
      text: result.confirmationText || 'Application submitted',
      confirmationNumber: result.confirmationNumber || null,
      screenshotPath: result.screenshotPath || null,
      at: nowIso(),
    };
    d.prepare('UPDATE applications SET packet_json=?, confirmation_json=?, reason_code=? WHERE id=?')
      .run(JSON.stringify(stored), JSON.stringify(stored.confirmation), 'confirmed', row.id);
    return { confirmed: true, confirmationText: result.confirmationText };
  }
  const reason = (result && result.reason) || 'Ready — needs your click. Nothing was submitted and no credits were charged. Your answers are below; the company site can\'t receive them automatically.';
  d.prepare(`UPDATE applications SET status='needs_click', failure_reason=? WHERE id=? AND status IN ('needs_captcha','needs_live','in_review','needs_click')`).run(reason, row.id);
  return { confirmed: false, reason };
}

// Only send to explicitly approved employer addresses, never arbitrary scraped mailboxes.
async function submitViaChannel(job, user, existing) {
  const to = String(job.apply_email || '').trim().toLowerCase();
  const allowed = (process.env.APPLICATION_EMAIL_ALLOWLIST || '').toLowerCase().split(',').map(x => x.trim());
  const hold = { ok: false, error: 'Ready — needs your click. Use the original posting. No credits charged.' };
  if (job.apply_type !== 'email' || !allowed.includes(to) || !/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(to)) return hold;
  const packet = JSON.parse(existing?.packet_json || '{}');
  const mail = require('./email');
  const transport = mail.getTransporter();
  if (!packet.resumeTailored?.trim() || !packet.coverLetter?.trim() || !transport || !user.email) return hold;
  const pdf = await require('./resume').resumeToPdfBuffer(packet.resumeTailored, user.name);
  try {
    const info = await transport.sendMail({
      from: mail.mailFrom(), to, replyTo: user.email,
      subject: ('Application for ' + job.title + ' — ' + user.name).replace(/[\r\n]/g, ' '),
      text: packet.coverLetter,
      attachments: [{ filename: 'Resume.pdf', content: pdf, contentType: 'application/pdf' }],
    });
    if (info.messageId && info.accepted?.some(addr => addr.toLowerCase() === to)) {
      return { ok: true, confirmation: { text: 'Accepted by mail server for ' + to, messageId: info.messageId } };
    }
  } catch { /* Ambiguous delivery must never trigger an automatic resend. */ }
  return { ok: false, error: 'Email delivery unconfirmed. Verify receipt before retrying. No credits charged.' };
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

function historyReview(row, job) {
  const { readAts, autoSubmitEnabled } = require('./ats/submit');
  return require('./history').reviewState(row, autoSubmitEnabled() && readAts(job)?.canAutoSubmit);
}

function listJobHistory(userId, { limit = 50, offset = 0 } = {}) {
  const rows = getDb().prepare(
    `SELECT a.*, j.title AS job_title, j.company AS job_company, j.source AS job_source, j.url AS job_url, j.raw_json AS job_raw
     FROM applications a JOIN jobs j ON j.id = a.job_id
     WHERE a.user_id=? ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?`).all(userId, limit, offset);
  const serialized = rows.map((r) => {
    // The posting link is the board URL when the job was routed to an
    // ATS form; the raw row URL is the ATS form itself for scan-time
    // ATS jobs, so prefer the stored board URL when one exists.
    let listingUrl = null;
    try { listingUrl = JSON.parse(r.job_raw || '{}').listingUrl || null; } catch { listingUrl = null; }
    const app = serializeApplication(r);
    // Older board drafts can contain a resolved form and an earlier board snapshot.
    // Only reconcile when the saved form and current job still agree.
    if (app.status === 'in_review' && app.packet?.job && app.packet.canAutoSubmit === true) {
      const { readAts, autoSubmitEnabled } = require('./ats/submit');
      const ats = readAts({source:r.job_source,raw_json:r.job_raw,url:r.job_url});
      if (ats?.canAutoSubmit && ats.applyUrl && ats.applyUrl === app.packet.applyUrl &&
          ats.atsType === app.packet.atsType) {
        Object.assign(app.packet.job, {canAutoSubmit:true, autoSubmitEnabled:autoSubmitEnabled(),
          applyUrl:ats.applyUrl, atsType:ats.atsType});
      }
    }
    return { ...app, reviewState: historyReview(r, {source:r.job_source,raw_json:r.job_raw}), job: { title: r.job_title, company: r.job_company, source: r.job_source, url: listingUrl || r.job_url } };
  });
  // Same posting re-scanned under a new job id must not appear twice.
  return require('./history').dedupeHistoryRows(serialized);
}

const liveSessions = require('./ats/live');
liveSessions.setSettleHook(settleLiveSession);

module.exports = { historyReview, STEPS, buildCoverLetter, buildPacket, prepareApplication, prepareApplicationAsync, submitApplication, submitWithBoardLogin, submitViaBoardLogin, getApplication, listJobHistory, serializeApplication, submitViaChannel, settleLiveSession, verifyApplication, markManualSubmitted, recordAttempt, clearExpiredClaims };


