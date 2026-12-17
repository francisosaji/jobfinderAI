'use strict';
/**
 * Decide how an ATS job is submitted.
 * Greenhouse, Lever, and Ashby can use the hosted form when ATS_AUTOSUBMIT=true.
 * Workday and any blocked or unreadable step become "ready — needs your click".
 * Credits are not decided here; the caller charges only after action "submitted".
 */
const { getDb } = require('../db');
const { answersMap } = require('./answers');
const { loadQuestions } = require('./adapters');
const { mapFields } = require('./mapFields');
const { tailorResumeText } = require('../resume');
const browser = require('./browser');
const { logAts, makeAtsDiagnostics, diagnosticsFromBrowserResult } = require('./diagnostics');
const { ANSWERS_NOTE } = require('./live');

function needsClick(reason) {
  const text = String(reason || '');
  const full = text.includes(ANSWERS_NOTE) ? text : `${text} ${ANSWERS_NOTE}`;
  return { action: 'needs_click', reason: full };
}

function liveHoldReason(kind) {
  if (kind === 'applicant') return 'You control the browser. Check the employer form and complete missing fields. Choose Continue to submit only when ready.';
  if (kind === 'captcha') {
    return 'The form is filled and open below. Complete the captcha here and JobFinda will submit it. Credits are charged only after confirmation.';
  }
  if (kind === 'unmapped') {
    return 'The form is filled and open below. Finish the fields the agent could not complete, then choose Continue to submit. Credits are charged only after confirmation.';
  }
  return 'The form is filled and open below. Finish the remaining step here, then choose Continue to submit. Credits are charged only after confirmation.';
}

let browserSubmitter = null;

function autoSubmitEnabled() {
  return String(process.env.ATS_AUTOSUBMIT || '').toLowerCase() === 'true';
}

/**
 * The controlled staging test (docs/staging-auto-apply-test.md) must pass
 * before automatic submissions are allowed for real users. The operator
 * sets ATS_STAGING_VERIFIED=true only after that test passes on staging.
 * Until then, auto/smart schedules are refused with a clear message.
 */
function stagingVerified() {
  return String(process.env.ATS_STAGING_VERIFIED || '').toLowerCase() === 'true';
}

/** Chromium launch check, cached for ATS_SELFCHECK_TTL_MS (default 5 min). */
async function autosubmitReady() {
  return browser.checkBrowserReady();
}

function setBrowserSubmitter(fn) {
  browserSubmitter = typeof fn === 'function' ? fn : null;
}

function readAts(job) {
  if (!job) return null;
  let raw = {};
  try { raw = typeof job.raw_json === 'string' ? JSON.parse(job.raw_json || '{}') : (job.raw_json || {}); } catch { raw = {}; }
  let atsType = raw.atsType || null;
  if (!atsType && ['greenhouse', 'lever', 'ashby'].includes(String(job.source || ''))) atsType = job.source;
  if (!atsType) return null;
  const direct = atsType === 'greenhouse' || atsType === 'lever' || atsType === 'ashby';
  return {
    atsType,
    applyUrl: raw.applyUrl || job.url,
    atsJobId: raw.atsJobId || null,
    boardToken: raw.boardToken || null,
    canAutoSubmit: direct && raw.canAutoSubmit !== false,
    presetQuestions: Array.isArray(raw.atsQuestions) ? raw.atsQuestions : null,
  };
}

function isAtsJob(job) {
  return !!readAts(job);
}

