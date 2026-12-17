'use strict';
/**
 * Jobfinda AI — live application flow.
 * Steps (in order): Reading the posting -> Tailoring your resume ->
 * Writing your cover letter -> Filling in your application fields ->
 * Review your application packet -> submit.
 *
 * Submit rules (Phase 2 status machine, audit §4.1):
 * - company / ATS / email-apply postings: submitted automatically after review.
 * - board postings (LinkedIn, Indeed, ...): the applicant's own board account
 *   is required, so the result is `needs_click` with
 *   reason_code='board_login_required' — never a fake submission, and
 *   `needs_account` is retired as a status.
 * - `submitted` is entered only by confirmSubmitted(), only with an employer
 *   confirmation. A click with no receipt is `needs_verification` (blocks
 *   any retry, no charge); a failure before any click is `failed` (safe to
 *   retry). `needs_verification` is resolved only by verifyApplication(),
 *   where the user attests what the employer told them — never by a retry.
 * - Dedupe: never apply to the same job twice (UNIQUE(user_id, job_id)).
 * - Credits: 5 per application, deducted only on a confirmed submission;
 *   balance < 5 blocks applying. needs_click / needs_verification charge nothing.
 * - Exactly one email per submitted job.
 */
const { getDb, uid, nowIso, withTransaction } = require('./db');
const { COST_PER_APPLICATION, deductCredits } = require('./credits');
const { sendEmail, notify, TEMPLATES, publicBase, formatWhen } = require('./email');
const { assertEmailVerified } = require('./auth');
const { serializeJob } = require('./jobs');
const { isAtsJob, resolveAtsSubmission, attachAtsToPacket } = require('./ats/submit');
const { startAttempt, recordStep, recordSteps, finishAttempt, recordAttempt, listAttempts } = require('./attempts');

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
  return {
    resumeId: resume?.id || null,
    steps: STEPS,
    job: serializeJob(job),
    applicant: { name: profile?.name || null, email: null },
    resumeTailored: resume?.text_content ? require('./resume').tailorResumeText(resume.text_content, job, profile, '') : '',
    coverLetter: buildCoverLetter(profile || {}, job, resume?.text_content),
    fields: {
      fullName: profile?.name || '',
      location: require('./ats/answers').answersMap(userId, job.id).location || '',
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
  const packet = row.packet_json ? JSON.parse(row.packet_json) : null;
  const diagnostics = (packet && packet.atsDiagnostics) || null;
  let storedConfirmation = null;
  try { storedConfirmation = row.confirmation_json ? JSON.parse(row.confirmation_json) : null; } catch { storedConfirmation = null; }
  const confirmation = storedConfirmation || (packet && packet.confirmation) || null;
  const reasonCode = row.reason_code || (diagnostics && diagnostics.reason) || null;
  return {
    id: row.id, userId: row.user_id, jobId: row.job_id, status: row.status,
    stage: row.stage || null,
    archived: !!row.archived_at,
    awaitingReceipt: liveSessions.awaitingReceipt(row.user_id, row.id),
    origin: row.origin, creditsCharged: row.credits_charged,
    coverLetter: row.cover_letter, submittedAt: row.submitted_at,
    failureReason: row.failure_reason, createdAt: row.created_at,
    resumeId: (packet && packet.resumeId) || row.tailored_resume_id || null,
    // Phase 2: the single status machine (§4.1). reasonCode is the
    // machine-readable gate; confirmation is the employer receipt.
    // Clients read these, not failure_reason substrings.
    reasonCode,
    diagnostics,
    confirmation,
    hasConfirmation: !!confirmation,
    confirmationJson: confirmation,
    attemptCount: row.attempt_count ?? 0,
    lastAttemptAt: row.last_attempt_at || null,
    atsType: row.ats_type || (packet && packet.atsType) || null,
    applyUrl: row.apply_url || (packet && packet.applyUrl) || null,
    unknownQuestions: (packet && packet.unknownQuestions) || [],
    packet,
  };
}

/** The statuses that may never be retried automatically. */
const NO_RETRY_STATUSES = ['submitted', 'needs_verification'];

/** Write the machine-readable columns alongside a status change. */
function setApplicationStatus(d, appId, { status, reasonCode, atsType, applyUrl, confirmation, failureReason }) {
  const sets = [];
  const vals = [];
  if (status !== undefined) { sets.push('status=?'); vals.push(status); }
  if (reasonCode !== undefined) { sets.push('reason_code=?'); vals.push(reasonCode || null); }
  if (atsType !== undefined) { sets.push('ats_type=?'); vals.push(atsType || null); }
  if (applyUrl !== undefined) { sets.push('apply_url=?'); vals.push(applyUrl || null); }
  if (confirmation !== undefined) { sets.push('confirmation_json=?'); vals.push(confirmation ? JSON.stringify(confirmation) : null); }
  if (failureReason !== undefined) { sets.push('failure_reason=?'); vals.push(failureReason || null); }
  if (!sets.length) return;
  d.prepare(`UPDATE applications SET ${sets.join(', ')} WHERE id=?`).run(...vals, appId);
}

/** Delete expired submission claims. Called on boot and every 5 minutes. */
function cleanupExpiredClaims() {
  const d = getDb();
  const info = d.prepare('DELETE FROM submission_claims WHERE expires_at < ?').run(nowIso());
  return info.changes || 0;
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
  if (existing && existing.status === 'needs_verification') throw Object.assign(new Error('Check with the employer first — a click may already have submitted this application. Use "Check with employer" in Job History.'), { status: 409 });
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
    d.prepare(`UPDATE applications SET status='in_review', failure_reason=NULL, reason_code=NULL, packet_json=?, cover_letter=?, origin=? WHERE id=?`)
      .run(JSON.stringify(packet), packet.coverLetter, origin, appId);
  } else {
    d.prepare(`INSERT INTO applications (id, user_id, job_id, status, origin, packet_json, cover_letter)
               VALUES (?,?,?,?,?,?,?)`).run(appId, userId, jobId, 'in_review', origin, JSON.stringify(packet), packet.coverLetter);
  }
  return { application: serializeApplication(d.prepare('SELECT * FROM applications WHERE id=?').get(appId)), packet };
}

