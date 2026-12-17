'use strict';
/**
 * Per-user application answers. This is the profile section the agent reads
 * when a form asks something the resume does not already answer.
 * Legal and eligibility answers are stored only after the user says them.
 */
const { getDb, nowIso } = require('../db');

/**
 * Phrases that belong to a consent/agreement answer, never to a contact
 * field. Dec 15, 2026: "Yes - I consent to receiving text messages" was
 * stored as the phone number and "I agree to these expectations" as the
 * city, because consent replies were saved under whatever question was
 * pending. Any value matching these phrases is quarantined, never
 * auto-filled into an employer form, and surfaced as "needs correction".
 */
const CONSENT_TEXT = /(i\s+consent|consent\s+to|i\s+agree|agree\s+to|these\s+expectations|terms\s+and\s+conditions|opt[\s-]?in)/i;

function isConsentText(value) {
  return CONSENT_TEXT.test(String(value || '').trim());
}

/** E.164-ish: optional leading +, 7–15 digits, no letters, no consent text. */
function isValidPhone(value) {
  const v = String(value || '').trim();
  if (!v || isConsentText(v) || /[a-z]/i.test(v)) return false;
  const digits = v.replace(/[^\d]/g, '');
  if (digits.length < 7 || digits.length > 15) return false;
  return /^\+?[\d\s().-]+$/.test(v);
}

/** A location is free text with at least one letter — never consent text. */
function isValidLocation(value) {
  const v = String(value || '').trim();
  if (!v || isConsentText(v) || !/[a-z]/i.test(v)) return false;
  return true;
}

function isValidEmail(value) {
  return /^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(String(value || '').trim());
}

/** Returns a human reason when a stored answer is corrupt, else null. */
function needsCorrection(key, value) {
  if (key === 'phone' && !isValidPhone(value)) {
    return isConsentText(value)
      ? 'This holds a consent reply, not a phone number.'
      : 'Enter a phone number with country code, e.g. +1 317 389 3134.';
  }
  if (key === 'location' && !isValidLocation(value)) {
    return isConsentText(value)
      ? 'This holds an agreement reply, not a city.'
      : 'Enter a city and region, e.g. Indianapolis, IN.';
  }
  return null;
}

/** Stored phone/location rows that fail validation — quarantined, never used.
 * Reads the raw rows, NOT listAnswers: listAnswers filters out invalid
 * contact values (PR #33), which would hide exactly the rows quarantine
 * exists to surface. */
function quarantinedAnswers(userId) {
  if (!userId) return [];
  const rows = getDb().prepare(
    'SELECT question_key AS key, answer, updated_at AS updatedAt FROM application_answers WHERE user_id=? ORDER BY question_key'
  ).all(userId);
  return rows
    .filter((row) => ['phone', 'location'].includes(row.key))
    .map((row) => ({ ...row, reason: needsCorrection(row.key, row.answer) }))
    .filter((row) => row.reason);
}

/**
 * Keys the profile is allowed to store. Anything else must arrive as a
 * scoped employer question (`q:<slug>`) or it is rejected — the Settings
 * and Jobs forms used to accept any key, which is how consent text landed
 * in the phone/location fields.
 */
const ANSWER_KEYS = new Set([
  'first_name', 'last_name', 'full_name', 'preferred_name', 'email', 'phone',
  'location', 'linkedin', 'website', 'resume', 'cover_letter',
  'work_authorization', 'sponsorship', 'prior_employment', 'relocation',
  'salary_expectation', 'notice_period', 'how_heard',
  'eeo_gender', 'eeo_race', 'eeo_veteran', 'eeo_disability',
  // Reusable screening preferences (PR #30) — formats enforced in routes.
  'reuse_salary_usd', 'reuse_years', 'reuse_notice', 'reuse_education',
  'reuse_certifications', 'reuse_us_citizen', 'reuse_us_authorized',
  'reuse_us_sponsor', 'reuse_relocate', 'reuse_ethnicity', 'reuse_gender',
  // Education/employment history as JSON (PR #35) — validated below.
  'education_entries', 'employment_entries',
  // Consent flags (PR #35) — 'Yes' only; never free text, never a contact value.
  'consent_text_messages', 'consent_expectations',
]);

function baseKey(key) {
  const k = String(key || '').trim();
  // Scoped keys are `job/<jobId>/<key>`; validate the key inside.
  const scoped = k.match(/^job\/[^/]+\/(.+)$/);
  return scoped ? scoped[1] : k;
}

function isAllowedKey(key) {
  const k = baseKey(key);
  return ANSWER_KEYS.has(k) || k.startsWith('q:');
}

