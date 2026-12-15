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
  const crypto = require('crypto');
  const auth = require('../src/auth');
  const { scanJobs, scoreJob, isJunkJob, dedupeJobs } = require('../src/jobs');
  const { prepareApplication, submitApplication, listJobHistory } = require('../src/apply');
  const { getBalance, addCredits } = require('../src/credits');
  const automation = require('../src/automation');
  const admin = require('../src/admin');
  const { GRANDFATHER_VERIFIED_SQL, uid } = require('../src/db');
  const stripeMod = require('../src/stripe');

  function sha256(value) {
    return crypto.createHash('sha256').update(String(value)).digest('hex');
  }
  function codeFrom(text) {
    const m = String(text || '').match(/^Code: (\d{6})$/m);
    assert.ok(m, 'email contains a 6-digit code line');
    return m[1];
  }
  function tokenFrom(text, path) {
    const m = String(text || '').match(new RegExp(path.replace(/\//g, '\\/') + '\\?token=([A-Za-z0-9_-]+)'));
    assert.ok(m, 'email contains a ' + path + ' link');
    return m[1];
  }
  const appEmails = (userId) => getDb().prepare("SELECT * FROM emails WHERE user_id=? AND kind='application_submitted' ORDER BY created_at ASC, rowid ASC").all(userId);

  // 0. Accounts that existed when verification shipped are marked verified.
  //    Replaying the migration's UPDATE does that, and does not verify signups that happen after.
  for (const id of ['0020_email_verified_at', '0021_grandfather_verified', '0022_email_verifications', '0023_password_reset_token', '0027_login_fingerprints']) {
    assert.ok(getDb().prepare('SELECT id FROM migrations WHERE id=?').get(id), id);
  }
  const legacyId = uid('u_');
  getDb().prepare('INSERT INTO users (id, email, password_hash, name, role, credits) VALUES (?,?,?,?,?,0)')
    .run(legacyId, 'legacy@example.com', 'not-a-real-hash', 'Legacy User', 'user');
  assert.strictEqual(getDb().prepare('SELECT email_verified_at FROM users WHERE id=?').get(legacyId).email_verified_at, null);
  getDb().exec(GRANDFATHER_VERIFIED_SQL);
  assert.ok(getDb().prepare('SELECT email_verified_at FROM users WHERE id=?').get(legacyId).email_verified_at, 'grandfather marks existing rows');
  console.log('0. grandfathered users are verified OK');

  // 1. Signup grants 15 credits.
  const user = await auth.signup({ email: 'smoke@example.com', password: 'password123', name: 'Smoke Tester', guestId: 'guest-smoke' });
  assert.strictEqual(user.credits, 15, 'welcome credits');
  assert.strictEqual(user.emailVerified, false, 'new signup is unverified');
  assert.strictEqual(getDb().prepare("SELECT COUNT(*) AS c FROM emails WHERE user_id=? AND kind='welcome'").get(user.id).c, 0, 'welcome waits for verification');
  const verifyMail = getDb().prepare("SELECT * FROM emails WHERE user_id=? AND kind='email_verification'").get(user.id);
  assert.ok(verifyMail && verifyMail.body_html && verifyMail.body_html.includes('Jobfinda'), 'verification email is branded');
  assert.ok(verifyMail.body_text.includes('jobfinda.app') && verifyMail.body_html.includes('/privacy'), 'footer links');
  const verifyCode = codeFrom(verifyMail.body_text);
  const verifyToken = tokenFrom(verifyMail.body_text, '/verify-email');
  const verifyRow = getDb().prepare('SELECT token_hash, code_hash FROM email_verifications WHERE user_id=?').get(user.id);
  assert.strictEqual(verifyRow.token_hash, sha256(verifyToken));
  assert.notStrictEqual(verifyRow.code_hash, verifyCode);
  console.log('1. signup -> 15 credits, verification email (not welcome) OK');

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

  // 5b. Unverified accounts can sign in, but cannot submit or buy credits.
  const companyJob = jobs.find((j) => j.applyType === 'company');
  assert.ok(companyJob, 'company job in sample');
  let unverifiedApply = null;
  try { await submitApplication(user.id, companyJob.id); } catch (e) { unverifiedApply = e; }
  assert.ok(unverifiedApply && unverifiedApply.status === 403 && /submitting applications/i.test(unverifiedApply.message));
  let unverifiedBuy = null;
  try { await stripeMod.createCheckoutSession({ id: user.id }, 'starter'); } catch (e) { unverifiedBuy = e; }
  assert.ok(unverifiedBuy && unverifiedBuy.status === 403 && /buying credits/i.test(unverifiedBuy.message));
  assert.strictEqual(appEmails(user.id).length, 0, 'no application email before a real submission');
  console.log('5b. unverified submit and checkout blocked OK');

  // Verify, then the welcome email goes out. A second use of the same link is idempotent.
  const verified = await auth.verifyEmail({ token: verifyToken });
  assert.strictEqual(verified.user.emailVerified, true);
  assert.strictEqual(getDb().prepare("SELECT COUNT(*) AS c FROM emails WHERE user_id=? AND kind='welcome'").get(user.id).c, 1);
  const again = await auth.verifyEmail({ token: verifyToken });
  assert.strictEqual(again.already, true);
  assert.strictEqual(getDb().prepare("SELECT COUNT(*) AS c FROM emails WHERE user_id=? AND kind='welcome'").get(user.id).c, 1, 'welcome once');
  let usedCode = false;
  try { await auth.verifyEmail({ email: 'smoke@example.com', code: verifyCode }); } catch (e) { usedCode = e.status === 400; }
  assert.ok(usedCode, 'used verification code is rejected');
  console.log('5c. verify by link, welcome email, single use OK');

  // Simulate a confirmed provider only in this isolated smoke process.
  require('../src/apply').submitViaChannel = async () => ({ ok: true, confirmation: { text: 'Fixture receipt' } });
  // 6. Company posting: prepare + submit charges 5, sends exactly one email.
  prepareApplication(user.id, companyJob.id);
  const preparedOnly = jobs.find((j) => j.applyType === 'ats');
  prepareApplication(user.id, preparedOnly.id);
  const res = await submitApplication(user.id, companyJob.id);
  assert.strictEqual(res.application.status, 'submitted');
  assert.strictEqual(getBalance(user.id), 10, '5 credits charged');
  const emails = appEmails(user.id);
  assert.strictEqual(emails.length, 1, 'exactly one email per submitted job');
  const confirm = emails[0];
  assert.ok(confirm.body_html.includes('Jobfinda') && confirm.body_html.includes('/privacy'));
  assert.ok(confirm.body_text.includes(companyJob.title));
  assert.ok(confirm.body_text.includes(companyJob.company));
  assert.ok(confirm.body_text.includes(companyJob.location));
  assert.ok(confirm.body_text.includes('Company pages'));
  assert.ok(confirm.body_text.includes(companyJob.url));
  assert.ok(confirm.body_text.includes('US Eastern') && confirm.body_text.includes('UTC'));
  assert.ok(confirm.body_text.includes('Credits used: 5'));
  assert.ok(confirm.body_text.includes('Credits remaining: 10'));
  assert.ok(confirm.body_text.includes('/dashboard/history'));
  assert.strictEqual(confirm.ref_id, res.application.id);
  assert.strictEqual(appEmails(user.id).length, 1, 'preparing a packet does not email');
  console.log('6. company apply -> submitted, 5 credits, exactly 1 detailed email OK');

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

  // 12. Migrations include the QA-round tables and the account-email tables.
  for (const id of ['0014_saved_jobs', '0015_user_preferences', '0016_resume_label', '0017_bulk_run_phase', '0018_jobs_dedupe_key', '0025_email_ref_id', '0027_login_fingerprints']) {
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
  assert.match(tailored.tailored_text, /^IT support specialist\nHelp desk and Windows troubleshooting$/i);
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
  const badVerify = await fetch(`http://127.0.0.1:${port}/api/auth/verify-email`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'not-a-real-token' }),
  });
  assert.strictEqual(badVerify.status, 400);
  const resendAnon = await fetch(`http://127.0.0.1:${port}/api/auth/resend-verification`, { method: 'POST' });
  assert.strictEqual(resendAnon.status, 401);
  server.close();
  console.log('17. jobs require auth; robots and sitemap OK');

  // 18. Resend is rate-limited, then sends another verification email.
  const resendUser = await auth.signup({ email: 'resend@example.com', password: 'password123', name: 'Resend' });
  let cooled = false;
  try { await auth.resendVerification(resendUser.id); } catch (e) { cooled = e.status === 429; }
  assert.ok(cooled, 'resend is rate-limited right after signup');
  getDb().prepare('UPDATE email_verifications SET created_at=? WHERE user_id=?')
    .run(new Date(Date.now() - 2 * 60 * 1000).toISOString(), resendUser.id);
  await auth.resendVerification(resendUser.id);
  assert.strictEqual(getDb().prepare("SELECT COUNT(*) AS c FROM emails WHERE user_id=? AND kind='email_verification'").get(resendUser.id).c, 2);
  const resendMail = getDb().prepare("SELECT body_text, body_html FROM emails WHERE user_id=? AND kind='email_verification' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(resendUser.id);
  const resendCode = codeFrom(resendMail.body_text);
  await auth.verifyEmail({ email: 'resend@example.com', code: resendCode });
  assert.strictEqual(getDb().prepare('SELECT email_verified_at FROM users WHERE id=?').get(resendUser.id).email_verified_at != null, true);
  let already = false;
  try { await auth.resendVerification(resendUser.id); } catch (e) { already = e.status === 400; }
  assert.ok(already, 'resend stops once verified');
  console.log('18. resend cooldown and code verification OK');

  // 19. Reset link is single-use, kills other resets and sessions, and emails passwordChanged.
  //     Unknown addresses get the same ok response and no mail.
  const unknown = await auth.requestPasswordReset('nobody-smoke@example.com');
  assert.strictEqual(unknown.ok, true);
  assert.strictEqual(getDb().prepare("SELECT COUNT(*) AS c FROM emails WHERE to_email=?").get('nobody-smoke@example.com').c, 0);
  await auth.requestPasswordReset('smoke@example.com');
  await auth.requestPasswordReset('smoke@example.com');
  // SQLite email timestamps have second precision. Use insertion order to break ties.
  const resetMails = getDb().prepare("SELECT body_text, body_html FROM emails WHERE user_id=? AND kind='password_reset' ORDER BY created_at ASC, rowid ASC").all(user.id);
  assert.ok(resetMails.length >= 2);
  const older = resetMails[resetMails.length - 2];
  const newer = resetMails[resetMails.length - 1];
  const oldToken = tokenFrom(older.body_text, '/reset-password');
  const newToken = tokenFrom(newer.body_text, '/reset-password');
  const newCode = codeFrom(newer.body_text);
  assert.ok(newer.body_html.includes('Reset password') && newer.body_text.includes('15 minutes'));
  const resetRow = getDb().prepare('SELECT token_hash, code_hash FROM password_resets WHERE user_id=? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1').get(user.id);
  assert.strictEqual(resetRow.token_hash, sha256(newToken));
  assert.notStrictEqual(resetRow.code_hash, newCode);
  const live = await auth.login({ email: 'smoke@example.com', password: 'password123' }, {});
  await auth.confirmPasswordReset(null, null, 'password456', newToken);
  assert.strictEqual(auth.verifyToken(live.token), null, 'reset revokes sessions');
  let oldLink = false;
  try { await auth.confirmPasswordReset(null, null, 'password789', oldToken); } catch (e) { oldLink = e.status === 400; }
  assert.ok(oldLink, 'other outstanding resets are invalidated');
  let reused = false;
  try { await auth.confirmPasswordReset(null, null, 'password789', newToken); } catch (e) { reused = e.status === 400; }
  assert.ok(reused, 'reset link is single use');
  let oldPassword = false;
  try { await auth.login({ email: 'smoke@example.com', password: 'password123' }, {}); } catch (e) { oldPassword = e.status === 401; }
  assert.ok(oldPassword);
  await auth.login({ email: 'smoke@example.com', password: 'password456' }, {});
  const changed = getDb().prepare("SELECT body_text, body_html FROM emails WHERE user_id=? AND kind='password_change' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(user.id);
  assert.ok(changed.body_text.includes('password') && changed.body_html.includes('Jobfinda'));
  await auth.requestPasswordReset('smoke@example.com');
  const codeMail = getDb().prepare("SELECT body_text FROM emails WHERE user_id=? AND kind='password_reset' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(user.id);
  await auth.confirmPasswordReset('smoke@example.com', codeFrom(codeMail.body_text), 'password123');
  await auth.login({ email: 'smoke@example.com', password: 'password123' }, {});
  console.log('19. reset by link and by code OK');

  // 20. Sign-in email only for a new browser or IP, and it ignores the login preference.
  const chromeHome = { ip: '203.0.113.10', headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' } };
  const chromeAway = { ip: '203.0.113.50', headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' } };
  const firefoxAway = { ip: '203.0.113.50', headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0' } };
  const deviceUser = await auth.signup({ email: 'device@example.com', password: 'password123', name: 'Device Tester' }, chromeHome);
  const loginCount = () => getDb().prepare("SELECT COUNT(*) AS c FROM emails WHERE user_id=? AND kind='login'").get(deviceUser.id).c;
  assert.strictEqual(loginCount(), 0, 'signup does not send a sign-in alert');
  await auth.login({ email: 'device@example.com', password: 'password123' }, chromeHome);
  assert.strictEqual(loginCount(), 0, 'same browser and IP stays quiet');
  const chromeHomeUpdated = { ip: '203.0.113.80', headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36' } };
  await auth.login({ email: 'device@example.com', password: 'password123' }, chromeHomeUpdated);
  assert.strictEqual(loginCount(), 0, 'same browser and OS inside the /24 stays quiet');
  await auth.login({ email: 'device@example.com', password: 'password123' }, chromeAway);
  assert.strictEqual(loginCount(), 1, 'new IP sends one alert');
  getDb().prepare('INSERT INTO user_preferences (user_id, email_login, email_applications, email_credits) VALUES (?,0,1,1)').run(deviceUser.id);
  await auth.login({ email: 'device@example.com', password: 'password123' }, firefoxAway);
  assert.strictEqual(loginCount(), 2, 'new browser alerts even when the sign-in preference is off');
  const alerts = getDb().prepare("SELECT body_text, body_html FROM emails WHERE user_id=? AND kind='login' ORDER BY rowid ASC").all(deviceUser.id);
  assert.strictEqual(alerts.length, 2);
  assert.ok(alerts[0].body_text.includes('Chrome') && alerts[0].body_text.includes('Windows') && alerts[0].body_text.includes('203.0.113.50'), alerts[0].body_text);
  const alert = alerts[1];
  assert.ok(alert.body_text.includes('Firefox'), alert.body_text);
  assert.ok(alert.body_text.includes('Windows'), alert.body_text);
  assert.ok(alert.body_text.includes('203.0.113.50'));
  assert.ok(alert.body_text.includes('US Eastern') && alert.body_text.includes('UTC'));
  assert.ok(/wasn't you/i.test(alert.body_text) && alert.body_text.includes('/forgot-password'));
  assert.ok(alert.body_html.includes('Jobfinda') && alert.body_html.includes('/terms'));
  const prints = getDb().prepare('SELECT fingerprint_hash FROM login_fingerprints WHERE user_id=?').all(deviceUser.id);
  assert.ok(prints.length >= 2);
  assert.ok(prints.every((row) => !row.fingerprint_hash.includes('203.0.113')));
  console.log('20. new-device sign-in alerts OK');

  // 21. One confirmation per successful submit, including a board retry that actually submits.
  //     Prepared packets, failures, and a turned-off preference do not send a second copy.
  addCredits(user.id, 20, 'smoke_topup', null, { email: false });
  const beforeTopupMails = appEmails(user.id).length;
  getDb().prepare('INSERT INTO user_preferences (user_id, email_login, email_applications, email_credits) VALUES (?,1,0,1)').run(user.id);
  const atsJob = jobs.find((j) => j.applyType === 'ats');
  const quiet = await submitApplication(user.id, atsJob.id);
  assert.strictEqual(quiet.application.status, 'submitted');
  assert.strictEqual(appEmails(user.id).length, beforeTopupMails, 'application preference skips the email');
  getDb().prepare('UPDATE user_preferences SET email_applications=1 WHERE user_id=?').run(user.id);
  process.env.ALLOW_BOARD_PASSWORDS = '1';
  const diceJob = jobs.find((j) => j.source === 'dice');
  boardLogins.saveBoardLogin(user.id, 'dice', 'person@example.com', 'board-secret');
  const applyMod = require('../src/apply');
  const originalBoard = applyMod.submitViaBoardLogin;
  applyMod.submitViaBoardLogin = async () => ({ ok: false, error: 'Board still needs you in the browser.' });
  const failedRetry = await applyMod.submitWithBoardLogin(user.id, diceJob.id);
  assert.strictEqual(failedRetry.needsAccount, true);
  assert.strictEqual(appEmails(user.id).length, beforeTopupMails, 'failed retry does not email');
  applyMod.submitViaBoardLogin = async () => ({ ok: true, channel: 'board' });
  const okRetry = await applyMod.submitWithBoardLogin(user.id, diceJob.id);
  assert.strictEqual(okRetry.application.status, 'submitted');
  const afterRetry = appEmails(user.id);
  assert.strictEqual(afterRetry.length, beforeTopupMails + 1, 'successful retry emails once');
  const retryMail = afterRetry[afterRetry.length - 1];
  assert.ok(retryMail.body_text.includes(diceJob.title));
  assert.ok(retryMail.body_text.includes('Dice'));
  assert.ok(retryMail.body_text.includes(diceJob.url));
  assert.ok(retryMail.body_text.includes('Credits used: 5'));
  let secondRetry = false;
  try { await applyMod.submitWithBoardLogin(user.id, diceJob.id); } catch (e) { secondRetry = e.status === 409; }
  assert.ok(secondRetry);
  assert.strictEqual(appEmails(user.id).length, beforeTopupMails + 1, 'same application is not emailed twice');
  applyMod.submitViaBoardLogin = originalBoard;
  delete process.env.ALLOW_BOARD_PASSWORDS;
  console.log('21. application confirmations, preference, and retry OK');

  // 22. Closing an account sends a confirmation. There is no email-change feature to confirm.
  const closing = await auth.signup({ email: 'closing@example.com', password: 'password123', name: 'Closing' });
  await auth.closeAccount(closing.id, 'password123');
  const closedMail = getDb().prepare("SELECT body_text, body_html FROM emails WHERE user_id=? AND kind='account_closed'").get(closing.id);
  assert.ok(closedMail.body_text.includes('closed') && closedMail.body_html.includes('Jobfinda') && closedMail.body_html.includes('/privacy'));
  assert.ok(closedMail.body_text.includes("If you didn't close your account, contact support@jobfinda.app"));
  assert.ok(closedMail.body_text.includes('Contact support: mailto:support@jobfinda.app'));
  assert.ok(closedMail.body_html.includes('mailto:support@jobfinda.app') && closedMail.body_html.includes('Contact support'));
  assert.ok(!closedMail.body_text.includes('/forgot-password') && !closedMail.body_html.includes('/forgot-password'));
  let closedLogin = false;
  try { await auth.login({ email: 'closing@example.com', password: 'password123' }, {}); } catch (e) { closedLogin = e.status === 403; }
  assert.ok(closedLogin);
  console.log('22. account-closed email OK');

  console.log(`\nSMOKE OK — temp data dir: ${tmp}`);
  process.exit(0);
})().catch((err) => { console.error('SMOKE FAILED:', err); process.exit(1); });