function applicantContext(userId, job, packet) {
  const user = getDb().prepare('SELECT * FROM users WHERE id=?').get(userId);
  const profile = userId ? getDb().prepare('SELECT * FROM profiles WHERE user_id=? ORDER BY updated_at DESC LIMIT 1').get(userId) : null;
  const resume = userId ? getDb().prepare('SELECT * FROM resumes WHERE user_id=? AND storage_path IS NOT NULL AND tailored_label IS NULL AND (? IS NULL OR id=?) ORDER BY created_at DESC, rowid DESC LIMIT 1').get(userId, packet?.resumeId || null, packet?.resumeId || null) : null;
  const saved = userId ? answersMap(userId, job?.id) : {};
  let resumeTailored = (packet && packet.resumeTailored) || '';
  if (resume && job) {
    try {
      resumeTailored = tailorResumeText(resume.text_content || '', {
        title: job.title, company: job.company, description: job.description || '',
      }, profile, '') || resumeTailored;
    } catch { /* keep the packet text */ }
  }
  const coverLetter = (packet && packet.coverLetter) || '';
  return {
    ctx: {
      name: (user && user.name) || (packet && packet.applicant && packet.applicant.name) || '',
      email: (user && user.email) || '',
      phone: saved.phone || '',
      location: saved.location || '',
      linkedin: saved.linkedin || '',
      website: saved.website || '',
      coverLetter,
      resumePath: resume && resume.storage_path,
      resumeName: resume && resume.original_name,
      workAuthorization: saved.work_authorization || '',
      sponsorship: saved.sponsorship || '',
      priorEmployment: saved.prior_employment || '',
      // Reusable screening answers: a start date is a date, and office
      // days is a count — neither is a notice period.
      startDate: saved.start_date || '',
      officeDays: saved.office_days_per_week || '',
      savedAnswers: saved,
      eeo: {
        eeo_gender: saved.eeo_gender || '',
        eeo_race: saved.eeo_race || '',
        eeo_veteran: saved.eeo_veteran || '',
        eeo_disability: saved.eeo_disability || '',
      },
    },
    resumeTailored,
    coverLetter,
    resumeId: resume && resume.id,
  };
}

function publicAnswers(mapped) {
  const fields = {};
  for (const a of mapped.answers) {
    fields[a.label] = a.filePath ? 'Resume file attached' : a.value;
  }
  return fields;
}

function questionDiagnostics(questions, reason, stage, source) {
  const d = makeAtsDiagnostics({
    stage: stage || 'questions',
    reason,
    counts: { questions: (questions || []).length },
  });
  if (source) d.source = source;
  return d;
}

async function questionsFor(ats, packet, meta, options = {}) {
  const forceFresh = !!options.forceFreshQuestions;
  if (!forceFresh && packet && packet.atsFormReadable && Array.isArray(packet.atsQuestions)) {
    const questions = packet.atsQuestions;
    logAts('log', { ...meta, stage: 'questions', result: 'cached', counts: { questions: questions.length } });
    return { questions, unreadable: false, diagnostics: questionDiagnostics(questions, 'cached', undefined, 'cached') };
  }
  if (ats.presetQuestions) {
    const questions = ats.presetQuestions;
    logAts('log', { ...meta, stage: 'questions', result: 'preset', counts: { questions: questions.length } });
    return { questions, unreadable: false, diagnostics: questionDiagnostics(questions, 'preset', undefined, 'preset') };
  }
  const loaded = await loadQuestions(ats);
  if (!loaded.unreadable && loaded.questions && loaded.questions.length) {
    logAts('log', { ...meta, stage: 'questions', result: 'html', counts: { questions: loaded.questions.length } });
    return {
      questions: loaded.questions,
      unreadable: false,
      diagnostics: questionDiagnostics(loaded.questions, 'html', undefined, loaded.source || 'adapter'),
    };
  }
  // A live session restart must not trust a stale packet: the form may have
  // changed since the packet was prepared. If the fresh load failed, fall
  // back to the cached questions only as a last resort, flagged as stale.
  if (forceFresh && packet && packet.atsFormReadable && Array.isArray(packet.atsQuestions)) {
    const questions = packet.atsQuestions;
    logAts('error', { ...meta, stage: 'questions', result: 'cached_stale', counts: { questions: questions.length } });
    return { questions, unreadable: false, diagnostics: questionDiagnostics(questions, 'cached_stale', undefined, 'cached_stale') };
  }
  const canReadInBrowser = loaded.unreadable && ats.canAutoSubmit && autoSubmitEnabled() && !browserSubmitter;
  if (canReadInBrowser) {
    let discovered = null;
    try {
      discovered = await browser.readFormQuestions(ats.applyUrl, meta);
    } catch (err) {
      logAts('error', { ...meta, stage: 'questions', result: 'error', counts: { questions: 0 }, error: err });
      discovered = {
        questions: [],
        diagnostics: makeAtsDiagnostics({ stage: 'questions', reason: 'browser_error', counts: { questions: 0 }, error: err }),
      };
    }
    const questions = (discovered && Array.isArray(discovered.questions) && discovered.questions)
      || (Array.isArray(discovered) ? discovered : []);
    const diagnostics = { ...((discovered && discovered.diagnostics) || questionDiagnostics(questions, questions.length ? 'questions_found' : 'no_questions')), source: 'live_dom' };
    const captcha = !!(discovered && discovered.captcha) || (diagnostics && diagnostics.reason === 'captcha');
    if (questions.length) {
      return {
        questions,
        unreadable: false,
        captcha,
        loginWall: !!(discovered && discovered.loginWall),
        diagnostics,
      };
    }
    return {
      questions: [],
      unreadable: true,
      captcha,
      loginWall: !!(discovered && discovered.loginWall),
      robotsBlocked: !!(discovered && discovered.robotsBlocked),
      browserUnavailable: !!(discovered && discovered.browserUnavailable),
      diagnostics,
    };
  }
  const robots = loaded.reason === 'robots';
  const reason = robots ? 'robots_blocked' : 'no_questions';
  if (robots) logAts('error', { ...meta, stage: 'robots', result: 'blocked', reason: 'robots_blocked' });
  else {
    logAts('error', {
      ...meta, stage: 'questions', result: reason, counts: { questions: 0 }, error: loaded.reason,
    });
  }
  return {
    questions: [],
    unreadable: true,
    robotsBlocked: robots,
    diagnostics: makeAtsDiagnostics({
      stage: robots ? 'robots' : 'questions',
      reason,
      counts: { questions: 0 },
      error: !robots && loaded.reason ? loaded.reason : undefined,
    }),
  };
}