function listAnswers(userId) {
  if (!userId) return [];
  return getDb().prepare(
    'SELECT question_key AS key, answer, updated_at AS updatedAt FROM application_answers WHERE user_id=? ORDER BY question_key'
  ).all(userId).filter(row => require("./contact").validContact(row.key, row.answer));
}

// Rows the read filter above hides: consent / signature text that an
// older client stored under a contact key (e.g. "Yes - I consent to
// receiving text messages" in phone, "I agree to these expectations" in
// city). They are never reused, but the user must see them and be able
// to clear them — otherwise Settings silently shows a blank field while
// the bad row still sits in the database.
function listFlaggedAnswers(userId) {
  if (!userId) return [];
  const rows = getDb().prepare(
    'SELECT question_key AS key, answer FROM application_answers WHERE user_id=? ORDER BY question_key'
  ).all(userId);
  return rows
    .filter(row => !require('./contact').validContact(row.key, row.answer))
    .map(row => ({
      key: row.key,
      answer: String(row.answer || '').slice(0, 200),
      reason: row.key === 'phone'
        ? 'not a phone number'
        : row.key === 'location'
          ? 'not a city or region'
          : 'not valid for this field',
    }));
}

// Structured education / employment history, stored as JSON under the
// application-answers keys `education_entries` / `employment_entries`.
// Dates are YYYY-MM (month inputs) or YYYY. Returns an error string, or
// null when the value is fine. The keys never match a form field
// (see ats/mapFields), so the JSON is never pasted into an employer form.
const DATE_RE = /^\d{4}(-\d{2})?$/;
function validateHistoryEntries(key, value) {
  let entries;
  try { entries = JSON.parse(String(value || '')); } catch { return `${key} is not valid saved data.`; }
  if (!Array.isArray(entries)) return `${key} must be a list.`;
  const max = key === 'education_entries' ? 10 : 15;
  if (entries.length > max) return `Keep ${key === 'education_entries' ? 'education' : 'employment'} to ${max} entries.`;
  const textFields = key === 'education_entries'
    ? ['school', 'degree', 'field']
    : ['employer', 'title'];
  for (const [i, e] of entries.entries()) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) return `Entry ${i + 1} is not valid.`;
    for (const f of textFields) {
      if (e[f] != null && (typeof e[f] !== 'string' || e[f].length > 200)) return `Entry ${i + 1}: keep ${f} under 200 characters.`;
    }
    for (const f of ['start', 'end']) {
      if (e[f] != null && e[f] !== '' && (typeof e[f] !== 'string' || !DATE_RE.test(e[f]))) return `Entry ${i + 1}: use a year or year-month for ${f}.`;
    }
    if (e.start && e.end && !e.current && e.end < e.start) return `Entry ${i + 1}: the end date is before the start date.`;
    if (e.current != null && typeof e.current !== 'boolean') return `Entry ${i + 1}: "current" must be yes or no.`;
  }
  return null;
}

function validateProfileEntries(entries) {
  for (const key of ['education_entries', 'employment_entries']) {
    if (key in (entries || {}) && String(entries[key] || '').trim()) {
      const err = validateHistoryEntries(key, entries[key]);
      if (err) return err;
    }
  }
  return null;
}

function scopedKey(key, jobId) {
  return jobId && (key.startsWith('q:') || key === 'prior_employment') ? 'job/' + jobId + '/' + key : key;
}

function answersMap(userId, jobId) {
  const map = {};
  for (const row of listAnswers(userId)) {
    // Ignore malformed legacy replies, including commands captured by older clients.
    const prefix = 'job/' + jobId + '/';
    if (row.key.startsWith('job/') && !row.key.startsWith(prefix)) continue;
    if (jobId && scopedKey(row.key, jobId) !== row.key) continue;
    const key = row.key.startsWith(prefix) ? row.key.slice(prefix.length) : row.key;
    if (validAnswer(key, row.answer)) map[key] = row.answer;
  }
  return map;
}

function verificationOnly(key) {
  return /(?:^|[^a-z])(?:otp|captcha|recaptcha|password|passcode|verification[ _-]*code|security[ _-]*code|one[ _-]*time[ _-]*(?:password|code)|2fa)(?:$|[^a-z])/i.test(key);
}