/** Prepare the packet, then attach ATS questions and mapped answers when the posting is on a company board.
 * Records real step telemetry: read/tailor/cover are completed by
 * buildPacket (they actually ran); map_fields completes only when the
 * questions loaded and mapped, fails on unmapped_required, and is
 * skipped for non-ATS postings (there is no form to map). Nothing is
 * recorded from a timer. */
async function prepareApplicationAsync(userId, jobId, origin = 'manual') {
  const prepared = prepareApplication(userId, jobId, origin);
  const attemptId = startAttempt({ userId, jobId, applicationId: prepared.application.id, kind: 'prepare' });
  // buildPacket already ran these three stages synchronously.
  recordStep(attemptId, { key: 'read_posting', status: 'completed' });
  recordStep(attemptId, { key: 'tailor', status: 'completed' });
  recordStep(attemptId, { key: 'cover_letter', status: 'completed' });
  const extra = await attachAtsToPacket(userId, prepared);
  if (!extra) {
    recordStep(attemptId, { key: 'map_fields', status: 'skipped' });
    finishAttempt(attemptId, { outcome: 'prepared' });
    return { ...prepared, attemptId, steps: listAttempts(prepared.application.id).at(-1)?.steps || [] };
  }
  const diag = extra.packet && extra.packet.atsDiagnostics;
  const unmapped = (extra.unknownQuestions || []).length;
  recordStep(attemptId, {
    key: 'map_fields',
    status: unmapped ? 'failed' : 'completed',
    reasonCode: unmapped ? 'unmapped_required' : undefined,
  });
  finishAttempt(attemptId, { outcome: 'prepared', reasonCode: diag && diag.reason, diagnostics: diag });
  const d = getDb();
  d.prepare('UPDATE applications SET packet_json=?, cover_letter=? WHERE id=?')
    .run(JSON.stringify(extra.packet), extra.packet.coverLetter || prepared.packet.coverLetter, prepared.application.id);
  const application = serializeApplication(d.prepare('SELECT * FROM applications WHERE id=?').get(prepared.application.id));
  return { application, packet: extra.packet, unknownQuestions: extra.unknownQuestions || [], attemptId, steps: listAttempts(application.id).at(-1)?.steps || [] };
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
 * Board postings -> status 'needs_click' with reason_code
 * 'board_login_required', no charge, no submission email.
 * Company/ATS/email -> status 'submitted', 5 credits, exactly one email.
 * Unverified accounts are rejected before anything is submitted.
 */
async function submitApplication(userId, jobId, { reviewFirst = false } = {}) {
  const db = getDb();
  // Serialize outbound work per (user, job). The claim expires after
  // 15 minutes, so a crash between insert and delete can never block
  // the user forever — expired claims are swept on boot and every 5 min.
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
  const job = d.prepare('SELECT * FROM jobs WHERE id=?').get(jobId);
  if (!job) throw Object.assign(new Error('job not found'), { status: 404 });
  const existing = getApplication(userId, jobId);
  if (existing && existing.status === 'submitted') throw Object.assign(new Error('already applied to this job'), { status: 409 });
  if (existing && NO_RETRY_STATUSES.includes(existing.status) && existing.status !== 'submitted') throw Object.assign(new Error('Check with the employer first — a click may already have submitted this application. Use "Check with employer" in Job History.'), { status: 409 });
  if (existing && ['needs_live','needs_captcha'].includes(existing.status)) throw Object.assign(new Error('Finish the open application in Job History.'), {status:409});
  const user = d.prepare('SELECT * FROM users WHERE id=?').get(userId);
  if (!user) throw Object.assign(new Error('user not found'), { status: 404 });
  assertEmailVerified(userId, 'apply');
  if (user.status !== 'active') throw Object.assign(new Error('Account unavailable'), { status: 403 });
  if (user.credits < COST_PER_APPLICATION) throw Object.assign(new Error('not enough credits'), { status: 402 });

  let raw = {};
  try { raw = JSON.parse(job.raw_json || '{}'); } catch { /* ignore */ }

  if (reviewFirst && !isAtsJob(job)) throw Object.assign(new Error('Browser review unavailable for this posting.'), { status: 409 });
  let atsConfirmation = null;
  let atsPacket = null;
  let applicationId = existing ? existing.id : null;
  if (!applicationId) applicationId = uid('app_');
  const attemptId = startAttempt({ userId, jobId, applicationId, kind: 'submit' });
  const finish = (outcome, reasonCode, diagnostics, confirmation, creditsCharged) => {
    finishAttempt(attemptId, { outcome, reasonCode, diagnostics, confirmation, creditsCharged });
  };
  if (isAtsJob(job)) {
    const outcome = await resolveAtsSubmission({ userId, user, job, existing, applicationId, reviewFirst });
    if (outcome && outcome.action === 'blocked') {
      finish('blocked', outcome.diagnostics && outcome.diagnostics.reason, outcome.diagnostics);
      throw Object.assign(new Error(outcome.reason), { status: 402 });
    }
    if (!outcome || outcome.action !== 'submitted') {
      if (outcome && outcome.telemetry) recordSteps(attemptId, outcome.telemetry.steps);
      return holdAtsApplication(userId, job, existing, outcome || {
        action: 'needs_click',
        reason: 'Ready — needs your click. Nothing was submitted and no credits were charged.',
        packet: null,
      }, applicationId, attemptId);
    }
    if (outcome.telemetry) recordSteps(attemptId, outcome.telemetry.steps);
    atsConfirmation = outcome.confirmation || null;
    atsPacket = outcome.packet || null;
  }

  const userSubmits = !isAtsJob(job) && (job.apply_type === 'board' || raw.submitMode === 'user');
  if (userSubmits) {
    // Use the applicationId the submit attempt was started with, so
    // the attempt row links to this application row.
    const appId = existing ? existing.id : applicationId;
    const boardName = ({ linkedin: 'LinkedIn', indeed: 'Indeed', ziprecruiter: 'ZipRecruiter', glassdoor: 'Glassdoor', monster: 'Monster', simplyhired: 'SimplyHired', snagajob: 'Snagajob', careerbuilder: 'CareerBuilder', dice: 'Dice', usajobs: 'USAJOBS' })[String(job.source || '').toLowerCase()] || job.source;
    const reason = raw.submitMode === 'user'
      ? `Your packet for ${job.title} at ${job.company} is ready. Jobfinda does not submit this posting for you — open it and apply there yourself. Nothing was sent, and no credits were charged.`
      : `This posting is on ${boardName}. ${boardName} does not allow an agent to apply for you, so Jobfinda prepared your packet and will not ask for your ${boardName} password. Open the posting and submit it yourself. Nothing was sent, and no credits were charged.`;
    const diagnostics = { stage: 'submit', reason: 'board_login_required', counts: {} };
    recordSteps(attemptId, [
      { key: 'map_fields', status: 'completed' },
      { key: 'fill', status: 'skipped' },
      { key: 'submit', status: 'skipped' },
      { key: 'confirm', status: 'skipped' },
    ]);
    if (existing) {
      d.prepare(`UPDATE applications SET status='needs_click', reason_code='board_login_required', failure_reason=? WHERE id=?`).run(reason, appId);
    } else {
      d.prepare(`INSERT INTO applications (id, user_id, job_id, status, origin, failure_reason, reason_code) VALUES (?,?,?,'needs_click','manual',?,'board_login_required')`)
        .run(appId, userId, jobId, reason);
    }
    finish('needs_click', 'board_login_required', diagnostics);
    return { application: serializeApplication(d.prepare('SELECT * FROM applications WHERE id=?').get(appId)), needsAccount: true, needsClick: true, explanation: reason, reasonCode: 'board_login_required', diagnostics };
  }

  // Company/email channel, or a Greenhouse/Lever/Ashby submit that already
  // confirmed in the browser. confirmSubmitted charges 5 credits and sends
  // one deduped confirmation email. needs_click never reaches this.
  if (!isAtsJob(job)) {
    const sent = await module.exports.submitViaChannel(job, user, existing);
    if (!sent?.ok || !sent.confirmation) {
      recordSteps(attemptId, [
        { key: 'fill', status: 'skipped' },
        { key: 'submit', status: 'skipped' },
        { key: 'confirm', status: 'failed', reasonCode: 'not_confirmed' },
      ]);
      return holdAtsApplication(userId, job, existing, {
        action: 'needs_click', reason: sent?.error || 'Ready — needs your click. No submission confirmation received.',
        diagnostics: { stage: 'submit', reason: 'email_unconfirmed', counts: {} },
      }, applicationId, attemptId);
    }
    atsConfirmation = sent.confirmation;
    recordSteps(attemptId, [
      { key: 'fill', status: 'completed' },
      { key: 'submit', status: 'completed' },
      { key: 'confirm', status: 'completed' },
    ]);
  }
  const result = await confirmSubmitted(user, job, existing, existing ? existing.origin : 'manual', applicationId);
  if (atsConfirmation || atsPacket) {
    const appId = result.application.id;
    let stored = {};
    try { stored = JSON.parse((d.prepare('SELECT packet_json FROM applications WHERE id=?').get(appId) || {}).packet_json || '{}'); } catch { stored = {}; }
    const merged = { ...stored, ...(atsPacket || {}) };
    if (atsConfirmation) merged.confirmation = { ...atsConfirmation, at: nowIso() };
    d.prepare('UPDATE applications SET packet_json=? WHERE id=?').run(JSON.stringify(merged), appId);
    if (atsConfirmation) {
      setApplicationStatus(d, appId, {
        confirmation: { ...atsConfirmation, at: nowIso() },
        atsType: atsPacket && atsPacket.atsType,
        applyUrl: atsPacket && atsPacket.applyUrl,
      });
    }
    result.application = serializeApplication(d.prepare('SELECT * FROM applications WHERE id=?').get(appId));
  }
  finish('submitted', 'confirmed', atsPacket && atsPacket.atsDiagnostics, atsConfirmation, COST_PER_APPLICATION);
  return result;
}

function holdStatus(outcome) {
  // Diagnostics may live on the outcome itself or inside
  // outcome.packet.atsDiagnostics (where resolveAtsSubmission puts them).
  const diag = (outcome && outcome.diagnostics)
    || (outcome && outcome.packet && outcome.packet.atsDiagnostics) || {};
  const reason = diag.reason || null;
  if (outcome && outcome.action === 'ask') return 'needs_answers';
  if (outcome && outcome.action === 'needs_live') return outcome.liveKind === 'captcha' ? 'needs_captcha' : 'needs_live';
  // A click may have happened but no receipt was seen: block any retry.
  if (diag.stage === 'confirmation' && reason === 'not_confirmed') return 'needs_verification';
  // Provably no click happened (submit button missing, or the submit
  // itself errored): safe to retry.
  if (['submit_button_missing', 'submit_failed', 'browser_error'].includes(reason)) return 'failed';
  return 'needs_click';
}

function holdAtsApplication(userId, job, existing, outcome, applicationId, attemptId) {
  const d = getDb();
  const status = holdStatus(outcome);
  const reason = outcome.reason || 'Ready — needs your click. Nothing was submitted and no credits were charged.';
  const packet = outcome.packet ? { ...outcome.packet } : null;
  if (packet && outcome.action === 'needs_live') packet.liveKind = outcome.liveKind || 'review';
  const appId = (existing && existing.id) || applicationId || uid('app_');
  const diagnostics = outcome.diagnostics || (packet && packet.atsDiagnostics) || null;
  const reasonCode = (diagnostics && diagnostics.reason) || null;
  const atsType = (packet && packet.atsType) || null;
  const applyUrl = (packet && packet.applyUrl) || null;
  if (existing) {
    d.prepare(`UPDATE applications SET status=?, failure_reason=?, packet_json=COALESCE(?, packet_json), credits_charged=0, reason_code=?, ats_type=?, apply_url=? WHERE id=?`)
      .run(status, reason, packet ? JSON.stringify(packet) : null, reasonCode, atsType, applyUrl, appId);
  } else {
    d.prepare(`INSERT INTO applications (id, user_id, job_id, status, origin, failure_reason, packet_json, credits_charged, reason_code, ats_type, apply_url)
      VALUES (?,?,?,?, 'manual', ?, ?, 0, ?, ?, ?)`)
      .run(appId, userId, job.id, status, reason, packet ? JSON.stringify(packet) : null, reasonCode, atsType, applyUrl);
  }
  if (attemptId) {
    finishAttempt(attemptId, { outcome: status, reasonCode, diagnostics, creditsCharged: 0 });
  }
  return {
    application: serializeApplication(d.prepare('SELECT * FROM applications WHERE id=?').get(appId)),
    needsAccount: false,
    needsClick: status === 'needs_click',
    needsLive: status === 'needs_captcha' || status === 'needs_live',
    needsCaptcha: status === 'needs_captcha',
    needsAnswers: outcome.action === 'ask',
    needsVerification: status === 'needs_verification',
    explanation: reason,
    reasonCode,
    diagnostics,
    questions: outcome.questions || [],
  };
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
      screenshotPath: result.screenshotPath || null,
      at: nowIso(),
    };
    d.prepare('UPDATE applications SET packet_json=? WHERE id=?').run(JSON.stringify(stored), row.id);
    setApplicationStatus(d, row.id, { confirmation: stored.confirmation });
    recordAttempt({
      userId: session.userId, jobId: row.job_id, applicationId: row.id, kind: 'live',
      outcome: 'submitted', reasonCode: 'confirmed',
      confirmation: stored.confirmation, creditsCharged: COST_PER_APPLICATION,
    });
    return { confirmed: true, confirmationText: result.confirmationText };
  }
  const reason = (result && result.reason) || 'Ready — needs your click. Nothing was submitted and no credits were charged. Your answers are below; the company site can\'t receive them automatically.';
  // The live confirm path returns the pending notice when the submit
  // button was clicked but no receipt appeared: the submission may
  // have happened, so this becomes needs_verification (no retry, no
  // charge) instead of a plain needs_click.
  const mayHaveClicked = /clicked Submit but have not confirmed|Check for an existing receipt/i.test(reason);
  const status = mayHaveClicked ? 'needs_verification' : 'needs_click';
  const reasonCode = mayHaveClicked ? 'not_confirmed' : null;
  d.prepare(`UPDATE applications SET status=?, failure_reason=?, reason_code=? WHERE id=? AND status IN ('needs_captcha','needs_live','in_review','needs_click','needs_verification')`).run(status, reason, reasonCode, row.id);
  recordAttempt({
    userId: session.userId, jobId: row.job_id, applicationId: row.id, kind: 'live',
    outcome: status, reasonCode,
    diagnostics: { stage: 'confirmation', reason: reasonCode || 'live_closed', counts: {} },
  });
  return { confirmed: false, reason, needsVerification: mayHaveClicked };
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
 * Retry a board job with the user's saved board login.
 * Runs the packet preparation, then attempts the board submission.
 * On success (adapter confirms) it records submitted + 5 credits + one
 * email, exactly like a company submission. On failure it leaves the
 * application as needs_click with reason_code='board_login_required' —
 * never submitted, and needs_account is retired as a status.
 */
