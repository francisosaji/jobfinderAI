'use strict';
/**
 * Jobfinda AI — application attempt audit trail (Phase 2).
 *
 * One row in `application_attempts` per submit/prepare attempt. Steps are
 * recorded only when the stage actually completed, failed, or was skipped —
 * never from a timer. The bulk-run item's step/step_index mirrors the
 * latest real step; this table is the durable record behind it.
 *
 * A step is { key, label, index, status, at, reasonCode? } where status is
 * 'completed' | 'failed' | 'skipped'. The fake 650 ms loop that used to
 * check steps off before any work happened is gone.
 */
const { getDb, uid, nowIso } = require('./db');

const STEP_DEFS = [
  { key: 'read_posting', label: 'Reading the posting', index: 0 },
  { key: 'tailor', label: 'Tailoring your resume to this', index: 1 },
  { key: 'cover_letter', label: 'Writing your cover letter', index: 2 },
  { key: 'map_fields', label: 'Mapping your answers to the form', index: 3 },
  { key: 'fill', label: 'Filling in your application fields', index: 4 },
  { key: 'submit', label: 'Submitting application', index: 5 },
  { key: 'confirm', label: 'Submitted', index: 6 },
];

const STEP_BY_KEY = Object.fromEntries(STEP_DEFS.map((s) => [s.key, s]));

/** Live-step index the bulk-run UI shows for a given attempt step key. */
const LIVE_STEP_INDEX = {
  read_posting: 0, tailor: 1, cover_letter: 2, map_fields: 3, fill: 4, submit: 5, confirm: 5,
};
const LIVE_STEP_LABEL = {
  read_posting: 'Reading the posting',
  tailor: 'Tailoring your resume to this',
  cover_letter: 'Writing your cover letter',
  map_fields: 'Filling in your application fields',
  fill: 'Filling in your application fields',
  submit: 'Submitting application',
  confirm: 'Submitting application',
};

function parseSteps(row) {
  if (!row) return null;
  let steps = [];
  try { steps = JSON.parse(row.steps_json || '[]'); } catch { steps = []; }
  let diagnostics = null;
  try { diagnostics = row.diagnostics_json ? JSON.parse(row.diagnostics_json) : null; } catch { diagnostics = null; }
  let confirmation = null;
  try { confirmation = row.confirmation_json ? JSON.parse(row.confirmation_json) : null; } catch { confirmation = null; }
  return {
    id: row.id, applicationId: row.application_id, userId: row.user_id, jobId: row.job_id,
    kind: row.kind, stage: row.stage, step: row.step, stepIndex: row.step_index,
    steps, outcome: row.outcome, reasonCode: row.reason_code,
    diagnostics, confirmation, creditsCharged: row.credits_charged,
    startedAt: row.started_at, endedAt: row.ended_at,
  };
}

function startAttempt({ userId, jobId, applicationId, kind = 'submit' }) {
  const d = getDb();
  const id = uid('att_');
  const startedAt = nowIso();
  d.prepare(`INSERT INTO application_attempts
    (id, application_id, user_id, job_id, kind, stage, step, step_index, steps_json, credits_charged, started_at)
    VALUES (?,?,?,?,?,'started','',-1,'[]',0,?)`)
    .run(id, applicationId || null, userId || null, jobId || null, kind, startedAt);
  if (applicationId) {
    d.prepare(`UPDATE applications SET attempt_count = COALESCE(attempt_count,0) + 1, last_attempt_at=? WHERE id=?`)
      .run(startedAt, applicationId);
  }
  return id;
}

function recordStep(attemptId, { key, status, reasonCode }) {
  if (!attemptId) return null;
  const d = getDb();
  const row = d.prepare('SELECT * FROM application_attempts WHERE id=?').get(attemptId);
  if (!row) return null;
  const def = STEP_BY_KEY[key] || { key, label: key, index: (row.step_index ?? -1) + 1 };
  let steps = [];
  try { steps = JSON.parse(row.steps_json || '[]'); } catch { steps = []; }
  const entry = { key: def.key, label: def.label, index: def.index, status, at: nowIso() };
  if (reasonCode) entry.reasonCode = reasonCode;
  steps = steps.filter((s) => s.key !== def.key);
  steps.push(entry);
  steps.sort((a, b) => a.index - b.index);
  d.prepare(`UPDATE application_attempts SET stage=?, step=?, step_index=?, steps_json=?, ended_at=? WHERE id=?`)
    .run(def.key, def.label, def.index, JSON.stringify(steps), nowIso(), attemptId);
  return entry;
}

/** Record several steps at once (e.g. telemetry derived from a browser result). */
function recordSteps(attemptId, steps) {
  if (!attemptId) return;
  for (const step of steps || []) recordStep(attemptId, step);
}

function finishAttempt(attemptId, { outcome, reasonCode, diagnostics, confirmation, creditsCharged } = {}) {
  if (!attemptId) return;
  const d = getDb();
  d.prepare(`UPDATE application_attempts SET outcome=?, reason_code=?, diagnostics_json=?, confirmation_json=?, credits_charged=?, ended_at=? WHERE id=?`)
    .run(
      outcome || null, reasonCode || null,
      diagnostics ? JSON.stringify(diagnostics) : null,
      confirmation ? JSON.stringify(confirmation) : null,
      creditsCharged || 0, nowIso(), attemptId,
    );
}

/** One-shot attempt row (verify, board-login retry, live settle) — no live steps. */
function recordAttempt({ userId, jobId, applicationId, kind = 'submit', outcome, reasonCode, diagnostics, confirmation, creditsCharged, steps = [] }) {
  const id = startAttempt({ userId, jobId, applicationId, kind });
  recordSteps(id, steps);
  finishAttempt(id, { outcome, reasonCode, diagnostics, confirmation, creditsCharged });
  return id;
}

function listAttempts(applicationId) {
  if (!applicationId) return [];
  return getDb().prepare('SELECT * FROM application_attempts WHERE application_id=? ORDER BY started_at ASC, id ASC')
    .all(applicationId).map(parseSteps);
}

function latestAttempt(applicationId) {
  const rows = listAttempts(applicationId);
  return rows.length ? rows[rows.length - 1] : null;
}

module.exports = {
  STEP_DEFS, STEP_BY_KEY, LIVE_STEP_INDEX, LIVE_STEP_LABEL,
  startAttempt, recordStep, recordSteps, finishAttempt, recordAttempt,
  listAttempts, latestAttempt, parseSteps,
};
