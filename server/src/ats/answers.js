'use strict';
/**
 * Per-user application answers. This is the profile section the agent reads
 * when a form asks something the resume does not already answer.
 * Legal and eligibility answers are stored only after the user says them.
 */
const { getDb, nowIso } = require('../db');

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
  // Screening answers with a shape of their own: office days is a
  // whole number of days a week (0–7); a start date is a real calendar
  // date (YYYY-MM-DD), never a number of days of notice.
  if (key === 'office_days_per_week' && !/^[0-7]$/.test(value.trim())) return false;
  if (key === 'start_date') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (!m) return false;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return false;
  }
  return !['sponsorship', 'work_authorization'].includes(key) || /^(yes|no)$/i.test(value.trim());
}

function screeningError(key, value) {
  if (key === 'office_days_per_week' && !/^[0-7]$/.test(String(value || '').trim())) {
    return 'Office days per week must be a whole number from 0 to 7.';
  }
  if (key === 'start_date' && !validAnswer(key, value)) {
    return 'Start date must be a real date, for example 2026-12-28.';
  }
  return null;
}

function saveAnswer(userId, key, answer) {
  const k = String(key || '').trim().slice(0, 120);
  const v = String(answer || '').trim().slice(0, 4000);
  const specific = screeningError(k, v);
  if (specific) throw Object.assign(new Error(specific), { status: 400 });
  if (!validAnswer(k, v)) throw Object.assign(new Error('Please provide a valid screening answer.'), { status: 400 });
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
  takePendingAnswer, looksLikeNewRequest, listFlaggedAnswers, validateProfileEntries, screeningError,
};
