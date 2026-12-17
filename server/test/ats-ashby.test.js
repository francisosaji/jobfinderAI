'use strict';
/**
 * Ashby question mapping and ATS diagnostics.
 * Uses a saved HTML fixture. No browser and no network.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const test = require('node:test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobfinda-ashby-'));
process.env.DATA_DIR = tmp;
process.env.DATABASE_PATH = path.join(tmp, 'ashby.db');
process.env.JWT_SECRET = 'ashby-test-secret';
process.env.EMAIL_MODE = 'test';
process.env.JOB_PROVIDER = 'demo';
process.env.ATS_AUTOSUBMIT = 'true';

const { JSDOM } = require('jsdom');
const { extractFormQuestions, browserNavigationPlan, FORM_WAIT_MS } = require('../src/ats/browser');
const { mapFields, questionKey } = require('../src/ats/mapFields');
const { logAts, trimAtsError, makeAtsDiagnostics, diagnosticsFromBrowserResult } = require('../src/ats/diagnostics');
const { decideAtsOutcome } = require('../src/ats/submit');

function questionsFromHtml(html) {
  const dom = new JSDOM(html);
  return extractFormQuestions(dom.window.document);
}

const fixtureHtml = fs.readFileSync(path.join(__dirname, 'fixtures/ashby-application.html'), 'utf8');

test('ashby navigation waits for rendered fields instead of a fixed sleep', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/ats/browser.js'), 'utf8');
  assert.strictEqual(FORM_WAIT_MS, 15000);
  const plan = browserNavigationPlan('https://jobs.ashbyhq.com/plaid/bc64da24-0699-4611-8e62-49ffafe2a3e9/application');
  assert.strictEqual(plan.waitUntil, 'domcontentloaded');
  assert.strictEqual(plan.timeoutMs, 15000);
  assert.strictEqual(plan.selector, '.ashby-application-form-field-entry');
  const other = browserNavigationPlan('https://job-boards.greenhouse.io/acme/jobs/1');
  assert.match(other.selector, /input/);
  assert.doesNotMatch(src, /setTimeout\(r, 1200\)/);
  assert.match(src, /waitForSelector\(plan\.selector/);
  assert.match(src, /waitUntil: plan\.waitUntil/);
});

test('ashby fixture maps controls and ignores hidden recaptcha fields', () => {
  const questions = questionsFromHtml(fixtureHtml);
  const byLabel = Object.fromEntries(questions.map((q) => [q.label, q]));
  assert.strictEqual(questions.length, 11, questions.map((q) => q.label).join(' | '));
  assert.strictEqual(byLabel.Resume.type, 'file');
  assert.strictEqual(byLabel.Resume.required, true);
  assert.strictEqual(byLabel.Resume.name, '_systemfield_resume');
  assert.strictEqual(byLabel.Name.type, 'text');
  assert.strictEqual(byLabel.Email.required, true);
  assert.strictEqual(byLabel.Phone.required, true);
  assert.strictEqual(byLabel.Location.type, 'text');
  assert.strictEqual(byLabel.Location.name, '_systemfield_location');
  assert.strictEqual(byLabel.Location.required, true);
  assert.strictEqual(byLabel['Current company'].required, false);
  for (const label of [
    'Have you previously worked at Plaid?',
    'Will you now or in the future require sponsorship for employment visa status?',
    'Are you able to work 3 days per week in the office?',
  ]) {
    assert.strictEqual(byLabel[label].type, 'select', label);
    assert.strictEqual(byLabel[label].required, true, label);
    assert.deepEqual(byLabel[label].options.map((o) => o.label), ['Yes', 'No']);
  }
  const languages = byLabel['Which programming languages do you use?'];
  assert.strictEqual(languages.required, true);
  assert.deepEqual(languages.options.map((o) => o.label), ['Python', 'Go', 'Rust']);
  const rating = byLabel['How would you rate your experience with threat modeling?'];
  assert.strictEqual(rating.required, true);
  assert.deepEqual(rating.options.map((o) => o.value), ['1', '2', '3', '4', '5']);
  const blob = JSON.stringify(questions);
  assert.doesNotMatch(blob, /g-recaptcha-response|recaptcha\.net|_csrf|autofill_resume|Submit Application/i);
});

test('non-ashby fields still parse and hidden captcha fields are skipped', () => {
  const questions = questionsFromHtml(`<form>
    <label for="email">Email</label>
    <input id="email" name="email" type="email" required />
    <input type="hidden" name="_csrf" value="secret" />
    <textarea name="g-recaptcha-response" id="g-recaptcha-response"></textarea>
  </form>`);
  assert.deepStrictEqual(questions.map((q) => q.name), ['email']);
  assert.strictEqual(questions[0].required, true);
  assert.strictEqual(questions[0].label, 'Email');
});

test('ashby mapping asks instead of inventing eligibility or prior-employment answers', () => {
  const questions = questionsFromHtml(fixtureHtml);
  const mapped = mapFields(questions, {
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    phone: '',
    location: 'Boston, MA',
    resumePath: '',
  });
  const answered = Object.fromEntries(mapped.answers.map((a) => [a.key, a.value]));
  assert.strictEqual(answered.full_name, 'Ada Lovelace');
  assert.strictEqual(answered.email, 'ada@example.com');
  assert.strictEqual(answered.location, 'Boston, MA');
  assert.strictEqual(mapped.answers.some((a) => a.key === 'prior_employment' || a.key === 'sponsorship' || a.key === 'work_authorization'), false);
  assert.strictEqual(mapped.answers.some((a) => a.value === 'Yes' || a.value === 'No'), false);
  const unknown = mapped.unknownRequired.map((q) => q.key);
  assert.ok(unknown.includes('phone'));
  assert.ok(unknown.includes('resume'));
  assert.ok(unknown.includes('prior_employment'));
  assert.ok(unknown.includes('sponsorship'));
  assert.ok(unknown.includes('q:are_you_able_to_work_3_days_per_week_in_the_office'));
  assert.ok(unknown.includes('q:which_programming_languages_do_you_use'));
  assert.ok(unknown.includes('q:how_would_you_rate_your_experience_with_threat_modeling'));
  assert.strictEqual(unknown.includes('q:current_company'), false);
  assert.match(mapped.unknownRequired.find((q) => q.key === 'prior_employment').prompt, /won’t guess/i);
  assert.match(mapped.unknownRequired.find((q) => q.key === 'sponsorship').prompt, /prior-employment|sponsorship/i);

  const office = questions.find((q) => /3 days/i.test(q.label));
  const again = mapFields(questions, {
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    phone: '555-0100',
    location: 'Boston, MA',
    resumePath: '/tmp/resume.pdf',
    resumeName: 'resume.pdf',
    savedAnswers: {
      prior_employment: 'No',
      sponsorship: 'No',
      [questionKey(office)]: 'Yes',
    },
  });
  assert.strictEqual(again.unknownRequired.some((q) => q.key === 'prior_employment'), false);
  assert.strictEqual(again.unknownRequired.some((q) => q.key === 'sponsorship'), false);
  assert.strictEqual(again.unknownRequired.some((q) => /3 days/i.test(q.label)), false);
  assert.strictEqual(again.answers.find((a) => a.key === 'prior_employment').optionValue, 'No');
  assert.strictEqual(again.answers.find((a) => a.key === 'sponsorship').optionValue, 'No');
  assert.strictEqual(again.answers.find((a) => a.key === questionKey(office)).optionValue, 'Yes');
  assert.ok(again.unknownRequired.some((q) => /programming languages/i.test(q.label)));
});

test('diagnostics keep a reason code and strip personal data', () => {
  const captcha = diagnosticsFromBrowserResult({ captcha: true });
  assert.strictEqual(captcha.stage, 'captcha');
  assert.strictEqual(captcha.reason, 'captcha');
  assert.deepEqual(captcha.counts, {});
  const down = diagnosticsFromBrowserResult({ browserUnavailable: true });
  assert.strictEqual(down.stage, 'browser_launch');
  assert.strictEqual(down.reason, 'browser_unavailable');
  const robots = diagnosticsFromBrowserResult({ robotsBlocked: true });
  assert.strictEqual(robots.reason, 'robots_blocked');
  assert.strictEqual(robots.stage, 'robots');
  const confirmed = diagnosticsFromBrowserResult({ ok: true, confirmed: true });
  assert.strictEqual(confirmed.stage, 'confirmation');
  assert.strictEqual(confirmed.reason, 'confirmed');
  const failed = diagnosticsFromBrowserResult({
    unrecognized: true,
    error: 'timeout for ada@example.com phone 555-010-9999 ' + 'x'.repeat(400),
  });
  assert.strictEqual(failed.stage, 'submit');
  assert.strictEqual(failed.reason, 'unrecognized');
  assert.ok(failed.error.length <= 200);
  assert.doesNotMatch(failed.error, /ada@example\.com/);
  assert.doesNotMatch(failed.error, /555-010-9999/);
  assert.strictEqual(trimAtsError('see /home/ada/resume.pdf'), 'see /home/[redacted]/resume.pdf');
  const made = makeAtsDiagnostics({
    stage: 'navigation', reason: 'form_timeout', counts: { questions: 0, status: 0 }, error: 'waiting',
  });
  assert.strictEqual(made.stage, 'navigation');
  assert.strictEqual(made.reason, 'form_timeout');
  assert.strictEqual(made.counts.questions, 0);
  assert.strictEqual(made.counts.status, 0);
  assert.strictEqual(made.error, 'waiting');

  const off = decideAtsOutcome({ atsType: 'ashby', enabled: false, unknownRequired: [] });
  assert.strictEqual(off.action, 'needs_click');
  assert.match(off.reason, /Automatic submit is turned off on this server/);
  assert.doesNotMatch(off.reason, /ATS_AUTOSUBMIT/);
  const shown = decideAtsOutcome({ atsType: 'ashby', enabled: true, unknownRequired: [], browserResult: { captcha: true } });
  assert.match(shown.reason, /showed a captcha/);
  assert.doesNotMatch(shown.reason, /solve|bypass/i);

  const logs = [];
  const orig = console.error;
  console.error = (...args) => logs.push(args.join(' '));
  try {
    logAts('error', {
      applicationId: 'app_1',
      atsType: 'ashby',
      stage: 'navigation',
      result: 'error',
      reason: 'navigation_failed',
      counts: { status: 500 },
      error: 'net down ada@example.com',
    });
  } finally {
    console.error = orig;
  }
  assert.strictEqual(logs.length, 1);
  assert.match(logs[0], /^\[ats\] application=app_1 ats=ashby stage=navigation result=error reason=navigation_failed status=500/);
  assert.doesNotMatch(logs[0], /ada@example\.com/);
});

test('required ashby questions are asked before a browser submit is launched', async () => {
  const { initDb, getDb } = require('../src/db');
  initDb();
  const auth = require('../src/auth');
  const { submitApplication } = require('../src/apply');
  const { setBrowserSubmitter } = require('../src/ats/submit');
  const user = await auth.signup({ email: 'ashby@example.com', password: 'password123', name: 'Ada Lovelace' });
  getDb().prepare('UPDATE users SET email_verified_at=? WHERE id=?').run(new Date().toISOString(), user.id);
  const questions = questionsFromHtml(fixtureHtml);
  getDb().prepare(`INSERT INTO jobs (id, external_id, source, title, company, location, url, apply_type, description, raw_json)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
    'job-plaid', 'job-plaid', 'ashby', 'AI Security Engineer', 'Plaid', 'San Francisco, CA',
    'https://jobs.ashbyhq.com/plaid/bc64da24-0699-4611-8e62-49ffafe2a3e9/application',
    'ats', 'Security role.',
    JSON.stringify({
      atsType: 'ashby',
      canAutoSubmit: true,
      applyUrl: 'https://jobs.ashbyhq.com/plaid/bc64da24-0699-4611-8e62-49ffafe2a3e9/application',
      atsQuestions: questions,
      boardToken: 'plaid',
      atsJobId: 'bc64da24-0699-4611-8e62-49ffafe2a3e9',
    }),
  );
  let launched = false;
  setBrowserSubmitter(async () => {
    launched = true;
    return { ok: true, confirmed: true, confirmationText: 'should not run' };
  });
  const logs = [];
  const origLog = console.log;
  const origErr = console.error;
  console.log = (...args) => { logs.push(args.join(' ')); };
  console.error = (...args) => { logs.push(args.join(' ')); };
  try {
    const result = await submitApplication(user.id, 'job-plaid');
    const atsLogs = logs.filter((line) => line.startsWith('[ats]'));
    assert.ok(atsLogs.length >= 1);
    assert.ok(atsLogs.every((line) => line.includes(`application=${result.application.id}`) && line.includes('ats=ashby')));
    assert.ok(atsLogs.some((line) => line.includes('stage=submit') && line.includes('reason=unmapped_required')));
    assert.ok(atsLogs.every((line) => !/ada@example|Lovelace|555-/.test(line)));
    assert.strictEqual(launched, false);
    assert.strictEqual(result.needsAnswers, true);
    assert.strictEqual(result.needsClick, false);
    assert.strictEqual(result.application.status, 'needs_answers');
    assert.strictEqual(result.application.creditsCharged, 0);
    assert.ok(result.questions.some((q) => q.key === 'prior_employment'));
    assert.ok(result.questions.some((q) => q.key === 'sponsorship'));
    const diag = result.application.packet.atsDiagnostics;
    assert.strictEqual(diag.stage, 'mapping');
    assert.strictEqual(diag.reason, 'unmapped_required');
    assert.ok(diag.counts.requiredUnmapped >= 1);
    assert.strictEqual(diag.error, undefined);
    assert.doesNotMatch(JSON.stringify(diag), /ada@example|Lovelace|resume/i);
    assert.doesNotMatch(result.explanation, /ATS_AUTOSUBMIT/);
    assert.doesNotMatch(result.explanation, /could not complete/i);
  } finally {
    console.log = origLog;
    console.error = origErr;
    setBrowserSubmitter(null);
  }
});
