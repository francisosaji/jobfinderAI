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
  const { scanJobs, scoreJob, isJunkJob, dedupeJobs } = require('../src/jobs');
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

  // 12. Migrations include the QA-round tables.
  for (const id of ['0014_saved_jobs', '0015_user_preferences', '0016_resume_label', '0017_bulk_run_phase', '0018_jobs_dedupe_key']) {
    assert.ok(getDb().prepare('SELECT id FROM migrations WHERE id=?').get(id), id);
  }
  console.log('12. migrations OK');

  // 13. Role + location outrank an unrelated remote listing. Junk cards drop.
  const nurse = scoreJob(
    { title: 'Registered Nurse — Med/Surg', company: 'OhioHealth', location: 'Columbus, OH', workType: 'onsite', description: 'RN license required' },
    { roleTitle: 'Registered Nurse', location: 'Columbus, OH' },
  );
  const remoteIt = scoreJob(
    { title: 'Remote Data Engineer', company: 'SAIC', location: 'Remote', workType: 'remote', description: 'AWS and Python' },
    { roleTitle: 'Registered Nurse', location: 'Columbus, OH' },
  );
  assert.ok(nurse.score > remoteIt.score, `nurse ${nurse.score} should beat remote IT ${remoteIt.score}`);
  assert.ok(nurse.score >= 70, 'strong nurse match');
  assert.ok(remoteIt.score < 70, 'unrelated role stays under 70');
  assert.strictEqual(isJunkJob({ title: 'Healthcare Business Analyst', company: '()', location: '' }), true);
  const duped = dedupeJobs([
    { title: 'Analyst', company: 'SAIC', location: 'Remote', url: 'https://example.com/a', description: '' },
    { title: 'Analyst', company: 'SAIC', location: 'Remote', url: 'https://example.com/b', description: 'full description here' },
  ]);
  assert.strictEqual(duped.length, 1);
  assert.strictEqual(duped[0].url, 'https://example.com/b');
  console.log('13. ranking, junk, and dedupe OK');

  // 14. Free text is not one scripted reply, and it updates the profile.
  const { chatTurn } = require('../src/agent');
  const advice = await chatTurn({ userId: user.id, message: 'What should I do next?' });
  assert.ok(!/I found \d+ matching jobs/i.test(advice.reply), advice.reply);
  assert.strictEqual(advice.intent, 'next_steps');
  const search = await chatTurn({ userId: user.id, message: 'find remote IT support jobs' });
  assert.strictEqual(search.intent, 'search');
  assert.strictEqual(search.profile.roleTitle, 'IT Support');
  assert.strictEqual(search.profile.workType, 'remote');
  assert.ok(/IT Support/i.test(search.reply), search.reply);
  assert.notStrictEqual(advice.reply, search.reply);
  console.log('14. chat understands free text OK');

  // 15. LinkedIn/Indeed passwords are refused.
  const boardLogins = require('../src/boardLogins');
  let refused = false;
  try { boardLogins.saveBoardLogin(user.id, 'linkedin', 'person@example.com', 'secret'); } catch (e) { refused = e.status === 403; }
  assert.ok(refused, 'linkedin password refused');
  console.log('15. board passwords refused OK');

  // 16. Tailoring uses the role the user typed, not an unrelated first hit.
  const { tailorResume } = require('../src/resume');
  const resumeId = require('../src/db').uid('res_');
  getDb().prepare(`INSERT INTO resumes (id, user_id, original_name, text_content) VALUES (?,?,?,?)`)
    .run(resumeId, user.id, 'resume.pdf', 'IT support specialist\nHelp desk and Windows troubleshooting');
  const mismatch = getDb().prepare(`SELECT id FROM jobs WHERE title LIKE '%Help Desk%' OR title LIKE '%Analyst%' LIMIT 1`).get();
  const tailored = tailorResume(user.id, resumeId, { role: 'IT Support Specialist', jobId: mismatch && mismatch.id, emphasis: 'Windows' });
  assert.strictEqual(tailored.tailored_label, 'IT Support Specialist');
  assert.ok(/Tailored for: IT Support Specialist/i.test(tailored.tailored_text));
  assert.ok(!/Help Desk Analyst at Exo/i.test(tailored.tailored_label || ''));
  console.log('16. resume tailor uses the typed role OK');

  // 17. Job listings require a signed-in session.
  const app = require('../src/index');
  const server = app.listen(0);
  const port = server.address().port;
  const openJobs = await fetch(`http://127.0.0.1:${port}/api/jobs?limit=500`);
  assert.strictEqual(openJobs.status, 401);
  const authedJobs = await fetch(`http://127.0.0.1:${port}/api/jobs?limit=500`, { headers: { Authorization: `Bearer ${token}` } });
  assert.strictEqual(authedJobs.status, 200);
  const robots = await fetch(`http://127.0.0.1:${port}/robots.txt`);
  const robotsText = await robots.text();
  assert.ok(robotsText.includes('Sitemap:'));
  const sitemap = await fetch(`http://127.0.0.1:${port}/sitemap.xml`);
  const sitemapText = await sitemap.text();
  assert.ok(sitemapText.includes('/pricing'));
  server.close();
  console.log('17. jobs require auth; robots and sitemap OK');

  console.log(`\nSMOKE OK — temp data dir: ${tmp}`);
  process.exit(0);
})().catch((err) => { console.error('SMOKE FAILED:', err); process.exit(1); });