function decideAtsOutcome({ atsType, enabled, browserResult, unknownRequired }) {
  if (unknownRequired && unknownRequired.length) {
    const first = unknownRequired[0];
    return {
      action: 'ask',
      reason_code: 'unmapped_required',
      questions: unknownRequired,
      reason: first.prompt || `I need your answer to “${first.label}”. I won’t guess on eligibility questions.`,
    };
  }
  const direct = atsType === 'greenhouse' || atsType === 'lever' || atsType === 'ashby';
  if (!direct || atsType === 'workday') {
    return needsClick('Ready — needs your click. Workday and other sites outside Greenhouse, Lever, and Ashby are not auto-submitted. Your packet and the apply link are saved. Nothing was sent, and no credits were charged.');
  }
  if (!enabled) {
    return needsClick('Ready — needs your click. Automatic submit is turned off on this server. Your answers, resume, and cover letter are in the packet, with the apply link. Nothing was sent, and no credits were charged.');
  }
  if (browserResult && browserResult.live) {
    const kind = browserResult.liveKind || 'review';
    return { action: 'needs_live', reason_code: 'live_' + kind, liveKind: kind, reason: liveHoldReason(kind) };
  }
  // The click may have happened but no receipt was seen. This is NOT a
  // submission and must never be retried automatically: the employer may
  // already have the application. The user checks with the employer and
  // confirms via POST /applications/:id/verify.
  if (browserResult && browserResult.mayHaveSubmitted) {
    return {
      action: 'needs_verification',
      reason_code: 'not_confirmed',
      reason: 'The form may have been submitted, but the employer did not show a confirmation. Check your email or the employer portal before doing anything else — do not submit again. No credits were charged.',
    };
  }
  if (!browserResult || browserResult.browserUnavailable) {
    return needsClick('Ready — needs your click. The application browser is not available on the server, so nothing was submitted and no credits were charged.');
  }
  if (browserResult.captcha) {
    return needsClick('Ready — needs your click. The company site showed a captcha, so nothing was submitted and no credits were charged.');
  }
  if (browserResult.loginWall) {
    return needsClick('Ready — needs your click. The company site asked for a login. Jobfinda does not store passwords. Nothing was submitted and no credits were charged.');
  }
  if (browserResult.robotsBlocked || browserResult.unrecognized || !browserResult.ok || !browserResult.confirmed) {
    return needsClick('Ready — needs your click. The form had a step the agent could not complete, so nothing was submitted and no credits were charged.');
  }
  return {
    action: 'submitted',
    reason_code: 'confirmed',
    confirmation: {
      text: browserResult.confirmationText || 'Application submitted',
      confirmationNumber: browserResult.confirmationNumber || null,
      screenshotPath: browserResult.screenshotPath || null,
    },
  };
}

function logMeta(applicationId, ats) {
  return { applicationId: applicationId || null, atsType: ats && ats.atsType };
}