async function submitWithBoardLogin(userId, jobId) {
  const { getBoardLogin } = require('./boardLogins');
  const d = getDb();
  const job = d.prepare('SELECT * FROM jobs WHERE id=?').get(jobId);
  if (!job) throw Object.assign(new Error('job not found'), { status: 404 });
  if (job.apply_type !== 'board') return submitApplication(userId, jobId);
  const existingBefore = getApplication(userId, jobId);
  if (existingBefore && existingBefore.status === 'submitted') throw Object.assign(new Error('already applied to this job'), { status: 409 });
  if (existingBefore && existingBefore.status === 'needs_verification') throw Object.assign(new Error('Check with the employer first — a click may already have submitted this application.'), { status: 409 });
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
  const appId = existing ? existing.id : uid('app_');
  if (existing) {
    d.prepare(`UPDATE applications SET status='needs_click', reason_code='board_login_required', failure_reason=? WHERE id=?`).run(reason, existing.id);
  } else {
    d.prepare(`INSERT INTO applications (id, user_id, job_id, status, origin, failure_reason, reason_code) VALUES (?,?,?,'needs_click','manual',?,'board_login_required')`)
      .run(appId, userId, jobId, reason);
  }
  recordAttempt({
    userId, jobId, applicationId: appId, kind: 'board_login',
    outcome: 'needs_click', reasonCode: 'board_login_required',
    diagnostics: { stage: 'submit', reason: 'board_login_required', counts: {} },
  });
  return { application: serializeApplication(d.prepare('SELECT * FROM applications WHERE user_id=? AND job_id=?').get(userId, jobId)), needsAccount: true, needsClick: true, needsInteractive: !!attempt.needsInteractive, explanation: reason, reasonCode: 'board_login_required', loginSaved: true };
}