function validAnswer(key, value) {
  if (verificationOnly(key) || !require('./contact').validContact(key, value)) return false;
  if (!value || /^(how are my applications doing|what should i do next|find me fresh jobs|apply all jobs|tailor my resume|upload my resume)\??$/i.test(value.trim())) return false;
  const k = baseKey(key);
  if (!isAllowedKey(key)) return false;
  if (k === 'education_entries' || k === 'employment_entries') return validateHistoryEntries(k, value) === null;
  if (k === 'consent_text_messages' || k === 'consent_expectations') return /^(yes|no)$/i.test(value.trim());
  // Typed validation: a consent reply or free text must never be stored
  // as a phone number or a city again (Dec 15, 2026 corruption).
  if (k === 'phone') return isValidPhone(value);
  if (k === 'location') return isValidLocation(value);
  if (k === 'email') return isValidEmail(value);
  if (k === 'linkedin' || k === 'website') return !isConsentText(value) && /^(https?:\/\/)?[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(value.trim());
  return !['sponsorship', 'work_authorization'].includes(k) || /^(yes|no)$/i.test(value.trim());
}

/** Field-specific 400 message so the client can show it next to the field. */
function validationError(key, value) {
  const k = baseKey(key);
  if (!isAllowedKey(key)) return { status: 400, field: k, message: `“${k}” is not a recognised application field.` };
  if (k === 'education_entries' || k === 'employment_entries') {
    const herr = validateHistoryEntries(k, value);
    if (herr) return { status: 400, field: k, message: herr };
  }
  const reason = needsCorrection(k, value);
  if (reason) return { status: 400, field: k, message: reason };
  if (k === 'email') return { status: 400, field: k, message: 'Enter a valid email address.' };
  if (['sponsorship', 'work_authorization'].includes(k)) return { status: 400, field: k, message: 'Answer Yes or No.' };
  return { status: 400, field: k, message: 'Please provide a valid screening answer.' };
}

function saveAnswer(userId, key, answer) {
  const k = String(key || '').trim().slice(0, 120);
  const v = String(answer || '').trim().slice(0, 4000);
  if (!validAnswer(k, v)) {
    const err = validationError(k, v);
    throw Object.assign(new Error(err.message), { status: err.status, field: err.field });
  }
  if (!userId || !k || !v) throw Object.assign(new Error('question and answer are required'), { status: 400 });
  getDb().prepare(`INSERT INTO application_answers (user_id, question_key, answer, updated_at)
    VALUES (?,?,?,?)
    ON CONFLICT(user_id, question_key) DO UPDATE SET answer=excluded.answer, updated_at=excluded.updated_at`)
    .run(userId, k, v, nowIso());
  return { key: k, answer: v };
}

function saveAnswers(userId, entries, jobId) {
  const saved = [];
  for (const [key, answer] of Object.entries(entries || {})) {
    if (answer == null || String(answer).trim() === '') continue;
    saved.push(saveAnswer(userId, scopedKey(key, jobId), answer));
  }
  return saved;
}

function isAnswerableQuestion(q) {
  if (!q || !q.key || verificationOnly(q.key) || verificationOnly(q.label)) return false;
  if (q.key === 'resume' || q.type === 'file') return false;
  return true;
}

/** Every paused question needs a non-empty answer. Blank answers are not stored. */
function requireAnswers(questions, provided) {
  const list = (questions || []).filter(isAnswerableQuestion);
  if (!list.length) throw Object.assign(new Error('this application is not waiting for answers'), { status: 400 });
  if (!provided || typeof provided !== 'object' || Array.isArray(provided)) {
    throw Object.assign(new Error('answer is required'), { status: 400 });
  }
  const entries = {};
  for (const q of list) {
    const value = provided[q.key] == null ? '' : String(provided[q.key]).trim();
    if (!value) throw Object.assign(new Error('answer is required'), { status: 400 });
    entries[q.key] = value;
    if (q.key === 'work_authorization' && require('./mapFields').preferenceKey(q.label) === 'reuse_us_authorized') {
      entries['q:us_authorization_reply'] = value;
    }
  }
  return entries;
}

function looksLikeNewRequest(message) {
  return /\b(find|search|show|list|jobs?|apply|prepare|tailor|status|credits?|remote|hybrid)\b/i.test(message || '');
}

function takePendingAnswer(state, message) {
  const pending = state && state.pendingAts;
  if (!pending || !Array.isArray(pending.questions) || !pending.questions.length) return null;
  const text = String(message || '').trim();
  if (!/^(?:yes|no|answer:\s*\S.*)$/i.test(text)) return null;
  const q = pending.questions[pending.index || 0];
  if (!q || !validAnswer(q.key, text.replace(/^answer:\s*/i, ''))) return null;
  return q;
}

module.exports = {
  scopedKey, listAnswers, answersMap, saveAnswer, saveAnswers, requireAnswers, isAnswerableQuestion,
  takePendingAnswer, looksLikeNewRequest, listFlaggedAnswers, validateProfileEntries,
  validAnswer,
  isConsentText, isValidPhone, isValidLocation, isValidEmail, needsCorrection,
  quarantinedAnswers, isAllowedKey, ANSWER_KEYS, validationError,
};