async function planApplication(userId, job, packet, meta, options = {}) {
  const ats = readAts(job);
  if (!ats) return null;
  const applicationId = (meta && meta.applicationId) || null;
  const trace = { ...logMeta(applicationId, ats), userId };
  const built = applicantContext(userId, job, packet);
  const loaded = await questionsFor(ats, packet, trace, options);
  const mapped = mapFields(loaded.questions, built.ctx);
  const fields = publicAnswers(mapped);
  const questionCount = (loaded.questions || []).length;
  const unmapped = mapped.unknownRequired.length;
  if (unmapped) {
    logAts('error', {
      ...trace, stage: 'mapping', result: 'unmapped_required', reason: 'unmapped_required',
      counts: { questions: questionCount, requiredUnmapped: unmapped },
    });
  } else {
    logAts('log', {
      ...trace, stage: 'mapping', result: 'ok', counts: { questions: questionCount, requiredUnmapped: 0 },
    });
  }
  let diagnostics = loaded.diagnostics;
  let outcome;
  if (unmapped) {
    diagnostics = makeAtsDiagnostics({
      stage: 'mapping', reason: 'unmapped_required',
      counts: { questions: questionCount, requiredUnmapped: unmapped },
    });
    if (loaded.captcha) diagnostics.captcha = true;
    logAts('error', { ...trace, stage: 'submit', result: 'not_clicked', reason: 'unmapped_required' });
    outcome = decideAtsOutcome({
      atsType: ats.atsType, enabled: autoSubmitEnabled(), unknownRequired: mapped.unknownRequired,
    });
  } else if (!ats.canAutoSubmit || ats.atsType === 'workday' || !autoSubmitEnabled()) {
    const enabled = autoSubmitEnabled();
    const direct = ats.atsType === 'greenhouse' || ats.atsType === 'lever' || ats.atsType === 'ashby';
    const reason = direct && ats.canAutoSubmit && ats.atsType !== 'workday' && !enabled ? 'autosubmit_off' : 'not_auto_submit';
    diagnostics = makeAtsDiagnostics({
      stage: 'submit', reason, counts: { questions: questionCount, requiredUnmapped: 0 },
    });
    logAts('error', { ...trace, stage: 'submit', result: 'not_clicked', reason });
    outcome = decideAtsOutcome({
      atsType: ats.atsType === 'workday' ? 'workday' : ats.atsType,
      enabled,
      unknownRequired: [],
    });
  } else if (loaded.loginWall) {
    diagnostics = loaded.diagnostics || makeAtsDiagnostics({ stage: 'submit', reason: 'login_wall' });
    logAts('error', { ...trace, stage: 'submit', result: 'not_clicked', reason: 'login_wall' });
    outcome = decideAtsOutcome({
      atsType: ats.atsType, enabled: true, browserResult: { loginWall: true }, unknownRequired: [],
    });
  } else if (loaded.browserUnavailable) {
    diagnostics = loaded.diagnostics || makeAtsDiagnostics({ stage: 'browser_launch', reason: 'browser_unavailable' });
    outcome = decideAtsOutcome({
      atsType: ats.atsType, enabled: true, browserResult: { browserUnavailable: true }, unknownRequired: [],
    });
  } else if (loaded.robotsBlocked) {
    diagnostics = loaded.diagnostics || makeAtsDiagnostics({ stage: 'robots', reason: 'robots_blocked' });
    outcome = decideAtsOutcome({
      atsType: ats.atsType, enabled: true, browserResult: { robotsBlocked: true }, unknownRequired: [],
    });
  } else if (loaded.captcha || loaded.unreadable) {
    diagnostics = loaded.diagnostics || makeAtsDiagnostics({
      stage: loaded.captcha ? 'captcha' : 'questions',
      reason: loaded.captcha ? 'captcha' : 'no_questions',
      counts: { questions: questionCount },
    });
    outcome = { action: 'ready_to_submit' };
  } else {
    diagnostics = makeAtsDiagnostics({
      stage: 'questions', reason: 'ready', counts: { questions: questionCount, requiredUnmapped: 0 },
    });
    outcome = { action: 'ready_to_submit' };
  }
  const nextPacket = {
    ...(packet || {}),
    applyUrl: ats.applyUrl,
    atsType: ats.atsType,
    canAutoSubmit: !!ats.canAutoSubmit,
    atsQuestions: loaded.unreadable ? undefined : loaded.questions,
    atsFormReadable: !loaded.unreadable,
    unknownQuestions: mapped.unknownRequired,
    atsDiagnostics: diagnostics,
    fields: { ...(packet && packet.fields), ...fields },
    coverLetter: built.coverLetter,
    resumeTailored: built.resumeTailored || (packet && packet.resumeTailored) || '',
    resumeId: built.resumeId || (packet && packet.resumeId) || null,
  };
  return { ats, mapped, packet: nextPacket, outcome, coverLetter: built.coverLetter };
}

