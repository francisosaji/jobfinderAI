'use strict';
// Dec 17 patch gaps: board -> ATS routing, office-days/start-date
// screening answers, dark-theme wordmark, /api/version commit, and
// marking a manual submission as submitted without charging credits.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'patch-dec17-'));

const test = require('node:test');
const assert = require('node:assert/strict');

// One shared throwaway DB for the whole file: node:sqlite is a process
// singleton, so per-test close + delete would break the next test.
const db = require('../src/db').initDb();
test.after(() => { try { db.close(); } catch { /* already closed */ } fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

const { classifyAtsUrl, atsInfoFromText, annotateJob } = require('../src/ats/detect');
const { serializeJob, resolveJobAts } = require('../src/jobs');
const { standardKey, mapFields } = require('../src/ats/mapFields');
const { saveAnswer } = require('../src/ats/answers');
const { resolveCommit } = require('../src/buildInfo');

function jobRow(partial) {
  return {
    id: 'j1', external_id: 'x', source: 'linkedin', title: 'GTM Strategy & Operations',
    company: 'OpenAI', location: 'San Francisco, CA', work_type: 'hybrid',
    salary_min: null, salary_max: null, description: 'Go-to-market strategy.',
    url: 'https://www.linkedin.com/jobs/view/1234567890', apply_type: 'board', apply_email: null,
    match_score: 67, posted_at: null, created_at: '2026-12-17 00:00:00',
    raw_json: '{}',
    ...partial,
  };
}

// --- Gap 1: board posting -> ATS form ------------------------------------
test('ATS link hiding in a board posting page is found and classified', () => {
  const html = '<html><body><a href="https://jobs.ashbyhq.com/openai/abc-123/application">Apply</a>'
    + '<a href="https://www.linkedin.com/jobs/view/1234567890">Back to LinkedIn</a></body></html>';
  const info = atsInfoFromText(html);
  assert.equal(info.atsType, 'ashby');
  assert.equal(info.applyUrl, 'https://jobs.ashbyhq.com/openai/abc-123/application');
  assert.equal(info.canAutoSubmit, true);
  assert.equal(atsInfoFromText('<html><body>No apply link here.</body></html>'), null);
  assert.equal(classifyAtsUrl('https://boards.greenhouse.io/block/jobs/123').atsType, 'greenhouse');
});

test('annotateJob keeps the board posting URL as listingUrl', () => {
  const job = annotateJob({
    title: 'Engineer', company: 'Block', source: 'linkedin', applyType: 'board',
    url: 'https://www.linkedin.com/jobs/view/999',
  }, 'Apply here: https://boards.greenhouse.io/block/jobs/456');
  assert.equal(job.atsType, 'greenhouse');
  assert.equal(job.applyUrl, 'https://boards.greenhouse.io/block/jobs/456');
  assert.equal(job.listingUrl, 'https://www.linkedin.com/jobs/view/999');
  assert.equal(job.canAutoSubmit, true);
});

test('serializeJob exposes the board URL and the ATS form as two links', () => {
  const s = serializeJob(jobRow({
    raw_json: JSON.stringify({
      atsType: 'ashby', applyUrl: 'https://jobs.ashbyhq.com/openai/abc-123/application',
      canAutoSubmit: true, listingUrl: 'https://www.linkedin.com/jobs/view/1234567890',
    }),
  }));
  assert.equal(s.url, 'https://www.linkedin.com/jobs/view/1234567890');
  assert.equal(s.listingUrl, 'https://www.linkedin.com/jobs/view/1234567890');
  assert.equal(s.applyUrl, 'https://jobs.ashbyhq.com/openai/abc-123/application');
  assert.equal(s.canAutoSubmit, true);
  // An ATS-sourced job has no separate board URL: one link, not two.
  const direct = serializeJob(jobRow({
    source: 'ashby', url: 'https://jobs.ashbyhq.com/openai/abc-123/application',
    raw_json: JSON.stringify({ atsType: 'ashby', applyUrl: 'https://jobs.ashbyhq.com/openai/abc-123/application', canAutoSubmit: true }),
  }));
  assert.equal(direct.url, 'https://jobs.ashbyhq.com/openai/abc-123/application');
  assert.equal(direct.listingUrl, null);
});

test('resolveJobAts routes a LinkedIn job to its ATS form and persists it', async () => {
  db.prepare("INSERT INTO jobs(id, external_id, source, title, company, location, work_type, url, apply_type, raw_json) VALUES ('j1','x','linkedin','GTM Role','OpenAI','San Francisco, CA','hybrid','https://www.linkedin.com/jobs/view/1','board','{}')").run();
  const row = db.prepare('SELECT * FROM jobs WHERE id=?').get('j1');
  const resolved = await resolveJobAts(row, {
    fetchFn: async (url) => {
      assert.equal(url, 'https://www.linkedin.com/jobs/view/1');
      return '<a href="https://jobs.ashbyhq.com/openai/gtm-1/application">Apply now</a>';
    },
  });
  assert.ok(resolved);
  assert.equal(resolved.atsType, 'ashby');
  assert.equal(resolved.canAutoSubmit, true);
  assert.equal(resolved.url, 'https://www.linkedin.com/jobs/view/1');
  assert.equal(resolved.applyUrl, 'https://jobs.ashbyhq.com/openai/gtm-1/application');
  const stored = JSON.parse(db.prepare('SELECT raw_json FROM jobs WHERE id=?').get('j1').raw_json);
  assert.equal(stored.atsType, 'ashby');
  assert.equal(stored.listingUrl, 'https://www.linkedin.com/jobs/view/1');
  // A second call is a no-op: already routed.
  assert.equal(await resolveJobAts(db.prepare('SELECT * FROM jobs WHERE id=?').get('j1'), { fetchFn: async () => { throw new Error('must not fetch again'); } }), null);
});

test('resolveJobAts leaves a board job alone when its page has no ATS link', async () => {
  db.prepare("INSERT INTO jobs(id, external_id, source, title, company, location, work_type, url, apply_type, raw_json) VALUES ('j2','x','dice','Analyst','Example','Remote','remote','https://www.dice.com/job-detail/abc','board','{}')").run();
  const row = db.prepare('SELECT * FROM jobs WHERE id=?').get('j2');
  assert.equal(await resolveJobAts(row, { fetchFn: async () => '<html>No ATS link.</html>' }), null);
  assert.equal(await resolveJobAts(row, { fetchFn: async () => { throw new Error('board down'); } }), null);
  assert.deepEqual(JSON.parse(db.prepare('SELECT raw_json FROM jobs WHERE id=?').get('j2').raw_json), {});
});

// --- Gap 2: office days / start date --------------------------------------
test('start-date questions map to start_date, never to notice_period', () => {
  assert.equal(standardKey('When can you start?'), 'start_date');
  assert.equal(standardKey('How soon can you start?'), 'start_date');
  assert.equal(standardKey('Available start date'), 'start_date');
  assert.equal(standardKey('Earliest start date'), 'start_date');
  assert.equal(standardKey('Notice period in days'), 'notice_period');
  assert.equal(standardKey('How many days of notice do you require?'), 'notice_period');
  assert.equal(standardKey('How many days per week in the office?'), 'office_days_per_week');
  assert.equal(standardKey('Office days per week'), 'office_days_per_week');
  // Employment history keeps its own keys.
  assert.equal(standardKey('Employment start date'), 'employment_start');
  assert.equal(standardKey('When did you start at your last job?'), 'employment_start');
});

test('mapFields fills a start-date question from the saved answer', () => {
  const ctx = {
    name: 'Francis Osaji', email: 'f@example.invalid', phone: '', location: '',
    linkedin: '', website: '', coverLetter: '', workAuthorization: '', sponsorship: '',
    priorEmployment: '', savedAnswers: { start_date: '2026-12-28', office_days_per_week: '3' }, eeo: {},
  };
  const { answers, unknownRequired } = mapFields([
    { label: 'When can you start?', type: 'text', required: true },
    { label: 'How many days per week in the office?', type: 'number', required: true },
    { label: 'Notice period in days', type: 'number', required: false },
  ], ctx);
  assert.deepEqual(unknownRequired, []);
  const byKey = Object.fromEntries(answers.map((a) => [a.key, a.value]));
  assert.equal(byKey.start_date, '2026-12-28');
  assert.equal(byKey.office_days_per_week, '3');
  assert.equal(byKey.notice_period, undefined);
});

test('office-days and start-date answers validate their shape', async () => {
  db.exec("INSERT INTO users(id,email,password_hash) VALUES ('u-ans','ans@example.invalid','x')");
  assert.equal(saveAnswer('u-ans', 'office_days_per_week', '3').answer, '3');
  assert.equal(saveAnswer('u-ans', 'start_date', '2026-12-28').answer, '2026-12-28');
  assert.equal(saveAnswer('u-ans', 'office_days_per_week', '0').answer, '0');
  assert.throws(() => saveAnswer('u-ans', 'office_days_per_week', '9'), /0 to 7/);
  assert.throws(() => saveAnswer('u-ans', 'office_days_per_week', 'three'), /0 to 7/);
  assert.throws(() => saveAnswer('u-ans', 'start_date', '2026-02-30'), /real date/);
  assert.throws(() => saveAnswer('u-ans', 'start_date', '30'), /real date/);
  assert.throws(() => saveAnswer('u-ans', 'start_date', '90 days'), /real date/);
});

// --- Gap 4: /api/version commit -------------------------------------------
test('resolveCommit prefers env, then build-info.json, then nothing', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buildinfo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const buildInfoPath = path.join(dir, 'build-info.json');
  fs.writeFileSync(buildInfoPath, JSON.stringify({ commit: 'abc1234' }));
  assert.equal(resolveCommit({ env: { JOBFINDA_COMMIT: 'env9999' }, buildInfoPath, cwd: dir }), 'env9999');
  assert.equal(resolveCommit({ env: {}, buildInfoPath, cwd: dir }), 'abc1234');
  // No env, no build-info file, no git checkout in the temp dir: null, never a guess.
  assert.equal(resolveCommit({ env: {}, buildInfoPath: path.join(dir, 'missing.json'), cwd: dir }), null);
});

// --- Gap 3: dark-theme wordmark -------------------------------------------
test('brand wordmark uses theme variables, not a hardcoded dark colour', () => {
  const logo = fs.readFileSync(path.join(__dirname, '..', '..', 'client', 'src', 'lib', 'logo.jsx'), 'utf8');
  assert.ok(!logo.includes('#16233F'), 'wordmark must not hardcode the navy hex');
  assert.ok(logo.includes('brand-wordmark'), 'wordmark must use the theme class');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'client', 'src', 'index.css'), 'utf8');
  assert.match(css, /\.brand-wordmark\s*\{\s*color:\s*var\(--navy\)/);
  assert.match(css, /\[data-theme=dark\][\s\S]*?--navy:#f3f6ff/);
});

// --- Gap 5: mark a manual submission --------------------------------------
test('markManualSubmitted records a hand-submitted application at 0 credits', async () => {
  db.exec("INSERT INTO users(id,name,email,password_hash,credits) VALUES ('u-man','Francis Osaji','man@example.invalid','x',1000)");
  db.prepare("INSERT INTO jobs(id, external_id, source, title, company, location, work_type, url, apply_type, raw_json) VALUES ('jm1','x','ashby','GTM Role','OpenAI','San Francisco, CA','hybrid','https://jobs.ashbyhq.com/openai/gtm-1/application','ats','{}')").run();
  db.prepare("INSERT INTO applications(id, user_id, job_id, status, origin, failure_reason, credits_charged) VALUES ('am1','u-man','jm1','needs_account','manual','Open the posting and submit it yourself.',0)").run();
  const { markManualSubmitted } = require('../src/apply');
  const { application } = await markManualSubmitted('u-man', 'am1', 'Confirmation email from OpenAI, ref 77881');
  assert.equal(application.status, 'submitted');
  assert.equal(application.creditsCharged, 0);
  assert.ok(application.submittedAt);
  assert.equal(application.confirmation.text, 'Confirmation email from OpenAI, ref 77881');
  assert.equal(application.reasonCode, 'manual_submitted');
  assert.equal(db.prepare('SELECT credits FROM users WHERE id=?').get('u-man').credits, 1000);
  // Exactly one application_submitted email was queued for this row.
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM emails WHERE user_id='u-man' AND kind='application_submitted' AND ref_id='am1'").get().n, 1);
  // A second mark is a double-submit: rejected.
  await assert.rejects(() => markManualSubmitted('u-man', 'am1', 'again'), /already applied/);
});

test('markManualSubmitted refuses rows that need the verify flow or a live session', async () => {
  db.exec("INSERT INTO users(id,name,email,password_hash,credits) VALUES ('u-man2','F','man2@example.invalid','x',1000)");
  db.prepare("INSERT INTO jobs(id, external_id, source, title, company, url, apply_type) VALUES ('jm2','x','ashby','Role','Co','https://example.invalid/1','ats')").run();
  db.prepare("INSERT INTO jobs(id, external_id, source, title, company, url, apply_type) VALUES ('jm3','x','ashby','Role 2','Co','https://example.invalid/2','ats')").run();
  db.prepare("INSERT INTO applications(id, user_id, job_id, status, origin, credits_charged) VALUES ('am2','u-man2','jm2','needs_verification','manual',0)").run();
  db.prepare("INSERT INTO applications(id, user_id, job_id, status, origin, credits_charged) VALUES ('am3','u-man2','jm3','needs_live','manual',0)").run();
  const { markManualSubmitted } = require('../src/apply');
  await assert.rejects(() => markManualSubmitted('u-man2', 'am2', 'x'), /awaiting confirmation/);
  await assert.rejects(() => markManualSubmitted('u-man2', 'am3', 'x'), /open application/);
  await assert.rejects(() => markManualSubmitted('u-man2', 'missing', 'x'), /not found/);
});

test('SimplyHired draft and history use the employer form discovered during preparation', async t => {
  const jobs = require('../src/jobs');
  const { prepareApplicationAsync, listJobHistory } = require('../src/apply');
  db.exec("INSERT INTO users(id,name,email,password_hash,credits) VALUES ('u-sh','Test Applicant','sh@example.invalid','x',15)");
  const form = 'https://jobs.ashbyhq.com/example/abc-123/application';
  db.prepare("INSERT INTO jobs(id,external_id,source,title,company,url,apply_type,raw_json) VALUES ('j-sh','sh','simplyhired','Analyst','Example','https://www.simplyhired.com/job/abc','board',?)")
    .run(JSON.stringify({atsQuestions:[]}));
  t.mock.method(jobs,'resolveJobAts',row=>resolveJobAts(row,{fetchFn:async()=>'<a href="'+form+'">Apply</a>'}));
  const { packet, application } = await prepareApplicationAsync('u-sh','j-sh');
  assert.equal(packet.job.canAutoSubmit,true);
  assert.equal(application.packet.job.applyUrl,form);
  assert.equal(application.status,'in_review');
  packet.job.canAutoSubmit=false;
  db.prepare('UPDATE applications SET packet_json=? WHERE id=?').run(JSON.stringify(packet),application.id);
  assert.equal(listJobHistory('u-sh')[0].packet.job.canAutoSubmit,true);
  packet.applyUrl=form+'-different';
  db.prepare('UPDATE applications SET packet_json=? WHERE id=?').run(JSON.stringify(packet),application.id);
  assert.equal(listJobHistory('u-sh')[0].packet.job.canAutoSubmit,false);
  assert.equal(db.prepare("SELECT credits FROM users WHERE id='u-sh'").get().credits,15);
});