/**
 * POST /applications/:id/verify — reconcile a needs_verification row.
 * The user checked with the employer and reports what they found.
 *
 * received=true  -> submitted, with a user-attested confirmation
 *                   (text + at + attestedBy). NO charge change: credits
 *                   were never deducted for this attempt, and
 *                   confirmSubmitted() / deductCredits() is NOT called.
 *                   No application_submitted email is sent either.
 * received=false -> failed (provably not received; safe to retry).
 *
 * Only the owning user (or an admin) may call it, and only from
 * needs_verification. Every other status is a 409.
 */
function verifyApplication(userId, applicationId, { received, confirmationText, isAdmin = false } = {}) {
  const d = getDb();
  const row = d.prepare('SELECT * FROM applications WHERE id=?').get(applicationId);
  if (!row) throw Object.assign(new Error('application not found'), { status: 404 });
  if (row.user_id !== userId && !isAdmin) throw Object.assign(new Error('forbidden'), { status: 403 });
  if (typeof received !== 'boolean') throw Object.assign(new Error('received must be true or false'), { status: 400 });
  if (row.status !== 'needs_verification') {
    throw Object.assign(new Error('Only an application awaiting verification can be verified.'), { status: 409 });
  }
  const at = nowIso();
  if (received) {
    const confirmation = {
      text: (typeof confirmationText === 'string' && confirmationText.trim())
        ? confirmationText.trim().slice(0, 500)
        : 'Confirmed by the applicant with the employer',
      at, attestedBy: 'user',
    };
    let stored = {};
    try { stored = JSON.parse(row.packet_json || '{}'); } catch { stored = {}; }
    stored.confirmation = confirmation;
    d.prepare(`UPDATE applications SET status='submitted', submitted_at=?, packet_json=?, confirmation_json=?, failure_reason=NULL WHERE id=?`)
      .run(at, JSON.stringify(stored), JSON.stringify(confirmation), applicationId);
    recordAttempt({
      userId: row.user_id, jobId: row.job_id, applicationId, kind: 'verify',
      outcome: 'submitted', reasonCode: 'user_attested', confirmation, creditsCharged: 0,
    });
  } else {
    const reason = 'Checked with the employer — the application was not received. Safe to retry.';
    d.prepare(`UPDATE applications SET status='failed', failure_reason=?, reason_code='not_confirmed' WHERE id=?`)
      .run(reason, applicationId);
    recordAttempt({
      userId: row.user_id, jobId: row.job_id, applicationId, kind: 'verify',
      outcome: 'failed', reasonCode: 'not_confirmed',
      diagnostics: { stage: 'confirmation', reason: 'not_confirmed', counts: {} },
    });
  }
  return { application: serializeApplication(d.prepare('SELECT * FROM applications WHERE id=?').get(applicationId)) };
}