async function attachAtsToPacket(userId, prepared) {
  if (!prepared || !prepared.application) return null;
  const job = getDb().prepare('SELECT * FROM jobs WHERE id=?').get(prepared.application.jobId);
  const plan = await planApplication(userId, job, prepared.packet, { applicationId: prepared.application.id });
  if (!plan) return null;
  return { packet: plan.packet, unknownQuestions: plan.mapped.unknownRequired, atsType: plan.ats.atsType };
}

async function resolveAtsSubmission({ userId, user, job, existing, applicationId, reviewFirst = false }) {
  let packet = null;
  if (existing && existing.packet_json) {
    try { packet = JSON.parse(existing.packet_json); } catch { packet = null; }
  }
  const appId = applicationId || (existing && existing.id) || null;
  // A review-first (live) submission re-reads the form from the employer
  // instead of trusting the packet's cached question list, so a live
  // session never starts from stale questions.
  const plan = await planApplication(userId, job, packet, { applicationId: appId }, { forceFreshQuestions: !!reviewFirst });
  if (!plan) return null;
  const manualQuestions = reviewFirst && plan.outcome.action === 'ask' && plan.ats.canAutoSubmit && autoSubmitEnabled();
  if (!manualQuestions && plan.outcome.action !== 'ready_to_submit') {
    return { ...plan.outcome, packet: plan.packet };
  }
  if (!user || user.credits < 5) {
    return {
      action: 'blocked',
      reason: 'not enough credits — you need 5 credits per application',
      packet: plan.packet,
    };
  }
  const submitter = browserSubmitter || browser.submitHostedForm;
  let browserResult;
  try {
    browserResult = await submitter({
      reviewFirst,
      applyUrl: plan.ats.applyUrl,
      answers: await Promise.all(plan.mapped.answers.map(async answer => {
        if (!answer.filePath) return answer;
        // Prefer the applicant's original resume file (keeps formatting).
        // The regenerated PDF is only a fallback when the original is
        // missing or is a legacy .doc the employer form cannot take.
        if (typeof answer.filePath === 'string') {
          const ext = String(answer.filePath).toLowerCase();
          if ((ext.endsWith('.pdf') || ext.endsWith('.docx')) && require('fs').existsSync(answer.filePath)) return answer;
        }
        if (!plan.packet.resumeTailored?.trim()) return answer;
        const buffer = await require('../resume').resumeToPdfBuffer(plan.packet.resumeTailored, user.name);
        return { ...answer, filePath: { name: 'Resume.pdf', mimeType: 'application/pdf', buffer } };
      })),
      confirmationId: appId,
      applicationId: appId,
      atsType: plan.ats.atsType,
      userId,
      jobId: job.id,
    });
  } catch (err) {
    browserResult = {
      unrecognized: true,
      error: err && err.message,
      diagnostics: makeAtsDiagnostics({ stage: 'submit', reason: 'submit_failed', error: err }),
    };
  }
  const diagnostics = diagnosticsFromBrowserResult(browserResult);
  if (!browserResult || !browserResult.diagnostics) {
    logAts(browserResult && browserResult.confirmed ? 'log' : 'error', {
      applicationId: appId,
      atsType: plan.ats.atsType,
      stage: diagnostics.stage,
      result: diagnostics.reason,
      reason: diagnostics.reason,
      counts: diagnostics.counts,
      error: diagnostics.error,
    });
  }
  if (browserResult && browserResult.unknownLabels && browserResult.unknownLabels.length) {
    const unknownRequired = browserResult.unknownLabels.map((label) => ({
      key: `q:${String(label).toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 80)}`,
      label,
      prompt: `I need your answer to “${label}”. I won’t guess on a question the form requires.`,
    }));
    const outcome = decideAtsOutcome({ atsType: plan.ats.atsType, enabled: true, unknownRequired });
    return {
      ...outcome,
      packet: { ...plan.packet, unknownQuestions: unknownRequired, atsDiagnostics: diagnostics },
    };
  }
  const outcome = decideAtsOutcome({
    atsType: plan.ats.atsType,
    enabled: true,
    browserResult,
    unknownRequired: [],
  });
  return { ...outcome, packet: { ...plan.packet, atsDiagnostics: diagnostics } };
}

module.exports = {
  autoSubmitEnabled, autosubmitReady, stagingVerified, setBrowserSubmitter, readAts, isAtsJob, decideAtsOutcome,
  attachAtsToPacket, resolveAtsSubmission, planApplication,
  makeAtsDiagnostics, diagnosticsFromBrowserResult,
};
