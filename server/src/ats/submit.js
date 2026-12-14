'use strict';
/**
 * Decide how an ATS job is submitted.
 * Greenhouse, Lever, and Ashby can use the hosted form when ATS_AUTOSUBMIT=true.
 * Workday and any blocked or unreadable step become "ready — needs your click".
 * Credits are not decided here; the caller charges only after action "submitted".
 */
const { getDb } = require('../db');
const { answersMap } = require('./answers');
const { loadQuestions } = require('./forms');
const { mapFields } = require('./mapFields');
const { tailorResumeText } = require('../resume');
const browser = require('./browser');

let browserSubmitter = null;

function autoSubmitEnabled() {
  return String(process.env.ATS_AUTOSUBMIT || '').toLowerCase() === 'true';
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
  const resume = userId ? getDb().prepare('SELECT * FROM resumes WHERE user_id=? AND storage_path IS NOT NULL ORDER BY created_at DESC LIMIT 1').get(userId) : null;
  const saved = userId ? answersMap(userId) : {};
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
      location: (profile && profile.location) || saved.location || '',
      linkedin: saved.linkedin || '',
      website: saved.website || '',
      coverLetter,
      resumePath: resume && resume.storage_path,
      resumeName: resume && resume.original_name,
      workAuthorization: saved.work_authorization || '',
      sponsorship: saved.sponsorship || '',
      eeo: {
        eeo_gender: saved.eeo_gender || '',
        eeo_race: saved.eeo_race || '',
        eeo_veteran: saved.eeo_veteran || '',
        eeo_disability: saved.eeo_disability || '',
      },
    },
    resumeTailored,
    coverLetter,
  };
}

function publicAnswers(mapped) {
  const fields = {};
  for (const a of mapped.answers) {
    fields[a.label] = a.filePath ? 'Resume file attached' : a.value;
  }
  return fields;
}

async function questionsFor(ats, packet) {
  if (packet && packet.atsFormReadable && Array.isArray(packet.atsQuestions)) {
    return { questions: packet.atsQuestions, unreadable: false };
  }
  if (ats.presetQuestions) return { questions: ats.presetQuestions, unreadable: false };
  const loaded = await loadQuestions(ats);
  if (loaded.unreadable && ats.canAutoSubmit && autoSubmitEnabled() && !browserSubmitter) {
    const discovered = await browser.readFormQuestions(ats.applyUrl);
    if (discovered && discovered.length) return { questions: discovered, unreadable: false };
  }
  return loaded;
}

function decideAtsOutcome({ atsType, enabled, browserResult, unknownRequired }) {
  if (unknownRequired && unknownRequired.length) {
    const first = unknownRequired[0];
    return {
      action: 'ask',
      questions: unknownRequired,
      reason: first.prompt || `I need your answer to “${first.label}”. I won’t guess on eligibility questions.`,
    };
  }
  const direct = atsType === 'greenhouse' || atsType === 'lever' || atsType === 'ashby';
  if (!direct || atsType === 'workday') {
    return {
      action: 'needs_click',
      reason: 'Ready — needs your click. Workday and other sites outside Greenhouse, Lever, and Ashby are not auto-submitted. Your packet and the apply link are saved. Nothing was sent, and no credits were charged.',
    };
  }
  if (!enabled) {
    return {
      action: 'needs_click',
      reason: 'Ready — needs your click. Direct submit is off on this server (ATS_AUTOSUBMIT). Your answers, resume, and cover letter are in the packet, with the apply link. Nothing was sent, and no credits were charged.',
    };
  }
  if (!browserResult || browserResult.browserUnavailable) {
    return {
      action: 'needs_click',
      reason: 'Ready — needs your click. The application browser is not available on the server, so nothing was submitted and no credits were charged.',
    };
  }
  if (browserResult.captcha) {
    return {
      action: 'needs_click',
      reason: 'Ready — needs your click. The company site showed a captcha, so nothing was submitted and no credits were charged.',
    };
  }
  if (browserResult.loginWall) {
    return {
      action: 'needs_click',
      reason: 'Ready — needs your click. The company site asked for a login. Jobfinda does not store passwords. Nothing was submitted and no credits were charged.',
    };
  }
  if (browserResult.robotsBlocked || browserResult.unrecognized || !browserResult.ok || !browserResult.confirmed) {
    return {
      action: 'needs_click',
      reason: 'Ready — needs your click. The form had a step the agent could not complete, so nothing was submitted and no credits were charged.',
    };
  }
  return {
    action: 'submitted',
    confirmation: {
      text: browserResult.confirmationText || 'Application submitted',
      screenshotPath: browserResult.screenshotPath || null,
    },
  };
}

