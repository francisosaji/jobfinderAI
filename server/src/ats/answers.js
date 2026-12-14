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
  ).all(userId);
}

function answersMap(userId) {
  const map = {};
  for (const row of listAnswers(userId)) map[row.key] = row.answer;
  return map;
}

function saveAnswer(userId, key, answer) {
  const k = String(key || '').trim().slice(0, 120);
  const v = String(answer || '').trim().slice(0, 4000);
  if (!userId || !k || !v) throw Object.assign(new Error('question and answer are required'), { status: 400 });
  getDb().prepare(`INSERT INTO application_answers (user_id, question_key, answer, updated_at)
    VALUES (?,?,?,?)
    ON CONFLICT(user_id, question_key) DO UPDATE SET answer=excluded.answer, updated_at=excluded.updated_at`)
    .run(userId, k, v, nowIso());
  return { key: k, answer: v };
}

function saveAnswers(userId, entries) {
  const saved = [];
  for (const [key, answer] of Object.entries(entries || {})) {
    if (answer == null || String(answer).trim() === '') continue;
    saved.push(saveAnswer(userId, key, answer));
  }
  return saved;
}

function isAnswerableQuestion(q) {
  if (!q || !q.key) return false;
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
  if (!text || looksLikeNewRequest(text)) return null;
  const q = pending.questions[pending.index || 0];
  if (!q) return null;
  return q;
}

module.exports = {
  listAnswers, answersMap, saveAnswer, saveAnswers, requireAnswers, isAnswerableQuestion,
  takePendingAnswer, looksLikeNewRequest,
};
