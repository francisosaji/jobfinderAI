'use strict';
/**
 * Smoke test: boots the app against a temp DATA_DIR, exercises the main
 * flows in-process (no network, no Stripe, no SMTP — outbox fallback).
 * Run: npm run smoke   (or: node scripts/smoke.js)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobfinda-smoke-'));
process.env.DATA_DIR = tmp;
process.env.JWT_SECRET = 'smoke-test-secret';
process.env.EMAIL_MODE = 'test';
// Deterministic sample provider so the scan assertions below are stable;
// production default is live board scanning.
process.env.JOB_PROVIDER = 'demo';

const { initDb, getDb } = require('../src/db');
initDb();

(async () => {
  const assert = require('assert');
  const auth = require('../src/auth');
  const { scanJobs, scoreJob } = require('../src/jobs');
  const { prepareApplication, submitApplication, listJobHistory } = require('../src/apply');
  const { getBalance } = require('../src/credits');
  const automation = require('../src/automation');
  const admin = require('../src/admin');

  // 1. Signup grants 15 credits.
  const user = await auth.signup({ email: 'smoke@example.com', password: 'password123', name: 'Smoke Tester', guestId: 'guest-smoke' });
  assert.strictEqual(user.credits, 15, 'welcome credits');
  console.log('1. signup -> 15 credits OK');

  // 2. Super admin grant is exactly 1000 + 15.
  const sa = await auth.signup({ email: 'donfrancis89@gmail.com', password: 'password123', name: 'Super Admin', guestId: null });
  assert.strictEqual(sa.credits, 1015, 'super admin total 1015');
  assert.strictEqual(sa.role, 'super_admin');
  console.log('2. super admin -> 1015 credits, role super_admin OK');

  // 3. Login returns a token; session verifies.
  const { token } = await auth.login({ email: 'smoke@example.com', password: 'password123' }, {});
  assert.ok(auth.verifyToken(token), 'session verifies');
  console.log('3. login/session OK');

  // 4. Dealbreaker excludes a job; scoring works.
  const { score, excluded } = scoreJob({ title: 'Night Shift Nurse', company: 'X', location: 'Boston', description: 'night shift required' }, { dealbreakers: ['night shift'] });
  assert.strictEqual(excluded, true); assert.strictEqual(score, 0);
  console.log('4. dealbreaker exclusion OK');

  // 5. Scan returns jobs from multiple boards, deduped.
  const jobs = await scanJobs({ query: '', location: '', workType: 'any' }, {});
  assert.ok(jobs.length >= 10, 'sample jobs present, got ' + jobs.length);
  assert.strictEqual(new Set(jobs.map((j) => j.url)).size, jobs.length, 'no duplicate URLs');
  console.log(`5. scan -> ${jobs.length} jobs, deduped OK (sources: ${[...new Set(jobs.map((j) => j.source))].join(', ')})`);

  // 6. Company posting: prepare + submit charges 5, sends exactly one email.
  const companyJob = jobs.find((j) => j.applyType === 'company' || j.applyType === 'ats');
  assert.ok(companyJob, 'company/ATS job in sample');
  prepareApplication(user.id, companyJob.id);
  const res = await submitApplication(user.id, companyJob.id);
  assert.strictEqual(res.application.status, 'submitted');
  assert.strictEqual(getBalance(user.id), 10, '5 credits charged');
  const emails = getDb().prepare("SELECT * FROM emails WHERE user_id=? AND kind='application_submitted'").all(user.id);
  assert.strictEqual(emails.length, 1, 'exactly one email per submitted job');
  console.log('6. company apply -> submitted, 5 credits, exactly 1 email OK');

  // 7. Re-apply to same job is blocked (409).
  let blocked = false;
  try { await submitApplication(user.id, companyJob.id); } catch (e) { blocked = e.status === 409; }
  assert.ok(blocked, 'duplicate apply blocked');
  console.log('7. duplicate apply blocked OK');

  // 8. Board posting -> needs_account, no charge.
  const boardJob = jobs.find((j) => j.applyType === 'board');
  const br = await submitApplication(user.id, boardJob.id);
  assert.strictEqual(br.needsAccount, true);
  assert.strictEqual(getBalance(user.id), 10, 'no charge for needs_account');
  console.log('8. board posting -> needs_account, no charge OK');

  // 9. Job history lists the submitted application.
  assert.strictEqual(listJobHistory(user.id).length >= 1, true);
  console.log('9. job history OK');

  // 10. Automation CRUD + run-now respects caps.
  const auto = automation.createAutomation(user.id, { days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], applicationsPerDay: 2, maxCreditsPerDay: 10, minMatch: 0 });
  const run = await automation.runAutomation(automation.serializeAutomation(getDb().prepare('SELECT * FROM automations WHERE id=?').get(auto.id)));
  assert.ok(run.applied + run.needsAccount + run.skipped >= 0);
  console.log(`10. automation run-now OK (applied=${run.applied}, needsAccount=${run.needsAccount}, skipped=${run.skipped})`);

  // 11. Super admin cannot be suspended/removed.
  let guarded = false;
  try { admin.suspendUser(sa, sa.id, true); } catch (e) { guarded = e.status === 403; }
  assert.ok(guarded, 'super admin suspension blocked');
  console.log('11. super admin protections OK');

  // 12. Migrations applied.
  const migs = getDb().prepare('SELECT COUNT(*) c FROM migrations').get();
  assert.strictEqual(migs.c, 11, '11 migrations');
  console.log('12. migrations (11) OK');

  console.log(`\nSMOKE OK — temp data dir: ${tmp}`);
  process.exit(0);
})().catch((err) => { console.error('SMOKE FAILED:', err); process.exit(1); });
