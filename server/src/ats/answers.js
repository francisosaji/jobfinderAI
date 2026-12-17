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
  return !['sponsorship', 'work_authorization'].includes(key) || /^(yes|no)$/i.test(value.trim());
}

function saveAnswer(userId, key, answer) {
  const k = String(key || '').trim().slice(0, 120);
  const v = String(answer || '').trim().slice(0, 4000);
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
  takePendingAnswer, looksLikeNewRequest,
};
