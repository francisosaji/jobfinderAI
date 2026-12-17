'use strict';
/**
 * Saved application answers are reused across differently worded questions,
 * and answering on a paused application resumes that same submit.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const test = require('node:test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobfinda-answers-'));
process.env.DATA_DIR = tmp;
process.env.DATABASE_PATH = path.join(tmp, 'answers.db');
process.env.JWT_SECRET = 'answers-test-secret';
process.env.EMAIL_MODE = 'test';
process.env.JOB_PROVIDER = 'demo';
process.env.ATS_AUTOSUBMIT = 'true';
// The auto-run test below simulates a server whose controlled staging
// test has passed; the staging gate itself is covered by its own test.
process.env.ATS_STAGING_VERIFIED = 'true';
process.env.BULK_STEP_DELAY_MS = '0';
delete process.env.GREENHOUSE_BOARDS;
delete process.env.LEVER_BOARDS;
delete process.env.ASHBY_BOARDS;

const { mapFields, standardKey } = require('../src/ats/mapFields');
const { initDb, getDb } = require('../src/db');
initDb();
const auth = require('../src/auth');
const { submitApplication } = require('../src/apply');
const { getBalance } = require('../src/credits');
const { answersMap } = require('../src/ats/answers');
const { setBrowserSubmitter } = require('../src/ats/submit');
const { startBulkRun, getRun, approveBulkRun, resumeFromAnswers } = require('../src/bulkApply');
const { chatTurn } = require('../src/agent');

test('one saved category answer covers other wordings of the same question', () => {
  const keys = [
    ['Are you authorized to work in the country where the job is located?', 'work_authorization'],
    ['Are you legally authorized to work in the United States?', 'work_authorization'],
    ['Will you now or in the future require sponsorship for employment visa status?', 'sponsorship'],
    ['Do you require visa sponsorship?', 'sponsorship'],
    ['Are you willing to relocate?', 'relocation'],
    ['Would you relocate for this role?', 'relocation'],
    ['What is your salary expectation?', 'salary_expectation'],
    ['Desired annual compensation', 'salary_expectation'],
    ['What is your notice period?', 'notice_period'],
    // "How soon can you start?" asks for a start date, not a notice
    // period — the saved start_date answers it, never notice_period.
    ['How soon can you start?', 'start_date'],
    ['How many days per week in the office?', 'office_days_per_week'],
    ['Are you able to work 3 days per week in the office?', null],
    ['How did you hear about us?', 'how_heard'],
    ['Where did you hear about this position?', 'how_heard'],
  ];
  for (const [label, key] of keys) assert.strictEqual(standardKey(label), key, label);
  assert.strictEqual(standardKey('Are you able to work 3 days per week in the office?'), null);
  assert.strictEqual(standardKey('Which programming languages do you use?'), null);
  assert.strictEqual(standardKey('Current salary'), null);

  const saved = {
    work_authorization: 'Yes',
    sponsorship: 'No',
    relocation: 'Yes',
    salary_expectation: '120000',
    notice_period: '2 weeks',
    start_date: '2026-12-28',
    office_days_per_week: '3',
    how_heard: 'A friend',
  };
  const questions = [
    { id: 'auth2', label: 'Are you authorized to work in the country where the job is located?', required: true, type: 'select', options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] },
    { id: 'sponsor2', label: 'Do you require visa sponsorship?', required: true, type: 'select', options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] },
    { id: 'move2', label: 'Would you relocate for this role?', required: true, type: 'select', options: [{ label: 'Yes', value: 'Yes' }, { label: 'No', value: 'No' }] },
    { id: 'pay2', label: 'Desired annual compensation', required: true, type: 'text' },
    { id: 'notice2', label: 'What is your notice period?', required: true, type: 'text' },
    { id: 'start2', label: 'How soon can you start?', required: true, type: 'text' },
    { id: 'office2', label: 'How many days per week in the office?', required: true, type: 'number' },
    { id: 'heard2', label: 'Where did you hear about this position?', required: true, type: 'text' },
    { id: 'custom', label: 'Which programming languages do you use?', required: true, type: 'text' },
  ];
  const mapped = mapFields(questions, { savedAnswers: saved });
  const byKey = Object.fromEntries(mapped.answers.map((a) => [a.key, a.value]));
  assert.strictEqual(byKey.work_authorization, 'Yes');
  assert.strictEqual(byKey.sponsorship, 'No');
  assert.strictEqual(byKey.relocation, 'Yes');
  assert.strictEqual(byKey.salary_expectation, '120000');
  assert.strictEqual(byKey.notice_period, '2 weeks');
  assert.strictEqual(byKey.start_date, '2026-12-28');
  assert.strictEqual(byKey.office_days_per_week, '3');
  assert.strictEqual(byKey.how_heard, 'A friend');
  assert.deepStrictEqual(mapped.unknownRequired.map((q) => q.key), ['q:which_programming_languages_do_you_use']);

  const unmatched = mapFields([
    { id: 'rel', label: 'Are you willing to relocate?', required: true, type: 'select', options: [{ label: 'Yes', value: 'Yes' }, { label: 'No', value: 'No' }] },
  ], { savedAnswers: { relocation: 'Maybe later' } });
  assert.ok(unmatched.unknownRequired.some((q) => q.key === 'relocation'));
});

function insertJob(id, raw, source = 'greenhouse') {
  getDb().prepare(`INSERT INTO jobs (id, external_id, source, title, company, location, url, apply_type, description, raw_json)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
    id, id, source, 'Security Analyst', 'Example Security', 'Austin, TX',
    `https://job-boards.greenhouse.io/examplesecurity/jobs/${id}`, 'ats',
    'Protect production systems.', JSON.stringify(raw),
  );
}

async function waitFor(fn, label) {
  for (let i = 0; i < 80; i++) {
    const value = await fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(label || 'timed out');
}

test('saving answers resumes the same application and does not charge until submit', async () => {
  const user = await auth.signup({ email: 'answers@example.com', password: 'password123', name: 'Ada Lovelace' });
  getDb().prepare('UPDATE users SET email_verified_at=? WHERE id=?').run(new Date().toISOString(), user.id);
  assert.strictEqual(getBalance(user.id), 15);
  let calls = 0;
  setBrowserSubmitter(async () => {
    calls += 1;
    return { ok: true, confirmed: true, confirmationText: 'Thank you' };
  });
  try {
    insertJob('job-ask', {
      atsType: 'greenhouse', canAutoSubmit: true,
      applyUrl: 'https://job-boards.greenhouse.io/examplesecurity/jobs/job-ask',
      boardToken: 'examplesecurity', atsJobId: 'job-ask',
      atsQuestions: [
        { id: 'auth', label: 'Are you legally authorized to work in the United States?', required: true, type: 'select', options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] },
        { id: 'heard', label: 'How did you hear about us?', required: true, type: 'text' },
      ],
    });
    const { run } = startBulkRun(user.id, ['job-ask']);
    await waitFor(async () => {
      const found = getRun(user.id, run.id);
      return found && found.run.phase === 'awaiting_approval' ? found : null;
    }, 'prepare did not finish');
    const approved = await approveBulkRun(user.id, run.id);
    const paused = approved.items[0];
    assert.strictEqual(paused.status, 'needs_account');
    assert.strictEqual(paused.creditsCharged, 0);
    assert.ok(paused.applicationId);
    assert.deepStrictEqual(paused.questions.map((q) => q.key), ['work_authorization', 'how_heard']);
    assert.strictEqual(calls, 0, 'unknown questions do not launch a submit');
    assert.strictEqual(getBalance(user.id), 15);

    const profile = getDb().prepare('SELECT chat_state FROM profiles WHERE user_id=?').get(user.id);
    const pending = JSON.parse(profile.chat_state).pendingAts;
    assert.strictEqual(pending.questions[0].key, 'work_authorization');
    assert.strictEqual(pending.questions[0].jobId, 'job-ask');
    const status = await chatTurn({userId:user.id, message:'How are my applications doing?'});
    assert.strictEqual(status.intent, 'applications');
    const role = await chatTurn({userId:user.id, message:'Cybersecurity Analyst'});
    assert.strictEqual(role.intent, 'ats_pending');
    assert.strictEqual(answersMap(user.id).work_authorization, undefined);
    const chat = await chatTurn({ userId: user.id, message: 'Yes' });
    assert.match(chat.reply, /Saved/);
    assert.match(chat.reply, /How did you hear about us/);
    assert.strictEqual(answersMap(user.id).work_authorization, 'Yes');
    assert.strictEqual(getBalance(user.id), 15, 'chat does not submit or charge');

    await assert.rejects(
      () => resumeFromAnswers(user.id, paused.applicationId, { work_authorization: '   ', how_heard: 'A friend' }),
      (err) => err.status === 400,
    );
    assert.strictEqual(answersMap(user.id).how_heard, undefined);
    assert.strictEqual(getBalance(user.id), 15);
    assert.strictEqual(calls, 0);

    const started = await resumeFromAnswers(user.id, paused.applicationId, {
      work_authorization: 'Yes',
      how_heard: 'A friend',
    });
    assert.strictEqual(started.run.status, 'running');
    const finished = await waitFor(async () => {
      const found = getRun(user.id, run.id);
      return found && found.run.status === 'done' ? found : null;
    }, 'resume did not finish');
    assert.strictEqual(finished.items[0].status, 'submitted');
    assert.strictEqual(finished.items[0].questions.length, 0);
    assert.strictEqual(finished.run.creditsCharged, 5);
    assert.strictEqual(getBalance(user.id), 10);
    assert.strictEqual(calls, 1);
    assert.strictEqual(answersMap(user.id).how_heard, 'A friend');
    const afterChat = JSON.parse(getDb().prepare('SELECT chat_state FROM profiles WHERE user_id=?').get(user.id).chat_state);
    assert.strictEqual(afterChat.pendingAts, null);

    await assert.rejects(
      () => resumeFromAnswers(user.id, paused.applicationId, { work_authorization: 'Yes', how_heard: 'A friend' }),
      (err) => err.status === 409,
    );
    assert.strictEqual(getBalance(user.id), 10, 'a second resume does not charge again');

    insertJob('job-next', {
      atsType: 'greenhouse', canAutoSubmit: true,
      applyUrl: 'https://job-boards.greenhouse.io/examplesecurity/jobs/job-next',
      boardToken: 'examplesecurity', atsJobId: 'job-next',
      atsQuestions: [
        { id: 'auth', label: 'Are you authorized to work in the country where the job is located?', required: true, type: 'select', options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] },
        { id: 'heard', label: 'Where did you hear about this position?', required: true, type: 'text' },
        { id: 'notice', label: 'What is your notice period?', required: true, type: 'text' },
      ],
    });
    const askedAgain = await submitApplication(user.id, 'job-next');
    assert.strictEqual(askedAgain.needsAnswers, true);
    assert.deepStrictEqual(askedAgain.questions.map((q) => q.key), ['notice_period']);
    assert.strictEqual(calls, 1, 'saved answers are reused without a new submit');
    assert.strictEqual(getBalance(user.id), 10);
    const resumed = await resumeFromAnswers(user.id, askedAgain.application.id, { notice_period: '2 weeks' });
    assert.strictEqual(resumed.application.status, 'submitted');
    assert.strictEqual(resumed.application.creditsCharged, 5);
    assert.strictEqual(getBalance(user.id), 5);
    assert.strictEqual(calls, 2);
    assert.strictEqual(answersMap(user.id).notice_period, '2 weeks');

    setBrowserSubmitter(async () => {
      calls += 1;
      return { captcha: true };
    });
    insertJob('job-captcha', {
      atsType: 'lever', canAutoSubmit: true,
      applyUrl: 'https://jobs.lever.co/example/job-captcha/apply',
      boardToken: 'example', atsJobId: 'job-captcha',
      atsQuestions: [
        { id: 'phone', label: 'Phone', required: true, type: 'text' },
      ],
    });
    const needPhone = await submitApplication(user.id, 'job-captcha');
    assert.strictEqual(needPhone.needsAnswers, true);
    assert.strictEqual(calls, 2);
    const held = await resumeFromAnswers(user.id, needPhone.application.id, { phone: '555-0100' });
    assert.strictEqual(held.needsClick, true);
    assert.match(held.explanation, /captcha/i);
    assert.strictEqual(held.application.creditsCharged, 0);
    assert.strictEqual(getBalance(user.id), 5);
    assert.strictEqual(calls, 3);

    const beforeWorkday = calls;
    insertJob('job-wd', {
      atsType: 'workday', canAutoSubmit: false,
      applyUrl: 'https://acme.wd5.myworkdayjobs.com/job/1',
      atsQuestions: [],
    }, 'company');
    const workday = await submitApplication(user.id, 'job-wd');
    assert.strictEqual(workday.needsClick, true);
    assert.match(workday.explanation, /Workday|needs your click/i);
    assert.strictEqual(calls, beforeWorkday, 'Workday still does not auto-submit');
    assert.strictEqual(getBalance(user.id), 5);
  } finally {
    setBrowserSubmitter(null);
  }
});

test('automated runs isolate unanswered jobs, cap charges and deduplicate concurrent triggers', async t => {
  const jobs = require('../src/jobs');
  const db = getDb();
  const user = await auth.signup({email:'scheduled@example.com',password:'password123',name:'Lin Example'});
  db.prepare('UPDATE users SET email_verified_at=? WHERE id=?').run(new Date().toISOString(),user.id);
  db.prepare("INSERT INTO resumes (id,user_id,original_name,text_content) VALUES ('auto-resume',?,'cv.pdf','Security Analyst')").run(user.id);
  const ids = ['question-one','send-one','over-limit'];
  for (const id of ids) insertJob(id,{atsType:'greenhouse',canAutoSubmit:true,atsQuestions:
    id === ids[0] ? [{label:'Which shift would you prefer?',type:'text',required:true}] : [{label:'Email',type:'text',required:true}]});
  const fresh = {postedAt:new Date().toISOString(),matchScore:90,workType:'remote',canAutoSubmit:true};
  assert.ok(jobs.listingConflict({...fresh,description:'Office at least 3 days per week required'}, {workType:'remote'}));
  assert.ok(jobs.listingConflict({...fresh,postedAt:'2020-01-01'}, {}));
  assert.ok(jobs.listingConflict({...fresh,isSample:true}, {}, true));
  t.mock.method(jobs,'scanJobs',async () => ids.map(id => ({...fresh,id})));
  delete require.cache[require.resolve('../src/automation')];
  const automation = require('../src/automation');
  const {localTime,createAutomation,runAutomation} = automation;
  assert.deepStrictEqual(localTime('America/New_York', new Date('2026-12-14T02:00:00Z')), {weekday:'Sun',date:'2026-12-13',time:'21:00'});
  assert.throws(()=>createAutomation(user.id,{timezone:'Not/AZone'}));
  const settings = {savedSearch:{query:'Security Analyst'},applicationsPerDay:3,maxCreditsPerDay:5};
  const auto = createAutomation(user.id,{...settings,mode:'auto'});
  let calls = 0;
  setBrowserSubmitter(async () => { calls++; return {ok:true,confirmed:true,confirmationText:'Application received'}; });
  t.after(()=>setBrowserSubmitter(null));
  const results = await Promise.all([runAutomation(auto),runAutomation(auto)]);
  assert.equal(results[0].applied,1);
  assert.equal(results[0].needsAccount,1);
  assert.equal(results[1].skippedReason,'Already run today');
  assert.equal(calls,1);
  assert.equal(getBalance(user.id),10);
  assert.match(require('../src/agent').startChat({userId:user.id}).pending,/Which shift/);
  const review = createAutomation(user.id,settings);
  assert.equal(review.mode,'review');
  assert.equal((await runAutomation(review)).applied,0);
  assert.equal(calls,1);
});

test('automatic schedules are held until the controlled staging test passes', async () => {
  const user = await auth.signup({ email: 'staging-gate@example.com', password: 'password123', name: 'Gate Test' });
  getDb().prepare('UPDATE users SET email_verified_at=? WHERE id=?').run(new Date().toISOString(), user.id);
  const { createAutomation, runAutomation } = require('../src/automation');
  const auto = createAutomation(user.id, { savedSearch: { query: 'Security Analyst' }, applicationsPerDay: 3, maxCreditsPerDay: 5, mode: 'auto' });
  delete process.env.ATS_STAGING_VERIFIED;
  try {
    const held = await runAutomation(auto);
    assert.match(held.skippedReason || '', /staging/i);
    assert.equal(held.applied, 0);
  } finally {
    process.env.ATS_STAGING_VERIFIED = 'true';
  }
  // With the flag set, the same schedule is allowed to run (no jobs mocked
  // here, so it simply finds nothing and reports zero).
  getDb().prepare("INSERT INTO resumes (id,user_id,original_name,text_content) VALUES ('gate-resume',?,'cv.pdf','Security Analyst')").run(user.id);
  const allowed = await runAutomation(auto);
  assert.equal(allowed.skippedReason, undefined);
});

test('unsupported channels never succeed, email needs both allowlist and acceptance', async t => {
  const {submitViaChannel} = require('../src/apply');
  const mail = require('../src/email');
  const job = {apply_type:'company',apply_email:'jobs@example.com',title:'Engineer'};
  const user = {email:'test@example.com',name:'Test'};
  const draft = {packet_json:JSON.stringify({resumeTailored:'Resume',coverLetter:'Hello'})};
  assert.equal((await submitViaChannel(job,user,draft)).ok,false);
  job.apply_type = 'email';
  process.env.APPLICATION_EMAIL_ALLOWLIST = '';
  t.after(()=>delete process.env.APPLICATION_EMAIL_ALLOWLIST);
  assert.equal((await submitViaChannel(job,user,draft)).ok,false);
  process.env.APPLICATION_EMAIL_ALLOWLIST = job.apply_email;
  let accepted = [];
  t.mock.method(mail,'getTransporter',()=>({sendMail:async data=>{
    assert.equal(data.attachments[0].content.slice(0,4).toString(),'%PDF');
    return {accepted,messageId:'fixture-receipt'};
  }}));
  assert.equal((await submitViaChannel(job,user,draft)).ok,false);
  accepted = [job.apply_email];
  assert.equal((await submitViaChannel(job,user,draft)).confirmation.messageId,'fixture-receipt');
});