/** Single application with its full attempt audit trail (audit §4.7). */
function getApplicationDetail(userId, applicationId, { isAdmin = false } = {}) {
  const d = getDb();
  const row = d.prepare('SELECT * FROM applications WHERE id=?').get(applicationId);
  if (!row) throw Object.assign(new Error('application not found'), { status: 404 });
  if (row.user_id !== userId && !isAdmin) throw Object.assign(new Error('forbidden'), { status: 403 });
  const application = serializeApplication(row);
  const job = d.prepare('SELECT * FROM jobs WHERE id=?').get(row.job_id);
  return {
    application,
    attempts: listAttempts(applicationId),
    unknownQuestions: application.unknownQuestions,
    atsDiagnostics: application.diagnostics,
    packet: application.packet,
    job: job ? serializeJob(job) : null,
  };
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
  const serialized = rows.map((r) => ({ ...serializeApplication(r), attempts: listAttempts(r.id), reviewState: historyReview(r, {source:r.job_source,raw_json:r.job_raw}), job: { title: r.job_title, company: r.job_company, source: r.job_source, url: r.job_url } }));
  // Same posting re-scanned under a new job id must not appear twice.
  return require('./history').dedupeHistoryRows(serialized);
}

const liveSessions = require('./ats/live');
liveSessions.setSettleHook(settleLiveSession);

module.exports = { historyReview, STEPS, buildCoverLetter, buildPacket, prepareApplication, prepareApplicationAsync, submitApplication, submitWithBoardLogin, submitViaBoardLogin, getApplication, getApplicationDetail, verifyApplication, listJobHistory, serializeApplication, submitViaChannel, settleLiveSession, cleanupExpiredClaims, NO_RETRY_STATUSES };


