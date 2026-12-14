'use strict';
/**
 * ATS discovery, field mapping, and submit rules.
 * No live application is submitted. The browser submitter is a stub.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const test = require('node:test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobfinda-ats-'));
process.env.DATA_DIR = tmp;
process.env.DATABASE_PATH = path.join(tmp, 'ats.db');
process.env.JWT_SECRET = 'ats-test-secret';
process.env.EMAIL_MODE = 'test';
process.env.JOB_PROVIDER = 'demo';
process.env.ATS_AUTOSUBMIT = 'true';
delete process.env.GREENHOUSE_BOARDS;
delete process.env.LEVER_BOARDS;
delete process.env.ASHBY_BOARDS;
delete process.env.ALLOW_BOARD_PASSWORDS;

const { parseGreenhouseBoard, parseLeverPostings, parseAshbyBoard } = require('../src/ats/parse');
const { parseGreenhouseQuestions, parseLeverForm } = require('../src/ats/forms');
const { mapFields } = require('../src/ats/mapFields');
const { classifyAtsUrl, annotateJob } = require('../src/ats/detect');
const { allDefaultBoards, boardList } = require('../src/ats/boards');
const { robotsAllows, crawlDelayMs } = require('../src/ats/robots');
const { decideAtsOutcome, setBrowserSubmitter } = require('../src/ats/submit');
const { loadPlaywright } = require('../src/ats/browser');
const { dedupeJobs } = require('../src/jobs');

test('curated boards cover tech, healthcare, finance, and security', () => {
  const boards = allDefaultBoards();
  assert.ok(boards.length >= 60, `expected at least 60 boards, got ${boards.length}`);
  const sectors = new Set(boards.map((b) => b.sector));
  for (const sector of ['tech', 'healthcare', 'finance', 'security']) {
    assert.ok(sectors.has(sector), sector);
  }
  assert.ok(boardList('greenhouse').length > 30);
  process.env.GREENHOUSE_BOARDS = 'extra-co';
  assert.ok(boardList('greenhouse').some((b) => b.token === 'extra-co'));
  assert.ok(boardList('greenhouse').some((b) => b.token === 'stripe'));
  process.env.GREENHOUSE_BOARDS = '=only-co';
  assert.deepStrictEqual(boardList('greenhouse').map((b) => b.token), ['only-co']);
  process.env.GREENHOUSE_BOARDS = 'off';
  assert.deepStrictEqual(boardList('greenhouse'), []);
  delete process.env.GREENHOUSE_BOARDS;
});

test('greenhouse parser keeps the full description and drops non-US jobs', () => {
  const long = `${'responsibility '.repeat(700)}`;
  const jobs = parseGreenhouseBoard({
    jobs: [
      {
        id: 1001,
        title: 'Security Analyst',
        company_name: 'Example Security',
        absolute_url: 'https://job-boards.greenhouse.io/examplesecurity/jobs/1001',
        location: { name: 'Austin, TX' },
        updated_at: '2026-12-01T00:00:00Z',
        content: `&lt;p&gt;${long}&lt;/p&gt;`,
      },
      {
        id: 1002,
        title: 'London Nurse',
        company_name: 'Example Security',
        absolute_url: 'https://job-boards.greenhouse.io/examplesecurity/jobs/1002',
        location: { name: 'London, United Kingdom' },
        content: '<p>UK only</p>',
      },
    ],
  }, { token: 'examplesecurity', company: 'Example Security', sector: 'security' });
  assert.strictEqual(jobs.length, 1);
  assert.strictEqual(jobs[0].atsType, 'greenhouse');
  assert.strictEqual(jobs[0].applyUrl, 'https://job-boards.greenhouse.io/examplesecurity/jobs/1001');
  assert.strictEqual(jobs[0].canAutoSubmit, true);
  assert.ok(jobs[0].description.length > 8000, 'description should not be cut at 8000 characters');
  assert.ok(!jobs[0].description.includes('&lt;'));
  assert.ok(jobs[0].description.includes('responsibility'));
});

test('lever and ashby parsers tag the form URL', () => {
  const lever = parseLeverPostings([{
    id: 'abc',
    text: 'Backend Engineer',
    hostedUrl: 'https://jobs.lever.co/example/abc',
    applyUrl: 'https://jobs.lever.co/example/abc/apply',
    categories: { location: 'Remote - US', commitment: 'Full-time' },
    workplaceType: 'remote',
    createdAt: 1700000000000,
    descriptionPlain: 'Build APIs for US customers.',
  }, {
    id: 'uk',
    text: 'Designer',
    applyUrl: 'https://jobs.lever.co/example/uk/apply',
    categories: { location: 'London' },
    descriptionPlain: 'UK',
  }], { token: 'example', company: 'Example', sector: 'tech' });
  assert.strictEqual(lever.length, 1);
  assert.strictEqual(lever[0].source, 'lever');
  assert.strictEqual(lever[0].applyUrl, 'https://jobs.lever.co/example/abc/apply');
  assert.ok(lever[0].description.includes('Build APIs'));

  const ashby = parseAshbyBoard({
    jobs: [{
      id: 'job-1',
      title: 'Nurse Practitioner',
      location: 'Boston, MA',
      isRemote: false,
      applyUrl: 'https://jobs.ashbyhq.com/example/job-1/application',
      descriptionPlain: 'Full clinical description for the posting.',
      compensation: { compensationTiers: [{ components: [{ minValue: 120000, maxValue: 150000 }] }] },
    }, {
      id: 'job-2',
      title: 'Account Executive',
      location: 'Hybrid - London',
      applyUrl: 'https://jobs.ashbyhq.com/example/job-2/application',
      descriptionPlain: 'London',
    }],
  }, { token: 'example', company: 'Example Health', sector: 'healthcare' });
  assert.strictEqual(ashby.length, 1);
  assert.strictEqual(ashby[0].atsType, 'ashby');
  assert.strictEqual(ashby[0].salaryMin, 120000);
  assert.strictEqual(ashby[0].salaryMax, 150000);
});

test('a board card that links to Greenhouse is tagged as an ATS job', () => {
  const chunk = '<a href="https://www.linkedin.com/jobs/view/1">Role</a> <a href="https://job-boards.greenhouse.io/stripe/jobs/55">Apply</a>';
  const job = annotateJob({
    title: 'Engineer', company: 'Stripe', location: 'Remote', source: 'linkedin', applyType: 'board',
    url: 'https://www.linkedin.com/jobs/view/1', applyUrl: 'https://job-boards.greenhouse.io/stripe/jobs/55',
  }, chunk);
  assert.strictEqual(job.atsType, 'greenhouse');
  assert.strictEqual(job.canAutoSubmit, true);
  assert.strictEqual(job.applyType, 'ats');
  assert.ok(job.applyUrl.includes('/jobs/55'));
  const workday = classifyAtsUrl('https://acme.wd5.myworkdayjobs.com/en-US/Acme/job/Engineer');
  assert.strictEqual(workday.atsType, 'workday');
  assert.strictEqual(workday.canAutoSubmit, false);
});

test('dedupe keeps the ATS posting when the same job is also on a board', () => {
  const merged = dedupeJobs([
    { title: 'Analyst', company: 'Stripe', location: 'Remote', url: 'https://www.linkedin.com/jobs/view/9', description: 'short', source: 'linkedin', applyType: 'board' },
    { title: 'Analyst', company: 'Stripe', location: 'Remote', url: 'https://job-boards.greenhouse.io/stripe/jobs/9', description: 'a fuller greenhouse description', source: 'greenhouse', atsType: 'greenhouse', canAutoSubmit: true, applyUrl: 'https://job-boards.greenhouse.io/stripe/jobs/9', applyType: 'ats' },
  ]);
  assert.strictEqual(merged.length, 1);
  assert.strictEqual(merged[0].atsType, 'greenhouse');
  assert.strictEqual(merged[0].canAutoSubmit, true);
  assert.ok(merged[0].description.includes('fuller'));
});

test('greenhouse and lever question parsers', () => {
  const questions = parseGreenhouseQuestions({
    questions: [
      { label: 'First Name', required: true, fields: [{ name: 'first_name', type: 'input_text' }] },
      { label: 'Resume/CV', required: true, fields: [{ name: 'resume', type: 'input_file' }, { name: 'resume_text', type: 'textarea' }] },
    ],
    location_questions: [
      { label: 'Latitude', required: true, fields: [{ name: 'latitude', type: 'input_hidden' }] },
      { label: 'Location', required: true, fields: [{ name: 'location', type: 'input_text' }] },
    ],
  });
  assert.deepStrictEqual(questions.map((q) => q.name), ['first_name', 'resume', 'location']);
  const lever = parseLeverForm(`
    <div class="application-question">
      <label class="application-label">Email✱</label>
      <input name="email" type="text" />
    </div>
    <div class="application-question custom-question">
      <label class="application-label full-width multiple-choice">Will you require sponsorship? ✱</label>
      <input type="radio" name="cards[q][field0]" value="yes" id="y" />
      <label for="y">Yes</label>
      <input type="radio" name="cards[q][field0]" value="no" id="n" />
      <label for="n">No</label>
    </div>
  `);
  assert.strictEqual(lever.length, 2);
  assert.strictEqual(lever[0].required, true);
  assert.strictEqual(lever[1].type, 'select');
  assert.strictEqual(lever[1].options.length, 2);
});

test('field mapping uses the profile and does not invent eligibility answers', () => {
  const questions = [
    { id: 'first_name', label: 'First Name', required: true, type: 'text' },
    { id: 'email', label: 'Email', required: true, type: 'text' },
    { id: 'phone', label: 'Phone', required: true, type: 'text' },
    { id: 'resume', label: 'Resume', required: true, type: 'file' },
    { id: 'cover', label: 'Cover Letter', required: true, type: 'textarea' },
    { id: 'auth', label: 'Are you legally authorized to work in the United States?', required: true, type: 'select', options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] },
    { id: 'gender', label: 'Gender', required: false, type: 'select', options: [{ label: 'Female', value: 'f' }, { label: 'Decline to self-identify', value: 'decline' }] },
    { id: 'color', label: 'What is your favorite color?', required: true, type: 'text' },
  ];
  const mapped = mapFields(questions, {
    name: 'Ada Lovelace', email: 'ada@example.com', phone: '', location: 'Boston, MA',
    coverLetter: 'Dear team, I am applying.', resumePath: '',
  });
  const byKey = Object.fromEntries(mapped.answers.map((a) => [a.key, a.value]));
  assert.strictEqual(byKey.first_name, 'Ada');
  assert.strictEqual(byKey.email, 'ada@example.com');
  assert.strictEqual(byKey.cover_letter, 'Dear team, I am applying.');
  assert.strictEqual(byKey.eeo_gender, 'Decline to self-identify');
  assert.ok(!mapped.answers.some((a) => a.key === 'work_authorization'));
  const unknown = mapped.unknownRequired.map((q) => q.key);
  assert.ok(unknown.includes('phone'));
  assert.ok(unknown.includes('resume'));
  assert.ok(unknown.includes('work_authorization'));
  assert.ok(unknown.includes('q:what_is_your_favorite_color'));
  const withAnswer = mapFields(questions, {
    name: 'Ada Lovelace', email: 'ada@example.com', phone: '555-0100',
    coverLetter: 'Hello', resumePath: '/tmp/resume.pdf', workAuthorization: 'Yes',
  });
  assert.ok(withAnswer.answers.some((a) => a.key === 'work_authorization' && a.optionValue === 'yes'));
  assert.ok(!withAnswer.unknownRequired.some((q) => q.key === 'work_authorization'));
});

test('outcome rules: no charge path when the browser, captcha, or flag blocks submit', () => {
  const ask = decideAtsOutcome({
    atsType: 'greenhouse', enabled: true,
    unknownRequired: [{ label: 'Are you authorized to work in the United States?', key: 'work_authorization' }],
  });
  assert.strictEqual(ask.action, 'ask');
  const workday = decideAtsOutcome({ atsType: 'workday', enabled: true, unknownRequired: [] });
  assert.strictEqual(workday.action, 'needs_click');
  assert.match(workday.reason, /needs your click/i);
  const off = decideAtsOutcome({ atsType: 'lever', enabled: false, unknownRequired: [] });
  assert.strictEqual(off.action, 'needs_click');
  assert.match(off.reason, /Automatic submit is turned off on this server/);
  assert.doesNotMatch(off.reason, /ATS_AUTOSUBMIT/);
  const down = decideAtsOutcome({ atsType: 'ashby', enabled: true, unknownRequired: [], browserResult: { browserUnavailable: true } });
  assert.strictEqual(down.action, 'needs_click');
  const captcha = decideAtsOutcome({ atsType: 'greenhouse', enabled: true, unknownRequired: [], browserResult: { captcha: true } });
  assert.strictEqual(captcha.action, 'needs_click');
  assert.match(captcha.reason, /showed a captcha/);
  const ok = decideAtsOutcome({
    atsType: 'greenhouse', enabled: true, unknownRequired: [],
    browserResult: { ok: true, confirmed: true, confirmationText: 'Thank you' },
  });
  assert.strictEqual(ok.action, 'submitted');
  assert.strictEqual(ok.confirmation.text, 'Thank you');
});

test('robots.txt blocks Ashby /api/ and records Lever crawl-delay', () => {
  const ashby = 'User-Agent: *\nDisallow: /api/\nAllow: /\n';
  assert.strictEqual(robotsAllows(ashby, '/api/non-user-graphql'), false);
  assert.strictEqual(robotsAllows(ashby, '/drata/job/application'), true);
  const lever = 'User-agent: *\nAllow: /\nCrawl-delay: 1\n';
  assert.strictEqual(crawlDelayMs(lever), 1000);
});

test('missing playwright is reported once and does not throw', () => {
  const logs = [];
  const orig = console.error;
  console.error = (...args) => logs.push(args.join(' '));
  try {
    assert.strictEqual(loadPlaywright(() => { throw new Error('Cannot find module playwright'); }), null);
    assert.strictEqual(loadPlaywright(() => { throw new Error('Cannot find module playwright'); }), null);
  } finally {
    console.error = orig;
  }
  assert.strictEqual(logs.length, 1);
  assert.match(logs[0], /playwright install chromium/i);
});

test('credits are charged only after a confirmed submit, and a second submit is blocked', async () => {
  const { initDb, getDb } = require('../src/db');
  initDb();
  const auth = require('../src/auth');
  const { submitApplication } = require('../src/apply');
  const { getBalance } = require('../src/credits');
  const user = await auth.signup({ email: 'ats@example.com', password: 'password123', name: 'Ada Lovelace' });
  assert.strictEqual(getBalance(user.id), 15);
  const d = getDb();
  function insert(id, raw, source = 'greenhouse') {
    d.prepare(`INSERT INTO jobs (id, external_id, source, title, company, location, url, apply_type, description, raw_json)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
      id, id, source, 'Security Analyst', 'Example Security', 'Austin, TX',
      `https://job-boards.greenhouse.io/examplesecurity/jobs/${id}`, 'ats',
      'Protect production systems.', JSON.stringify(raw),
    );
  }
  insert('job-gate', { atsType: 'greenhouse', canAutoSubmit: true, applyUrl: 'https://job-boards.greenhouse.io/examplesecurity/jobs/job-gate', atsQuestions: [], boardToken: 'examplesecurity', atsJobId: 'job-gate' });
  let unverified;
  try { await submitApplication(user.id, 'job-gate'); } catch (err) { unverified = err; }
  assert.strictEqual(unverified && unverified.status, 403);
  assert.strictEqual(getBalance(user.id), 15);
  d.prepare('UPDATE users SET email_verified_at=? WHERE id=?').run(new Date().toISOString(), user.id);
  let calls = 0;
  setBrowserSubmitter(async () => {
    calls += 1;
    return { browserUnavailable: true };
  });
  insert('job-down', { atsType: 'greenhouse', canAutoSubmit: true, applyUrl: 'https://job-boards.greenhouse.io/examplesecurity/jobs/job-down', atsQuestions: [], boardToken: 'examplesecurity', atsJobId: 'job-down' });
  const held = await submitApplication(user.id, 'job-down');
  assert.strictEqual(held.needsClick, true);
  assert.strictEqual(held.application.status, 'needs_click');
  assert.strictEqual(held.application.creditsCharged, 0);
  assert.strictEqual(held.application.packet.atsDiagnostics.stage, 'browser_launch');
  assert.strictEqual(held.application.packet.atsDiagnostics.reason, 'browser_unavailable');
  assert.strictEqual(getBalance(user.id), 15);
  assert.strictEqual(calls, 1);

  setBrowserSubmitter(async () => {
    calls += 1;
    return { ok: true, confirmed: true, confirmationText: 'Thank you — application received' };
  });
  insert('job-ok', { atsType: 'greenhouse', canAutoSubmit: true, applyUrl: 'https://job-boards.greenhouse.io/examplesecurity/jobs/job-ok', atsQuestions: [], boardToken: 'examplesecurity', atsJobId: 'job-ok' });
  const sent = await submitApplication(user.id, 'job-ok');
  assert.strictEqual(sent.application.status, 'submitted');
  assert.strictEqual(sent.application.creditsCharged, 5);
  assert.strictEqual(sent.application.packet.atsDiagnostics.reason, 'confirmed');
  assert.strictEqual(sent.application.packet.atsDiagnostics.stage, 'confirmation');
  assert.strictEqual(getBalance(user.id), 10);
  assert.match(sent.application.packet.confirmation.text, /Thank you/);
  const emails = d.prepare("SELECT * FROM emails WHERE user_id=? AND kind='application_submitted'").all(user.id);
  assert.strictEqual(emails.length, 1);

  await assert.rejects(() => submitApplication(user.id, 'job-ok'), (err) => err.status === 409);
  assert.strictEqual(getBalance(user.id), 10, 'a duplicate submit does not charge again');

  const before = calls;
  process.env.ATS_AUTOSUBMIT = '';
  insert('job-off', { atsType: 'lever', canAutoSubmit: true, applyUrl: 'https://jobs.lever.co/example/job-off/apply', atsQuestions: [], boardToken: 'example', atsJobId: 'job-off' });
  const off = await submitApplication(user.id, 'job-off');
  assert.strictEqual(off.needsClick, true);
  assert.strictEqual(calls, before, 'flag off does not open the browser');
  assert.match(off.explanation, /Automatic submit is turned off on this server/);
  assert.doesNotMatch(off.explanation, /ATS_AUTOSUBMIT/);
  assert.strictEqual(off.application.packet.atsDiagnostics.reason, 'autosubmit_off');
  assert.strictEqual(getBalance(user.id), 10);
  process.env.ATS_AUTOSUBMIT = 'true';

  insert('job-ask', {
    atsType: 'ashby', canAutoSubmit: true, applyUrl: 'https://jobs.ashbyhq.com/example/job-ask/application',
    boardToken: 'example', atsJobId: 'job-ask',
    atsQuestions: [{ id: 'auth', label: 'Are you legally authorized to work in the United States?', required: true, type: 'select', options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] }],
  });
  const beforeAsk = calls;
  const asked = await submitApplication(user.id, 'job-ask');
  assert.strictEqual(asked.needsAnswers, true);
  assert.notStrictEqual(asked.application.status, 'submitted');
  assert.strictEqual(calls, beforeAsk, 'unknown required questions do not launch a submit');
  assert.strictEqual(getBalance(user.id), 10);
  assert.ok(asked.questions.some((q) => q.key === 'work_authorization'));
  assert.strictEqual(asked.application.packet.atsDiagnostics.reason, 'unmapped_required');
  assert.ok(asked.application.packet.atsDiagnostics.counts.requiredUnmapped >= 1);

  insert('job-wd', { atsType: 'workday', canAutoSubmit: false, applyUrl: 'https://acme.wd5.myworkdayjobs.com/job/1', atsQuestions: [] }, 'company');
  const wd = await submitApplication(user.id, 'job-wd');
  assert.strictEqual(wd.needsClick, true);
  assert.match(wd.explanation, /Workday|needs your click/i);
  assert.strictEqual(wd.application.packet.atsDiagnostics.reason, 'not_auto_submit');
  assert.strictEqual(getBalance(user.id), 10);
  setBrowserSubmitter(null);
});
