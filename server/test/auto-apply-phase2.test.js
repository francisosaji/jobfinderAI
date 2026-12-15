'use strict';
/**
 * Phase 2 tests for the auto-apply engine fix (audit §4.1, §4.2, §4.7, §5 items 10-12).
 *
 * - Step telemetry: steps are recorded only when the stage actually
 *   completed/failed/skipped — the fake 650 ms loop is gone.
 * - Status machine: submitted only with an employer confirmation;
 *   needs_verification blocks any retry; failed allows a retry;
 *   needs_account is retired as a status.
 * - POST /applications/:id/verify: received -> submitted with no extra
 *   charge, not received -> failed, wrong status -> 409, other user -> 403.
 * - application_attempts audit trail + GET /applications/:id detail.
 * - Credits are charged exactly once per (user, job), and
 *   needs_verification never charges.
 *
 * No test submits to a real employer form: the browser submitter is a stub.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const test = require('node:test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobfinda-auto-apply-p2-'));
process.env.DATA_DIR = tmp;
process.env.DATABASE_PATH = path.join(tmp, 'auto-apply-p2.db');
process.env.JWT_SECRET = 'test-secret';
process.env.EMAIL_MODE = 'test';
process.env.JOB_PROVIDER = 'demo';
process.env.ATS_AUTOSUBMIT = 'true';
delete process.env.GREENHOUSE_BOARDS;
delete process.env.LEVER_BOARDS;
delete process.env.ASHBY_BOARDS;

const { initDb, getDb } = require('../src/db');
initDb();
const auth = require('../src/auth');
const { getBalance } = require('../src/credits');
const {
  prepareApplicationAsync, submitApplication, verifyApplication, getApplicationDetail, getApplication,
} = require('../src/apply');
const { setBrowserSubmitter, telemetryFor } = require('../src/ats/submit');
const { listAttempts } = require('../src/attempts');
const { startBulkRun, getRun, resumeFromAnswers } = require('../src/bulkApply');

async function makeUser(email) {
  const user = await auth.signup({ email, password: 'password123', name: 'Ada Lovelace' });
  getDb().prepare('UPDATE users SET email_verified_at=? WHERE id=?').run(new Date().toISOString(), user.id);
  return user;
}

function insertAtsJob(id, { questions = [], atsType = 'greenhouse' } = {}) {
  getDb().prepare(`INSERT INTO jobs (id, external_id, source, title, company, location, url, apply_type, description, raw_json)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
    id, id, atsType, 'Security Analyst', 'Example Security', 'Austin, TX',
    `https://job-boards.greenhouse.io/examplesecurity/jobs/${id}`, 'ats',
    'Protect production systems.',
    JSON.stringify({
      atsType, canAutoSubmit: true,
      applyUrl: `https://job-boards.greenhouse.io/examplesecurity/jobs/${id}`,
      atsQuestions: questions, boardToken: 'examplesecurity', atsJobId: id,
    }),
  );
}

function insertBoardJob(id) {
  getDb().prepare(`INSERT INTO jobs (id, external_id, source, title, company, location, url, apply_type, description, raw_json)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
    id, id, 'linkedin', 'Security Analyst', 'Example Security', 'Austin, TX',
    `https://www.linkedin.com/jobs/view/${id}`, 'board',
    'Protect production systems.', JSON.stringify({}),
  );
}

async function waitFor(fn, label) {
  for (let i = 0; i < 200; i++) {
    const value = await fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(label || 'timed out');
}

const ASK_QUESTIONS = [
  { id: 'auth', label: 'Are you legally authorized to work in the United States?', required: true, type: 'select', options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] },
];

// ---- telemetryFor (pure derivation from a browser result) ----

test('telemetry: a confirmed result records fill/submit/confirm as completed', () => {
  const t = telemetryFor({ ok: true, confirmed: true, confirmationText: 'Thank you' });
  assert.equal(t.clicked, true);
  assert.equal(t.confirmed, true);
  assert.deepEqual(t.steps.map((s) => [s.key, s.status]), [
    ['fill', 'completed'], ['submit', 'completed'], ['confirm', 'completed'],
  ]);
});

test('telemetry: a click with no receipt records submit completed and confirm failed', () => {
  const t = telemetryFor({
    unrecognized: true,
    diagnostics: { stage: 'confirmation', reason: 'not_confirmed' },
  });
  assert.equal(t.clicked, true);
  assert.equal(t.confirmed, false);
  assert.deepEqual(t.steps.map((s) => [s.key, s.status]), [
    ['fill', 'completed'], ['submit', 'completed'], ['confirm', 'failed'],
  ]);
  assert.equal(t.steps.find((s) => s.key === 'confirm').reasonCode, 'not_confirmed');
});

test('telemetry: a missing submit button is a failed submit, provably no click', () => {
  const t = telemetryFor({
    unrecognized: true, submitButtonMissing: true,
    diagnostics: { stage: 'submit', reason: 'submit_button_missing' },
  });
  assert.equal(t.clicked, false);
  assert.equal(t.steps.find((s) => s.key === 'submit').status, 'failed');
  assert.equal(t.steps.find((s) => s.key === 'confirm').status, 'skipped');
});

test('telemetry: a live hold never records a submit or a confirmation', () => {
  const t = telemetryFor({ live: true, liveKind: 'captcha' });
  assert.equal(t.clicked, false);
  assert.equal(t.steps.find((s) => s.key === 'submit').status, 'skipped');
  assert.equal(t.steps.find((s) => s.key === 'confirm').status, 'skipped');
});

// ---- step telemetry through prepare + bulk run ----

test('step telemetry: prepare records only the stages that actually ran', async () => {
  const user = await makeUser('p2-prepare@example.com');
  insertAtsJob('job-prepare');
  const prepared = await prepareApplicationAsync(user.id, 'job-prepare', 'manual');
  assert.equal(prepared.application.status, 'in_review');
  const attempts = listAttempts(prepared.application.id);
  assert.equal(attempts.length, 1, 'one prepare attempt');
  const steps = attempts[0].steps;
  assert.deepEqual(steps.map((s) => [s.key, s.status]), [
    ['read_posting', 'completed'],
    ['tailor', 'completed'],
    ['cover_letter', 'completed'],
    ['map_fields', 'completed'],
  ]);
  // No step is ever recorded as completed by a timer: every recorded
  // step corresponds to a stage that ran in prepareApplicationAsync.
  assert.ok(steps.every((s) => s.at), 'every step carries a timestamp');
  assert.equal(prepared.application.attemptCount, 1);
});

test('step telemetry: a bulk prepare run mirrors real steps, not a timed loop', async () => {
  const user = await makeUser('p2-bulk@example.com');
  insertAtsJob('job-bulk-prepare');
  const { run } = startBulkRun(user.id, ['job-bulk-prepare']);
  const found = await waitFor(async () => {
    const f = getRun(user.id, run.id);
    return f && f.run.phase === 'awaiting_approval' ? f : null;
  }, 'bulk prepare did not finish');
  const item = found.items[0];
  assert.equal(item.step, 'Review your application packet');
  assert.equal(item.stepIndex, 4);
  assert.ok((item.attempts || []).length >= 1, 'item carries its attempt trail');
  const steps = item.attempts[0].steps;
  assert.ok(steps.some((s) => s.key === 'read_posting' && s.status === 'completed'));
  assert.ok(steps.some((s) => s.key === 'map_fields' && s.status === 'completed'));
});

// ---- status machine ----

test('status machine: submitted only with an employer confirmation, charged exactly once', async (t) => {
  const user = await makeUser('p2-submitted@example.com');
  insertAtsJob('job-ok-p2');
  setBrowserSubmitter(async () => ({ ok: true, confirmed: true, confirmationText: 'Thank you — application received' }));
  t.after(() => setBrowserSubmitter(null));
  const sent = await submitApplication(user.id, 'job-ok-p2');
  assert.equal(sent.application.status, 'submitted');
  assert.equal(sent.application.creditsCharged, 5);
  assert.equal(getBalance(user.id), 10);
  assert.match(sent.application.confirmation.text, /Thank you/);
  const row = getDb().prepare('SELECT confirmation_json, reason_code, attempt_count FROM applications WHERE id=?').get(sent.application.id);
  assert.ok(JSON.parse(row.confirmation_json).text.includes('Thank you'), 'confirmation is stored as a column, not only in the packet');
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM credit_transactions WHERE user_id=? AND reason='application'").get(user.id).n, 1);
  const attempts = listAttempts(sent.application.id);
  const submitAttempt = attempts.find((a) => a.kind === 'submit');
  assert.ok(submitAttempt, 'a submit attempt was recorded');
  assert.equal(submitAttempt.outcome, 'submitted');
  assert.equal(submitAttempt.creditsCharged, 5);
  assert.equal(submitAttempt.steps.find((s) => s.key === 'submit').status, 'completed');
  assert.equal(submitAttempt.steps.find((s) => s.key === 'confirm').status, 'completed');
  await assert.rejects(() => submitApplication(user.id, 'job-ok-p2'), (err) => err.status === 409);
  assert.equal(getBalance(user.id), 10, 'a duplicate submit does not charge again');
});

test('status machine: a click with no receipt is needs_verification and blocks every retry', async (t) => {
  const user = await makeUser('p2-verify-block@example.com');
  insertAtsJob('job-unconfirmed');
  setBrowserSubmitter(async () => ({
    unrecognized: true,
    diagnostics: { stage: 'confirmation', reason: 'not_confirmed' },
  }));
  t.after(() => setBrowserSubmitter(null));
  const held = await submitApplication(user.id, 'job-unconfirmed');
  assert.equal(held.application.status, 'needs_verification');
  assert.equal(held.application.reasonCode, 'not_confirmed');
  assert.equal(held.needsVerification, true);
  assert.equal(held.application.creditsCharged, 0);
  assert.equal(getBalance(user.id), 15, 'needs_verification never charges');
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM credit_transactions WHERE user_id=? AND reason='application'").get(user.id).n, 0);
  const attempts = listAttempts(held.application.id);
  assert.equal(attempts.at(-1).steps.find((s) => s.key === 'confirm').status, 'failed');
  // Every retry path is blocked while the row is needs_verification.
  await assert.rejects(() => submitApplication(user.id, 'job-unconfirmed'), (err) => err.status === 409);
  await assert.rejects(() => prepareApplicationAsync(user.id, 'job-unconfirmed', 'manual'), (err) => err.status === 409);
  await assert.rejects(
    () => resumeFromAnswers(user.id, held.application.id, {}),
    (err) => err.status === 409,
  );
  const still = getApplication(user.id, 'job-unconfirmed');
  assert.equal(still.status, 'needs_verification');
  assert.equal(getBalance(user.id), 15);
});

test('status machine: a failure before any click is failed and is safe to retry', async (t) => {
  const user = await makeUser('p2-failed@example.com');
  insertAtsJob('job-failed');
  setBrowserSubmitter(async () => ({
    unrecognized: true, submitButtonMissing: true,
    diagnostics: { stage: 'submit', reason: 'submit_button_missing' },
  }));
  const held = await submitApplication(user.id, 'job-failed');
  assert.equal(held.application.status, 'failed');
  assert.equal(held.application.reasonCode, 'submit_button_missing');
  assert.equal(getBalance(user.id), 15);
  // Retry with a confirming browser: the same job now submits, and the
  // user is charged exactly once across both attempts.
  setBrowserSubmitter(async () => ({ ok: true, confirmed: true, confirmationText: 'Application received' }));
  t.after(() => setBrowserSubmitter(null));
  const sent = await submitApplication(user.id, 'job-failed');
  assert.equal(sent.application.status, 'submitted');
  assert.equal(getBalance(user.id), 10);
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM credit_transactions WHERE user_id=? AND reason='application'").get(user.id).n, 1);
  const attempts = listAttempts(sent.application.id);
  assert.equal(attempts.length, 2, 'one attempt row per attempt');
  assert.equal(attempts[0].outcome, 'failed');
  assert.equal(attempts[1].outcome, 'submitted');
});

test('status machine: a board job is needs_click with board_login_required, never submitted', async () => {
  const user = await makeUser('p2-board@example.com');
  insertBoardJob('job-board-p2');
  const held = await submitApplication(user.id, 'job-board-p2');
  assert.equal(held.application.status, 'needs_click');
  assert.equal(held.application.reasonCode, 'board_login_required');
  assert.equal(held.application.creditsCharged, 0);
  assert.equal(getBalance(user.id), 15);
  const row = getDb().prepare('SELECT status, reason_code FROM applications WHERE id=?').get(held.application.id);
  assert.equal(row.status, 'needs_click');
  assert.equal(row.reason_code, 'board_login_required');
  assert.equal(listAttempts(held.application.id).length, 1, 'the board attempt is linked to the application row');
  assert.equal(listAttempts(held.application.id)[0].outcome, 'needs_click');
});

test('status machine: unmapped required questions pause as needs_answers', async () => {
  const user = await makeUser('p2-ask@example.com');
  insertAtsJob('job-ask-p2', { questions: ASK_QUESTIONS });
  const held = await submitApplication(user.id, 'job-ask-p2');
  assert.equal(held.needsAnswers, true);
  assert.equal(held.application.status, 'needs_answers');
  assert.equal(held.application.reasonCode, 'unmapped_required');
  assert.equal(getBalance(user.id), 15);
});

// ---- verify endpoint ----

async function makeUnconfirmed(user, jobId) {
  setBrowserSubmitter(async () => ({
    unrecognized: true,
    diagnostics: { stage: 'confirmation', reason: 'not_confirmed' },
  }));
  const held = await submitApplication(user.id, jobId);
  assert.equal(held.application.status, 'needs_verification');
  return held.application;
}

test('verify: received -> submitted with a user-attested confirmation and no extra charge', async (t) => {
  const user = await makeUser('p2-verify-yes@example.com');
  insertAtsJob('job-verify-yes');
  const app = await makeUnconfirmed(user, 'job-verify-yes');
  setBrowserSubmitter(null);
  const before = getBalance(user.id);
  const out = verifyApplication(user.id, app.id, { received: true, confirmationText: 'Block confirmed receipt by email' });
  assert.equal(out.application.status, 'submitted');
  assert.equal(out.application.hasConfirmation, true);
  assert.equal(out.application.confirmation.attestedBy, 'user');
  assert.match(out.application.confirmation.text, /Block confirmed/);
  assert.equal(out.application.creditsCharged, 0, 'verify never calls deductCredits');
  assert.equal(getBalance(user.id), before);
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM emails WHERE user_id=? AND kind='application_submitted'").get(user.id).n, 0, 'no second submission email for a user-attested verify');
  const attempts = listAttempts(app.id);
  assert.ok(attempts.some((a) => a.kind === 'verify' && a.outcome === 'submitted'));
  // A verified row is terminal: a further submit is blocked.
  await assert.rejects(() => submitApplication(user.id, 'job-verify-yes'), (err) => err.status === 409);
  t.after(() => setBrowserSubmitter(null));
});

test('verify: not received -> failed, and the job can then be retried safely', async (t) => {
  const user = await makeUser('p2-verify-no@example.com');
  insertAtsJob('job-verify-no');
  const app = await makeUnconfirmed(user, 'job-verify-no');
  setBrowserSubmitter(null);
  const out = verifyApplication(user.id, app.id, { received: false });
  assert.equal(out.application.status, 'failed');
  assert.equal(out.application.reasonCode, 'not_confirmed');
  assert.equal(getBalance(user.id), 15);
  setBrowserSubmitter(async () => ({ ok: true, confirmed: true, confirmationText: 'Application received' }));
  t.after(() => setBrowserSubmitter(null));
  const sent = await submitApplication(user.id, 'job-verify-no');
  assert.equal(sent.application.status, 'submitted');
  assert.equal(getBalance(user.id), 10, 'charged exactly once, on the confirmed retry');
});

test('verify: wrong status -> 409, other user -> 403, missing received -> 400', async (t) => {
  const user = await makeUser('p2-verify-err@example.com');
  const other = await makeUser('p2-verify-other@example.com');
  insertAtsJob('job-verify-err');
  const app = await makeUnconfirmed(user, 'job-verify-err');
  setBrowserSubmitter(null);
  t.after(() => setBrowserSubmitter(null));
  assert.throws(
    () => verifyApplication(user.id, app.id, {}),
    (err) => err.status === 400,
  );
  assert.throws(
    () => verifyApplication(other.id, app.id, { received: true }),
    (err) => err.status === 403,
  );
  // A needs_click row cannot be verified.
  insertBoardJob('job-verify-board');
  const board = await submitApplication(user.id, 'job-verify-board');
  assert.equal(board.application.status, 'needs_click');
  assert.throws(
    () => verifyApplication(user.id, board.application.id, { received: true }),
    (err) => err.status === 409,
  );
  // After a successful verify, a second verify is a 409 (no longer needs_verification).
  verifyApplication(user.id, app.id, { received: false });
  assert.throws(
    () => verifyApplication(user.id, app.id, { received: true }),
    (err) => err.status === 409,
  );
  assert.throws(
    () => verifyApplication(user.id, 'app-does-not-exist', { received: true }),
    (err) => err.status === 404,
  );
});

// ---- needs_account retirement + detail endpoint ----

test('needs_account is retired: the database rejects it as a status', () => {
  const d = getDb();
  d.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u-p2-retired','r@example.invalid','x')").run();
  d.prepare("INSERT INTO jobs (id, title, company, source, url) VALUES ('job-retired','Role','Example','test','https://example.invalid/j')").run();
  assert.throws(
    () => d.prepare("INSERT INTO applications (id, user_id, job_id, status) VALUES ('app-retired','u-p2-retired','job-retired','needs_account')").run(),
    /CHECK|constraint/i,
  );
  d.prepare("INSERT INTO bulk_runs (id, user_id, status) VALUES ('run-retired','u-p2-retired','running')").run();
  assert.throws(
    () => d.prepare("INSERT INTO bulk_run_items (id, run_id, job_id, status) VALUES ('item-retired','run-retired','job-retired','needs_account')").run(),
    /CHECK|constraint/i,
  );
});

test('detail: GET /applications/:id shape returns attempts, diagnostics, questions and packet', async (t) => {
  const user = await makeUser('p2-detail@example.com');
  insertAtsJob('job-detail', { questions: ASK_QUESTIONS });
  const held = await submitApplication(user.id, 'job-detail');
  assert.equal(held.application.status, 'needs_answers');
  const detail = getApplicationDetail(user.id, held.application.id);
  assert.equal(detail.application.id, held.application.id);
  assert.equal(detail.atsDiagnostics.reason, 'unmapped_required');
  assert.ok(Array.isArray(detail.attempts) && detail.attempts.length >= 1);
  assert.ok(detail.unknownQuestions.some((q) => q.key === 'work_authorization'));
  assert.ok(detail.packet && detail.packet.atsDiagnostics, 'packet with diagnostics is included');
  assert.equal(detail.job.title, 'Security Analyst');
  assert.throws(
    () => getApplicationDetail('someone-else', held.application.id),
    (err) => err.status === 403,
  );
  assert.throws(
    () => getApplicationDetail(user.id, 'app-does-not-exist'),
    (err) => err.status === 404,
  );
  t.after(() => setBrowserSubmitter(null));
});