async function planApplication(userId, job, packet) {
  const ats = readAts(job);
  if (!ats) return null;
  const built = applicantContext(userId, job, packet);
  const loaded = await questionsFor(ats, packet);
  const mapped = mapFields(loaded.questions, built.ctx);
  const fields = publicAnswers(mapped);
  const nextPacket = {
    ...(packet || {}),
    applyUrl: ats.applyUrl,
    atsType: ats.atsType,
    canAutoSubmit: !!ats.canAutoSubmit,
    atsQuestions: loaded.unreadable ? undefined : loaded.questions,
    atsFormReadable: !loaded.unreadable,
    unknownQuestions: mapped.unknownRequired,
    fields: { ...(packet && packet.fields), ...fields },
    coverLetter: built.coverLetter,
    resumeTailored: built.resumeTailored || (packet && packet.resumeTailored) || '',
  };
  let outcome;
  if (mapped.unknownRequired.length) {
    outcome = decideAtsOutcome({ atsType: ats.atsType, enabled: autoSubmitEnabled(), unknownRequired: mapped.unknownRequired });
  } else if (!ats.canAutoSubmit || ats.atsType === 'workday' || !autoSubmitEnabled()) {
    outcome = decideAtsOutcome({ atsType: ats.atsType === 'workday' ? 'workday' : ats.atsType, enabled: autoSubmitEnabled(), unknownRequired: [] });
  } else if (loaded.unreadable) {
    outcome = decideAtsOutcome({ atsType: ats.atsType, enabled: autoSubmitEnabled(), browserResult: { unrecognized: true }, unknownRequired: [] });
  } else {
    outcome = { action: 'ready_to_submit' };
  }
  return { ats, mapped, packet: nextPacket, outcome, coverLetter: built.coverLetter };
}

async function attachAtsToPacket(userId, prepared) {
  if (!prepared || !prepared.application) return null;
  const job = getDb().prepare('SELECT * FROM jobs WHERE id=?').get(prepared.application.jobId);
  const plan = await planApplication(userId, job, prepared.packet);
  if (!plan) return null;
  return { packet: plan.packet, unknownQuestions: plan.mapped.unknownRequired, atsType: plan.ats.atsType };
}

async function resolveAtsSubmission({ userId, user, job, existing }) {
  let packet = null;
  if (existing && existing.packet_json) {
    try { packet = JSON.parse(existing.packet_json); } catch { packet = null; }
  }
  const plan = await planApplication(userId, job, packet);
  if (!plan) return null;
  if (plan.outcome.action !== 'ready_to_submit') {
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
      applyUrl: plan.ats.applyUrl,
      answers: plan.mapped.answers,
      confirmationId: existing && existing.id,
    });
  } catch (err) {
    browserResult = { unrecognized: true, error: err && err.message };
  }
  if (browserResult && browserResult.unknownLabels && browserResult.unknownLabels.length) {
    const unknownRequired = browserResult.unknownLabels.map((label) => ({
      key: `q:${String(label).toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 80)}`,
      label,
      prompt: `I need your answer to “${label}”. I won’t guess on a question the form requires.`,
    }));
    const outcome = decideAtsOutcome({ atsType: plan.ats.atsType, enabled: true, unknownRequired });
    return { ...outcome, packet: { ...plan.packet, unknownQuestions: unknownRequired } };
  }
  const outcome = decideAtsOutcome({
    atsType: plan.ats.atsType,
    enabled: true,
    browserResult,
    unknownRequired: [],
  });
  return { ...outcome, packet: plan.packet };
}

module.exports = {
  autoSubmitEnabled, setBrowserSubmitter, readAts, isAtsJob, decideAtsOutcome,
  attachAtsToPacket, resolveAtsSubmission, planApplication,
};
