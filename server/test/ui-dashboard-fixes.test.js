'use strict';
// DATA_DIR is read when server/src/db.js is first required, so point it at
// a throwaway directory before requiring anything that touches the database.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-fixes-'));

const test = require('node:test');
const assert = require('node:assert/strict');

const { scoreJob, serializeJob } = require('../src/jobs');
const { dedupeHistoryRows, normalizePostingUrl } = require('../src/history');
const { listFlaggedAnswers, validateProfileEntries } = require('../src/ats/answers');

function job(partial) {
  return {
    title: 'Cybersecurity Analyst', company: 'Example Health', location: 'Indianapolis, IN',
    workType: 'onsite', url: 'https://example.com/jobs/1',
    description: 'Defend networks and respond to incidents.',
    ...partial,
  };
}

test('match score explains itself: title, place and work-type reasons', () => {
  const profile = { roleTitle: 'Cybersecurity Analyst', location: 'Indianapolis, IN', workType: 'onsite' };
  const { score, excluded, reasons } = scoreJob(job(), profile);
  assert.equal(excluded, false);
  assert.ok(score >= 70, `expected a strong score, got ${score}`);
  assert.ok(reasons.some((r) => /Title matches/.test(r)), JSON.stringify(reasons));
  assert.ok(reasons.some((r) => /Indianapolis/.test(r)), JSON.stringify(reasons));

  const remote = scoreJob(job({ workType: 'remote', location: 'Remote (US)' }), { roleTitle: 'Cybersecurity Analyst', location: 'Remote', workType: 'remote' });
  assert.ok(remote.reasons.some((r) => /Remote/.test(r)), JSON.stringify(remote.reasons));

  const miss = scoreJob(job({ title: 'Line Cook', location: 'Chicago, IL' }), profile);
  assert.ok(miss.score < 70, `expected a low score, got ${miss.score}`);
  assert.ok(miss.reasons.some((r) => /does not match/.test(r)), JSON.stringify(miss.reasons));
});

test('serializeJob flags a posting whose text says applications are closed', () => {
  const closed = serializeJob({
    id: 'j1', external_id: 'x', source: 'company', title: 'Analyst', company: 'Example',
    location: 'Remote', work_type: 'remote', salary_min: null, salary_max: null,
    description: 'This position has been filled. Applications are closed.',
    url: 'https://example.com/jobs/9', apply_type: 'company', apply_email: null,
    match_score: 80, posted_at: null, created_at: '2026-12-16 00:00:00',
    raw_json: JSON.stringify({ matchReasons: ['Title matches “Analyst”'] }),
  });
  assert.equal(closed.closed, true);
  assert.deepEqual(closed.matchReasons, ['Title matches “Analyst”']);

  const open = serializeJob({
    id: 'j2', external_id: 'y', source: 'company', title: 'Analyst', company: 'Example',
    location: 'Remote', work_type: 'remote', salary_min: null, salary_max: null,
    description: 'Now hiring for this open role.', url: 'https://example.com/jobs/10',
    apply_type: 'company', apply_email: null, match_score: 80, posted_at: null,
    created_at: '2026-12-16 00:00:00', raw_json: '{}',
  });
  assert.equal(open.closed, false);
  assert.deepEqual(open.matchReasons, []);
});

test('history dedupes the same posting scanned twice, keeps the submission, keeps other users apart', () => {
  const draft = { id: 'a-new', userId: 'u1', jobId: 'job-b', status: 'in_review', createdAt: '2026-12-16 10:00:00', job: { title: 'Analyst', company: 'Example', url: 'https://example.com/jobs/1?utm_source=linkedin' } };
  const submitted = { id: 'a-old', userId: 'u1', jobId: 'job-a', status: 'submitted', createdAt: '2026-12-15 10:00:00', job: { title: 'Analyst', company: 'Example', url: 'https://example.com/jobs/1' } };
  const otherUser = { id: 'a-u2', userId: 'u2', jobId: 'job-a', status: 'submitted', createdAt: '2026-12-15 09:00:00', job: { title: 'Analyst', company: 'Example', url: 'https://example.com/jobs/1' } };
  const otherJob = { id: 'a-other', userId: 'u1', jobId: 'job-c', status: 'submitted', createdAt: '2026-12-15 08:00:00', job: { title: 'Nurse', company: 'Example', url: 'https://example.com/jobs/2' } };
  const out = dedupeHistoryRows([draft, submitted, otherUser, otherJob]);
  assert.equal(out.length, 3);
  // The confirmed submission wins over the newer draft of the same posting.
  assert.equal(out.find((r) => r.userId === 'u1' && r.job.title === 'Analyst').id, 'a-old');
  assert.ok(out.some((r) => r.id === 'a-u2'));
  assert.ok(out.some((r) => r.id === 'a-other'));
  // Tracking params do not make it a different posting.
  assert.equal(normalizePostingUrl('https://Example.com/jobs/1/?utm_source=x'), 'https://example.com/jobs/1');
});

test('corrupted contact rows are flagged, valid rows are not', (t) => {
  const db = require('../src/db').initDb();
  t.after(() => { db.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });
  db.exec("INSERT INTO users(id,email,password_hash) VALUES ('u','u@example.invalid','x')");
  const insert = db.prepare('INSERT INTO application_answers(user_id, question_key, answer, updated_at) VALUES (?,?,?,datetime(\'now\'))');
  insert.run('u', 'phone', 'Yes - I consent to receiving text messages');
  insert.run('u', 'location', 'I agree to these expectations');
  insert.run('u', 'phone2', 'x');
  insert.run('u', 'linkedin', 'https://linkedin.com/in/example');
  const flagged = listFlaggedAnswers('u');
  assert.deepEqual(flagged.map((f) => f.key), ['location', 'phone']);
  assert.match(flagged.find((f) => f.key === 'phone').reason, /not a phone number/);
});

test('structured education and employment entries validate dates and shape', () => {
  assert.equal(validateProfileEntries({
    education_entries: JSON.stringify([{ school: 'State University', degree: 'BS', field: 'Cybersecurity', start: '2018-08', end: '2022-05' }]),
    employment_entries: JSON.stringify([{ employer: 'Example', title: 'Analyst', start: '2022-06', current: true }]),
  }), null);
  assert.match(validateProfileEntries({ education_entries: 'not json' }), /not valid saved data/);
  assert.match(validateProfileEntries({ employment_entries: JSON.stringify([{ employer: 'X', title: 'Y', start: '2024-01', end: '2020-01' }]) }), /end date is before the start date/);
  assert.match(validateProfileEntries({ education_entries: JSON.stringify([{ school: 'X', start: 'Jan 2020' }]) }), /year or year-month/);
  assert.equal(validateProfileEntries({}), null);
  assert.equal(validateProfileEntries({ education_entries: '' }), null);
});
