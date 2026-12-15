'use strict';
/**
 * Phase 0 + Phase 1 tests for the auto-apply engine fix.
 *
 * - decideAtsOutcome decision table (every gate in the ATS submit path)
 * - submission_claims expiry (a crash can never lock a user out forever)
 * - application_answers validation (consent text is never stored as a
 *   phone number or a city again) and quarantine surfacing
 * - resumeParse date extraction and the dates_unreadable warning
 * - autosubmit readiness (flag off -> not ready, no browser launch)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const test = require('node:test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobfinda-auto-apply-'));
process.env.DATA_DIR = tmp;
process.env.DATABASE_PATH = path.join(tmp, 'auto-apply.db');
process.env.JWT_SECRET = 'test-secret';
process.env.EMAIL_MODE = 'test';
process.env.JOB_PROVIDER = 'demo';
delete process.env.ATS_AUTOSUBMIT;
delete process.env.GREENHOUSE_BOARDS;
delete process.env.LEVER_BOARDS;
delete process.env.ASHBY_BOARDS;

const { decideAtsOutcome } = require('../src/ats/submit');
const {
  saveAnswer, saveAnswers, answersMap, quarantinedAnswers, listAnswers,
} = require('../src/ats/answers');
const { initDb, getDb, nowIso } = require('../src/db');
initDb();
// application_answers / resumes reference users(id) — seed the test users.
getDb().prepare("INSERT INTO users (id, email, password_hash) VALUES ('u1','u1@example.invalid','x'),('u-answers','a@example.invalid','x'),('u-answers-ok','b@example.invalid','x'),('u-quarantine','c@example.invalid','x'),('u-parse','d@example.invalid','x')").run();
const { recoverInterruptedRuns } = require('../src/bulkApply');
const {
  parseResumeText, parseResumeRow, parseDateRange, parseDate,
} = require('../src/resumeParse');
const { checkAutosubmitReady, resetAutosubmitCache } = require('../src/ats/readiness');
const { listStructuredProfile, saveStructuredProfile } = require('../src/structuredProfile');

// ---- decideAtsOutcome decision table ----

test('decideAtsOutcome: unknown required questions pause the submit (ask)', () => {
  const out = decideAtsOutcome({
    atsType: 'greenhouse', enabled: true, unknownRequired: [
      { key: 'q:visa', label: 'Do you need a visa?', prompt: 'I need your answer to "Do you need a visa?".' },
    ],
  });
  assert.equal(out.action, 'ask');
  assert.equal(out.questions.length, 1);
  assert.match(out.reason, /visa/i);
});

test('decideAtsOutcome: workday and non-direct ATS are never auto-submitted', () => {
  for (const atsType of ['workday', 'other']) {
    const out = decideAtsOutcome({ atsType, enabled: true, unknownRequired: [] });
    assert.equal(out.action, 'needs_click', atsType);
    assert.match(out.reason, /needs your click/i);
  }
});

test('decideAtsOutcome: autosubmit off holds the packet, charges nothing', () => {
  const out = decideAtsOutcome({ atsType: 'greenhouse', enabled: false, unknownRequired: [] });
  assert.equal(out.action, 'needs_click');
  assert.match(out.reason, /turned off/i);
});

test('decideAtsOutcome: a live browser session holds, it does not submit', () => {
  const out = decideAtsOutcome({
    atsType: 'greenhouse', enabled: true,
    browserResult: { live: true, liveKind: 'captcha' }, unknownRequired: [],
  });
  assert.equal(out.action, 'needs_live');
  assert.equal(out.liveKind, 'captcha');
});

test('decideAtsOutcome: browser unavailable, captcha, login wall and unrecognised forms all hold', () => {
  const cases = [
    [{ browserUnavailable: true }, /not available/i],
    [{ captcha: true }, /captcha/i],
    [{ loginWall: true }, /login/i],
    [{ unrecognized: true }, /could not complete/i],
    [{ ok: false, confirmed: false }, /could not complete/i],
  ];
  for (const [browserResult, pattern] of cases) {
    const out = decideAtsOutcome({ atsType: 'lever', enabled: true, browserResult, unknownRequired: [] });
    assert.equal(out.action, 'needs_click', JSON.stringify(browserResult));
    assert.match(out.reason, pattern, JSON.stringify(browserResult));
  }
});

test('decideAtsOutcome: a confirmed browser result is the only submitted outcome', () => {
  const out = decideAtsOutcome({
    atsType: 'ashby', enabled: true,
    browserResult: { ok: true, confirmed: true, confirmationText: 'Application submitted!' },
    unknownRequired: [],
  });
  assert.equal(out.action, 'submitted');
  assert.equal(out.confirmation.text, 'Application submitted!');
});

// ---- submission_claims expiry ----

test('submission_claims: one claim per (user, job), expired claims are swept', () => {
  const d = getDb();
  const past = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const future = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  d.prepare('INSERT INTO submission_claims VALUES (?,?,?,?)').run('u1', 'job-a', nowIso(), past);
  d.prepare('INSERT INTO submission_claims VALUES (?,?,?,?)').run('u1', 'job-b', nowIso(), future);
  // Same user, second job: the old PK (user_id only) would have blocked this.
  d.prepare('INSERT INTO submission_claims VALUES (?,?,?,?)').run('u1', 'job-c', nowIso(), future);
  assert.equal(d.prepare('SELECT COUNT(*) AS n FROM submission_claims WHERE user_id=?').get('u1').n, 3);
  recoverInterruptedRuns();
  const remaining = d.prepare('SELECT job_id FROM submission_claims WHERE user_id=? ORDER BY job_id').all('u1').map((r) => r.job_id);
  assert.deepEqual(remaining, ['job-b', 'job-c']);
  // After the sweep a fresh claim for the expired job succeeds.
  const claim = d.prepare('INSERT OR IGNORE INTO submission_claims VALUES (?,?,?,?)').run('u1', 'job-a', nowIso(), future);
  assert.equal(claim.changes, 1);
  d.prepare('DELETE FROM submission_claims WHERE user_id=?').run('u1');
});

// ---- application_answers validation + quarantine ----

test('answers: consent text is rejected as a phone number or a city', () => {
  const userId = 'u-answers';
  for (const [key, value] of [
    ['phone', 'Yes - I consent to receiving text messages'],
    ['phone', 'I agree to these expectations'],
    ['location', 'I agree to these expectations'],
    ['location', 'Yes - I consent to receiving text messages'],
  ]) {
    assert.throws(
      () => saveAnswer(userId, key, value),
      (err) => err.status === 400 && err.field === key,
      `${key} = ${value}`,
    );
  }
  assert.deepEqual(listAnswers(userId), []);
});

test('answers: valid phone and location are stored; unknown keys are rejected', () => {
  const userId = 'u-answers-ok';
  saveAnswer(userId, 'phone', '+1 317-389-3134');
  saveAnswer(userId, 'location', 'Indianapolis, IN');
  saveAnswer(userId, 'work_authorization', 'Yes');
  saveAnswer(userId, 'q:do_you_need_a_visa', 'No');
  const map = answersMap(userId, null);
  assert.equal(map.phone, '+1 317-389-3134');
  assert.equal(map.location, 'Indianapolis, IN');
  assert.throws(() => saveAnswer(userId, 'favorite_color', 'blue'), (err) => err.status === 400);
  assert.throws(() => saveAnswers(userId, { phone: 'not a number' }), (err) => err.status === 400 && err.field === 'phone');
});

test('answers: legacy corrupted rows are quarantined, never auto-filled', () => {
  const userId = 'u-quarantine';
  const d = getDb();
  // Bypass saveAnswer (which now rejects these) to simulate the Dec 15 rows.
  d.prepare('INSERT INTO application_answers (user_id, question_key, answer, updated_at) VALUES (?,?,?,?)')
    .run(userId, 'phone', 'Yes - I consent to receiving text messages', nowIso());
  d.prepare('INSERT INTO application_answers (user_id, question_key, answer, updated_at) VALUES (?,?,?,?)')
    .run(userId, 'location', 'I agree to these expectations', nowIso());
  d.prepare('INSERT INTO application_answers (user_id, question_key, answer, updated_at) VALUES (?,?,?,?)')
    .run(userId, 'linkedin', 'https://www.linkedin.com/in/example', nowIso());
  const map = answersMap(userId, null);
  assert.equal(map.phone, undefined, 'corrupted phone must not be returned for form filling');
  assert.equal(map.location, undefined, 'corrupted location must not be returned for form filling');
  assert.equal(map.linkedin, 'https://www.linkedin.com/in/example');
  const quarantined = quarantinedAnswers(userId);
  assert.equal(quarantined.length, 2);
  assert.deepEqual(quarantined.map((r) => r.key).sort(), ['location', 'phone']);
  assert.ok(quarantined.every((r) => typeof r.reason === 'string' && r.reason.length > 0));
});

// ---- resumeParse ----

const SAMPLE_RESUME = `Francis Osaji
Cybersecurity Lead | Cloud Security Engineer
Indiana, USA | 317-389-3134 | donfrancis89@gmail.com

PROFESSIONAL SUMMARY
Cybersecurity Lead with 14+ years of experience securing fintech and cloud environments.

PROFESSIONAL EXPERIENCE
Cyber Security Engineer | RockPay Inc.
Jan 2022 - Present
Lead application and cloud security for a fintech platform on AWS.

Cybersecurity Analyst | Systemdigits Inc.
Mar 2019 - Dec 2021
Performed enterprise vulnerability assessments and penetration tests.

EDUCATION
PhD, Information Security — University of the Cumberlands
2018 - 2021
MBA — Rasmussen University
2016 - 2018
MS, Cybersecurity — Grand Canyon University
2014 - 2016

CERTIFICATIONS
CISM (ISACA)
AWS Certified Security – Specialty
CompTIA Security+
`;

test('resumeParse: extracts education and employment with dates', () => {
  const parsed = parseResumeText(SAMPLE_RESUME);
  assert.deepEqual(parsed.warnings, []);
  assert.ok(parsed.confidence >= 0.8, `confidence ${parsed.confidence}`);
  assert.equal(parsed.education.length, 3);
  const phd = parsed.education.find((e) => /phd/i.test(e.degree || ''));
  assert.ok(phd, 'PhD entry found');
  assert.equal(phd.school, 'University of the Cumberlands');
  assert.equal(phd.startDate, '2018');
  assert.equal(phd.endDate, '2021');
  assert.equal(parsed.employment.length, 2);
  const rockpay = parsed.employment.find((e) => /rockpay/i.test(e.employer || ''));
  assert.ok(rockpay, 'RockPay entry found');
  assert.match(rockpay.title || '', /Cyber Security Engineer/i);
  assert.equal(rockpay.startDate, '2022-01');
  assert.equal(rockpay.current, true);
  assert.ok(parsed.certifications.length >= 2);
});

test('resumeParse: date ranges parse across formats', () => {
  assert.deepEqual(parseDateRange('Jan 2020 – Present'), { startDate: '2020-01', endDate: null, current: true });
  assert.deepEqual(parseDateRange('2019–2022'), { startDate: '2019', endDate: '2022', current: false });
  assert.deepEqual(parseDateRange('01/2020 - 12/2022'), { startDate: '2020-01', endDate: '2022-12', current: false });
  assert.equal(parseDate('March 2018'), '2018-03');
  assert.equal(parseDate('2021'), '2021');
});

test('resumeParse: garbled dates raise dates_unreadable instead of inventing dates', () => {
  const garbled = `Francis Osaji
PROFESSIONAL EXPERIENCE
Founder | Defentra.ai
•&W6Vç@
Designed and built an AI-assisted security platform.

Cyber Security Engineer | RockPay Inc.
“##Bb&W6Vç@
Lead application security for a fintech platform.

EDUCATION
PhD, Information Security — University of the Cumberlands
“##"b##P
MBA — Rasmussen University
“##"b##@
`;
  const parsed = parseResumeText(garbled);
  assert.ok(parsed.warnings.includes('dates_unreadable'), `warnings: ${parsed.warnings.join(',')}`);
  assert.ok(parsed.confidence < 0.8, `confidence ${parsed.confidence}`);
  const phd = parsed.education.find((e) => /phd/i.test(e.degree || ''));
  assert.ok(phd, 'PhD entry still found');
  assert.equal(phd.startDate, null, 'no date is invented');
  assert.equal(phd.endDate, null);
  assert.ok(parsed.employment.some((e) => /defentra/i.test(e.employer || '')));
});

test('resumeParse: parsed rows persist to the resume record', async () => {
  const d = getDb();
  d.prepare('INSERT INTO resumes (id, user_id, original_name, mime_type, text_content) VALUES (?,?,?,?,?)')
    .run('res-parse-1', 'u-parse', 'Resume.pdf', 'application/pdf', SAMPLE_RESUME);
  const out = await parseResumeRow('res-parse-1');
  assert.equal(out.parseWarnings.length, 0);
  assert.ok(out.parseConfidence >= 0.8);
  assert.equal(out.parsed.education.length, 3);
  const stored = d.prepare('SELECT parsed_json, parse_confidence, parse_warnings FROM resumes WHERE id=?').get('res-parse-1');
  assert.equal(JSON.parse(stored.parsed_json).employment.length, 2);
  assert.equal(stored.parse_confidence, out.parseConfidence);
  assert.equal(stored.parse_warnings, '[]');
});

// ---- structured profile ----

test('structured profile: saves education/employment and creates the profile row when missing', () => {
  const userId = 'u-structured';
  getDb().prepare("INSERT INTO users (id, email, password_hash) VALUES (?,'s@example.invalid','x')").run(userId);
  // No profiles row exists for this user yet (fresh signup).
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM profiles WHERE user_id=?').get(userId).n, 0);
  const saved = saveStructuredProfile(userId, {
    education: [{ school: 'University of the Cumberlands', degree: 'PhD', field: 'Information Security', startDate: '2018', endDate: '2021' }],
    employment: [{ employer: 'RockPay Inc.', title: 'Cyber Security Engineer', startDate: '2022-01', current: true }],
    consents: { text_messages: true },
    preferredName: 'Francis', relocationWilling: 'no', workAuthorization: 'yes', sponsorship: 'no',
  });
  assert.equal(saved.education.length, 1);
  assert.equal(saved.employment[0].employer, 'RockPay Inc.');
  assert.equal(saved.consents.text_messages, true);
  assert.equal(saved.preferredName, 'Francis');
  assert.equal(saved.relocationWilling, 'no');
  assert.equal(saved.workAuthorization, 'yes');
  assert.equal(saved.sponsorship, 'no');
  const again = listStructuredProfile(userId);
  assert.equal(again.preferredName, 'Francis');
  assert.equal(again.employment[0].current, true);
  assert.throws(
    () => saveStructuredProfile(userId, { education: [{ school: 'X', startDate: '2022', endDate: '2020' }], employment: [] }),
    (err) => err.status === 400,
  );
  assert.throws(
    () => saveStructuredProfile(userId, { education: [], employment: [], consents: { unknown_consent: true } }),
    (err) => err.status === 400,
  );
});

// ---- readiness ----

test('readiness: autosubmit off means not ready, without launching a browser', async () => {
  delete process.env.ATS_AUTOSUBMIT;
  resetAutosubmitCache();
  const status = await checkAutosubmitReady({ force: true });
  assert.equal(status.autosubmitEnabled, false);
  assert.equal(status.autosubmitReady, false);
  assert.equal(status.reason, 'autosubmit_off');
});

test('readiness: autosubmit on with a launchable Chromium reports ready', async () => {
  process.env.ATS_AUTOSUBMIT = 'true';
  resetAutosubmitCache();
  const status = await checkAutosubmitReady({ force: true });
  assert.equal(status.autosubmitEnabled, true);
  assert.equal(status.autosubmitReady, true, `reason: ${status.reason} ${status.error || ''}`);
  assert.equal(status.browserAvailable, true);
  delete process.env.ATS_AUTOSUBMIT;
  resetAutosubmitCache();
});
