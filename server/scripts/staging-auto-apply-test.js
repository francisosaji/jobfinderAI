'use strict';
/**
 * Controlled staging test for the auto-apply engine (Phase 5).
 *
 * Run:  node scripts/staging-auto-apply-test.js
 *
 * The employer is a LOCAL fixture server on 127.0.0.1 — never a real
 * employer. The script refuses to run if STAGING_APPLY_URL is set to
 * anything that is not localhost. Sequence:
 *   1. With ATS_STAGING_VERIFIED unset, an auto schedule is refused
 *      (gate holds).
 *   2. With the gate enabled, prepare -> submit one job manually:
 *      confirmation in Job History, exactly 5 credits, exactly one email,
 *      confirmation number captured.
 *   3. A second job is submitted by an auto schedule: same assertions.
 *   4. A second attempt at the first job is blocked (dedupe, no charge).
 *
 * When this script exits 0, the operator may set ATS_STAGING_VERIFIED=true
 * on the server. It does NOT set it anywhere itself, and it never touches
 * production.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobfinda-staging-'));
process.env.DATA_DIR = tmp;
process.env.DATABASE_PATH = path.join(tmp, 'staging.db');
process.env.JWT_SECRET = 'x'.repeat(24);
process.env.EMAIL_MODE = 'test';
process.env.ATS_AUTOSUBMIT = 'true';
delete process.env.ATS_STAGING_VERIFIED;

const applyUrlEnv = process.env.STAGING_APPLY_URL;
if (applyUrlEnv) {
  const u = new URL(applyUrlEnv);
  if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') {
    console.error('REFUSED: STAGING_APPLY_URL must be localhost, got ' + applyUrlEnv);
    process.exit(2);
  }
}

const { initDb, getDb } = require('../src/db');
initDb();

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok, detail: detail || '' });
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (detail ? ' — ' + detail : ''));
}

(async () => {
  const assert = require('assert');
  const auth = require('../src/auth');
  const { prepareApplication, submitApplication, listJobHistory } = require('../src/apply');
  const { getBalance } = require('../src/credits');
  const { stagingVerified, autoSubmitEnabled } = require('../src/ats/submit');
  const { serializeJob } = require('../src/jobs');
  const automation = require('../src/automation');

  // Local fixture employer: a form, and a receipt with a confirmation number.
  const fixture = http.createServer((req, res) => {
    if (req.url === '/robots.txt') return res.end('User-agent: *\nAllow: /');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.method === 'POST') return res.end('<p>Thank you for applying. Your confirmation number is STG-2026-0001.</p>');
    res.end('<form method="post"><input type="text" name="notes"><button type="submit">Submit</button></form>');
  });
  await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + fixture.address().port;
  const applyUrl = applyUrlEnv || base + '/apply';

  const user = await auth.signup({ email: 'staging@example.test', password: 'Staging-test-321', name: 'Staging User' });
  getDb().prepare('UPDATE users SET email_verified_at=? WHERE id=?').run(new Date().toISOString(), user.id);
  getDb().prepare(`INSERT INTO resumes (id, user_id, original_name, mime_type, text_content) VALUES (?,?,?,?,?)`)
    .run('res_stg', user.id, 'resume.pdf', 'application/pdf', 'Analyst with five years of experience.');

  function seedJob(id, url) {
    // posted_at must be a real recent date: automation rejects listings
    // with no verifiable posting date ("unverified listing").
    getDb().prepare(`INSERT INTO jobs (id,external_id,source,title,company,url,apply_type,posted_at,match_score,raw_json) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(id, id, 'greenhouse', 'Analyst', 'Fixture Co', url, 'ats', new Date().toISOString(), 80,
        JSON.stringify({ atsType: 'greenhouse', applyUrl: url, canAutoSubmit: true, atsQuestions: [] }));
    return getDb().prepare('SELECT * FROM jobs WHERE id=?').get(id);
  }
  const jobManual = seedJob('job_stg_manual', applyUrl + '?job=manual');
  const jobAuto = seedJob('job_stg_auto', applyUrl + '?job=auto');

  const emailCount = () => getDb().prepare("SELECT COUNT(*) AS c FROM emails WHERE user_id=? AND kind='application_submitted'").get(user.id).c;

  // 1. The staging gate holds: auto schedules are refused until the
  // operator enables them after this test passes.
  check('auto-submit is enabled by env', autoSubmitEnabled());
  check('staging gate is off before the test', stagingVerified() === false);
  getDb().prepare(`INSERT INTO automations (id, user_id, mode, status, applications_per_day, max_credits_per_day, min_match, saved_search_json, timezone) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run('aut_stg_gate', user.id, 'auto', 'active', 10, 50, 0, JSON.stringify({ query: 'Analyst' }), 'UTC');
  automation.setScanJobsForTests(async () => [serializeJob(jobAuto)]);
  const gated = await automation.runAutomation({ id: 'aut_stg_gate' });
  check('auto schedule refused while gate is off', gated.applied === 0 && /staging test/i.test(gated.skippedReason || ''), gated.skippedReason || '');
  check('no credits spent while gated', getBalance(user.id) === 15);

  // 2. Gate enabled (in-process only): prepare -> submit one job.
  process.env.ATS_STAGING_VERIFIED = 'true';
  check('staging gate on after operator enables it', stagingVerified());
  const draft = await prepareApplication(user.id, jobManual.id);
  check('manual job prepared for review', draft.application && draft.application.status === 'in_review', draft.application && draft.application.status);
  const beforeManual = emailCount();
  const submitted = await submitApplication(user.id, jobManual.id);
  check('manual job submitted with confirmation', submitted.application.status === 'submitted', submitted.application.status);
  check('confirmation number captured', submitted.application.confirmation && submitted.application.confirmation.confirmationNumber === 'STG-2026-0001');
  check('exactly 5 credits charged once', getBalance(user.id) === 10, 'balance ' + getBalance(user.id));
  check('exactly one submission email', emailCount() - beforeManual === 1);
  const history = listJobHistory(user.id);
  check('confirmation in Job History', history.some((h) => h.jobId === jobManual.id && h.status === 'submitted'));

  // 3. The auto schedule submits the second job.
  getDb().prepare(`INSERT INTO automations (id, user_id, mode, status, applications_per_day, max_credits_per_day, min_match, saved_search_json, timezone) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run('aut_stg_run', user.id, 'auto', 'active', 10, 50, 0, JSON.stringify({ query: 'Analyst' }), 'UTC');
  const beforeAuto = emailCount();
  const ran = await automation.runAutomation({ id: 'aut_stg_run' });
  check('auto schedule submitted the second job', ran.applied === 1, JSON.stringify({ applied: ran.applied, skipped: ran.skipped }));
  check('auto job charged exactly 5 credits', getBalance(user.id) === 5, 'balance ' + getBalance(user.id));
  check('auto job sent exactly one email', emailCount() - beforeAuto === 1);

  // 4. Dedupe: a second attempt at the manual job is blocked, no charge.
  await assert.rejects(submitApplication(user.id, jobManual.id), /already applied|may already have been sent/i);
  check('second attempt blocked with no second charge', getBalance(user.id) === 5);

  fixture.close();
  const { cancelForUser, resetForTests } = require('../src/ats/live');
  await cancelForUser(user.id).catch(() => {});
  resetForTests();
  const failed = checks.filter((c) => !c.ok);
  console.log(failed.length ? `\nSTAGING TEST FAILED (${failed.length}/${checks.length} checks)` : `\nSTAGING TEST PASSED (${checks.length}/${checks.length} checks)`);
  process.exit(failed.length ? 1 : 0);
})().catch((err) => { console.error('STAGING TEST ERROR', err); process.exit(1); });
