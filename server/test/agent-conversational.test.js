'use strict';
/**
 * Conversational agent: durable memory, resume-driven saved searches,
 * daily refresh, in-chat scan/submit, and cross-path dedupe.
 * No board scan runs here — the scan is stubbed to seeded jobs.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('node:http');
const assert = require('node:assert/strict');
const test = require('node:test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jf-agent-'));
process.env.DATA_DIR = tmp;
process.env.DATABASE_PATH = path.join(tmp, 'agent.db');
process.env.JWT_SECRET = 'x'.repeat(24);
process.env.EMAIL_MODE = 'test';
process.env.BULK_STEP_DELAY_MS = '1';
process.env.ATS_AUTOSUBMIT = 'true';
process.env.ATS_STAGING_VERIFIED = 'true';

const { getDb, initDb } = require('../src/db');
initDb();
const agent = require('../src/agent');
const { chatTurn, startChat, rememberFact, recallFacts, setScanJobsForTests } = agent;
const resumeSearch = require('../src/resumeSearch');
const { signup } = require('../src/auth');
const { getBalance } = require('../src/credits');
const { serializeJob } = require('../src/jobs');
const { getApplication, submitApplication } = require('../src/apply');
const { startBulkRun, approveBulkRun, getRun } = require('../src/bulkApply');
const automation = require('../src/automation');
const live = require('../src/ats/live');

async function makeUser(email) {
  const user = await signup({ email, password: 'Test-agent-321', name: 'Agent User' });
  getDb().prepare('UPDATE users SET email_verified_at=? WHERE id=?').run(new Date().toISOString(), user.id);
  return user;
}

function seedJob(id, { title = 'Analyst', company = 'Fixture', url = null, raw = {}, matchScore = 80 } = {}) {
  const jobUrl = url || ('http://127.0.0.1/' + id);
  getDb().prepare(`INSERT INTO jobs (id,external_id,source,title,company,url,apply_type,raw_json,match_score)
    VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(id, id, 'greenhouse', title, company, jobUrl, 'ats', JSON.stringify(raw), matchScore);
  return getDb().prepare('SELECT * FROM jobs WHERE id=?').get(id);
}

function seedResume(userId, text) {
  getDb().prepare(`INSERT INTO resumes (id, user_id, original_name, mime_type, text_content) VALUES (?,?,?,?,?)`)
    .run('res_' + userId.slice(0, 8) + '_' + Math.random().toString(36).slice(2, 6), userId, 'resume.pdf', 'application/pdf', text);
}

function stubScanFor(row) {
  return async () => [serializeJob(row)];
}

test.after(() => {
  setScanJobsForTests(null);
  automation.setScanJobsForTests(null);
});

test('memory: answered questions are not asked again across turns', async () => {
  const user = await makeUser('memory@example.test');
  const first = await chatTurn({ userId: user.id, message: 'Cybersecurity Analyst' });
  assert.match(first.reply, /industry/i);
  assert.doesNotMatch(first.reply, /What role are you looking for/);
  const second = await chatTurn({ userId: user.id, message: 'Technology' });
  assert.match(second.reply, /years of experience/i);
  assert.doesNotMatch(second.reply, /What role are you looking for|Which industry/);
  // A vague "find me jobs" now uses the remembered role instead of asking.
  const jobRow = seedJob('job_mem', { title: 'Cybersecurity Analyst', raw: { atsType: 'greenhouse' } });
  setScanJobsForTests(stubScanFor(jobRow));
  const third = await chatTurn({ userId: user.id, message: 'find me jobs' });
  assert.match(third.reply, /Found 1/);
  assert.doesNotMatch(third.reply, /Which job title/);
  assert.equal(third.jobs.length, 1);
  setScanJobsForTests(null);
});

test('memory: free-form facts round-trip and the conversation is summarised', async () => {
  const user = await makeUser('facts@example.test');
  rememberFact(user.id, 'target_company', 'Block');
  assert.equal(recallFacts(user.id).target_company, 'Block');
  const jobRow = seedJob('job_sum', { raw: { atsType: 'greenhouse' } });
  setScanJobsForTests(stubScanFor(jobRow));
  const answers = ['Cybersecurity Analyst', 'Technology', '5', 'Indianapolis', 'remote', '70000-90000', 'none', 'none'];
  for (const answer of answers) {
    await chatTurn({ userId: user.id, message: answer });
  }
  const profile = getDb().prepare('SELECT chat_state FROM profiles WHERE user_id=?').get(user.id);
  const state = JSON.parse(profile.chat_state);
  assert.ok(state.summary && state.summary.includes('Cybersecurity'), 'summary keeps the early turns: ' + (state.summary || ''));
  assert.ok(state.history.length <= 12, 'history is compacted, got ' + state.history.length);
  setScanJobsForTests(null);
});

test('memory: startChat greets with the remembered role', async () => {
  const user = await makeUser('greet@example.test');
  await chatTurn({ userId: user.id, message: 'Data Analyst' });
  const started = startChat({ userId: user.id });
  assert.match(started.reply, /Data Analyst/);
});

test('small talk answers naturally and stays job-focused', async () => {
  const user = await makeUser('smalltalk@example.test');
  const how = await chatTurn({ userId: user.id, message: 'how are you?' });
  assert.match(how.reply, /Doing well/);
  const what = await chatTurn({ userId: user.id, message: 'what can you do?' });
  assert.match(what.reply, /search job boards/);
});

test('resume-driven saved searches are derived and refreshed daily', async () => {
  const user = await makeUser('resume-search@example.test');
  seedResume(user.id, 'Francis Osaji\nCybersecurity Analyst\nSecurity Engineer at RockPay\nBSc Computer Science');
  const searches = resumeSearch.deriveSearchesFromResume(user.id);
  const queries = searches.map((s) => s.query);
  assert.ok(queries.includes('Cybersecurity Analyst'), 'derived: ' + queries.join(', '));
  assert.ok(queries.includes('Security Engineer'), 'derived: ' + queries.join(', '));
  let n = 0;
  const stubScan = async (params) => {
    n += 1;
    const id = 'job_scan_' + n;
    getDb().prepare(`INSERT INTO jobs (id,external_id,source,title,company,url,apply_type,raw_json,match_score,dedupe_key)
      VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(id, id, 'greenhouse', params.query, 'Stub Co', 'https://example.test/jobs/' + n, 'ats', JSON.stringify({ atsType: 'greenhouse' }), 80, 'stub-' + n);
    return [serializeJob(getDb().prepare('SELECT * FROM jobs WHERE id=?').get(id))];
  };
  const first = await resumeSearch.refreshResumeSearches(user.id, { scan: stubScan, force: true });
  assert.equal(first.searches, 2);
  assert.equal(first.ran, 2);
  assert.equal(first.newJobs, 2);
  const second = await resumeSearch.refreshResumeSearches(user.id, { scan: stubScan });
  assert.equal(second.ran, 0);
  assert.equal(second.newJobs, 0);
  getDb().prepare("UPDATE resume_searches SET last_run_at=datetime('now','-2 days') WHERE user_id=?").run(user.id);
  const daily = await resumeSearch.runDailyJobRefresh({ scan: stubScan });
  const mine = daily.find((r) => r.userId === user.id);
  assert.ok(mine && mine.ran === 2 && mine.newJobs === 2, 'daily refresh: ' + JSON.stringify(mine));
});

test('in-chat submit with the gates off prepares drafts and says so', async () => {
  const user = await makeUser('gates-off@example.test');
  seedResume(user.id, 'Analyst with five years of experience.');
  const jobRow = seedJob('job_gate', { title: 'Support Analyst', raw: { atsType: 'greenhouse', applyUrl: 'http://127.0.0.1/form', canAutoSubmit: true, atsQuestions: [] } });
  setScanJobsForTests(stubScanFor(jobRow));
  await chatTurn({ userId: user.id, message: 'find support analyst jobs' });
  delete process.env.ATS_AUTOSUBMIT;
  const result = await chatTurn({ userId: user.id, message: 'submit job 1' });
  process.env.ATS_AUTOSUBMIT = 'true';
  assert.match(result.reply, /Automatic submission is off/);
  assert.match(result.reply, /prepared/);
  assert.equal(getApplication(user.id, 'job_gate')?.status, 'in_review');
  assert.equal(getBalance(user.id), 15);
  setScanJobsForTests(null);
});

test('in-chat submit, dedupe across chat, Jobs bulk, direct submit and automation', async (t) => {
  let received = [];
  const fixture = http.createServer((req, res) => {
    if (req.url === '/robots.txt') return res.end('User-agent: *\nAllow: /');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.method === 'POST') {
      let data = '';
      req.on('data', (b) => { data += b; });
      req.on('end', () => { received.push(data); res.end('<p>Thank you for applying</p>'); });
      return;
    }
    res.end('<form method="post"><input type="text" name="notes"><button type="submit">Submit</button></form>');
  });
  await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
  t.after(() => fixture.close());
  const url = 'http://127.0.0.1:' + fixture.address().port + '/form';
  const user = await makeUser('dedupe@example.test');
  t.after(async () => { await live.cancelForUser(user.id).catch(() => {}); live.resetForTests(); });
  seedResume(user.id, 'Analyst with five years of experience in support and security operations.');
  const jobRow = seedJob('job_dedupe', {
    title: 'Support Analyst', url,
    raw: { atsType: 'greenhouse', applyUrl: url, canAutoSubmit: true, atsQuestions: [] },
  });
  setScanJobsForTests(stubScanFor(jobRow));
  await chatTurn({ userId: user.id, message: 'find support analyst jobs' });

  const eligible = await chatTurn({userId:user.id, message:'Which of my current job matches support automatic submission? Show details only.'});
  assert.equal(eligible.intent, 'supported_matches');
  assert.equal(eligible.jobs[0].id, jobRow.id);
  assert.equal(eligible.jobs[0].listIndex, 1);
  assert.equal(received.length, 0);
  assert.equal(getBalance(user.id), 15);

  // 1) Chat submit: one confirmed submission, 5 credits, one employer POST.
  const submitted = await chatTurn({ userId: user.id, message: 'submit job 1' });
  assert.match(submitted.reply, /submitted ✓/);
  assert.equal(getBalance(user.id), 10);
  assert.equal(received.length, 1);
  assert.equal(getApplication(user.id, 'job_dedupe')?.status, 'submitted');
  assert.equal(getDb().prepare('SELECT COUNT(*) AS c FROM applications WHERE user_id=? AND job_id=?').get(user.id, 'job_dedupe').c, 1);

  // 2) Same job via chat again: blocked, no charge, no second POST.
  const again = await chatTurn({ userId: user.id, message: 'submit job 1' });
  assert.match(again.reply, /already submitted/i);
  assert.equal(getBalance(user.id), 10);
  assert.equal(received.length, 1);

  // 3) Same job via Jobs bulk: skipped as already applied.
  const { run } = startBulkRun(user.id, ['job_dedupe']);
  for (let i = 0; i < 200; i++) {
    const current = getRun(user.id, run.id);
    if (current.run.phase === 'awaiting_approval' || current.run.status === 'done') break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const approved = await approveBulkRun(user.id, run.id, { reviewFirst: false });
  const item = approved.items[0];
  assert.equal(item.status, 'skipped');
  assert.match(item.reason || '', /Already applied/);
  assert.equal(getBalance(user.id), 10);
  assert.equal(received.length, 1);

  // 4) Same job via direct submit: 409, no charge.
  await assert.rejects(submitApplication(user.id, 'job_dedupe'), /already applied/i);
  assert.equal(getBalance(user.id), 10);

  // 5) Same job via automation: skipped, nothing applied.
  automation.setScanJobsForTests(stubScanFor(jobRow));
  getDb().prepare(`INSERT INTO automations (id, user_id, name, days, time_of_day, timezone, applications_per_day, max_credits_per_day, min_match, saved_search_json, mode, status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run('auto_dedupe', user.id, 'Dedupe test', '[]', '09:00', 'America/New_York', 3, 15, 0, JSON.stringify({ query: 'Support Analyst' }), 'auto', 'active');
  const summary = await automation.runAutomation({ id: 'auto_dedupe' });
  assert.ok(summary.skipped >= 1, 'automation skipped: ' + JSON.stringify(summary));
  assert.equal(summary.applied, 0);
  assert.equal(getBalance(user.id), 10);
  assert.equal(received.length, 1);
  automation.setScanJobsForTests(null);
  setScanJobsForTests(null);
});

test('history distinguishes incomplete forms and uncertain receipts from ready drafts', async () => {
  const user = await makeUser('history-counts@example.test');
  for (const status of ['needs_click','needs_verification','in_review']) {
    const job = seedJob('history_' + status, {title:status});
    getDb().prepare('INSERT INTO applications(id,user_id,job_id,status,origin,packet_json) VALUES (?,?,?,?,?,?)')
      .run('app_' + status,user.id,job.id,status,'manual',JSON.stringify({job:{canAutoSubmit:true, autoSubmitEnabled:true}}));
  }
  const result = await chatTurn({userId:user.id,message:'How are my applications doing?'});
  assert.match(result.reply,/0 submitted, 1 ready to submit, 1 needing your attention, 1 awaiting confirmation/);
  assert.equal(getBalance(user.id),15);
});

test('discussion, cancellation and one-shot continuation after a missing answer', async t => {
  const user = await makeUser('continue@example.test');
  seedResume(user.id, 'Support analyst with five years of experience.');
  const ats = require('../src/ats/submit');
  const calls = [];
  ats.setBrowserSubmitter(async ({answers}) => {
    calls.push(answers);
    return {ok:true,confirmed:true,confirmationNumber:'LOCAL-ONE'};
  });
  t.after(() => { ats.setBrowserSubmitter(null); setScanJobsForTests(null); });
  const row = seedJob('job_continue',{title:'Support Analyst',raw:{
    atsType:'greenhouse',canAutoSubmit:true,applyUrl:'http://127.0.0.1/continue',
    atsQuestions:[{name:'project',label:'Describe a project you enjoyed',required:true,type:'text'}]
  }});
  setScanJobsForTests(stubScanFor(row));
  const say = message => chatTurn({userId:user.id,message});
  await say('find support analyst jobs');
  assert.match((await say('Which job should I apply for?')).reply,/Support Analyst/);
  assert.match((await say('Why that one?')).reply,/Support Analyst/);
  assert.match((await say('Apply for me job 1')).reply,/resume automatically/);
  assert.match((await say("Can you explain this question?")).reply,/Nothing sent/);
  assert.match((await say("Yes")).reply,/Nothing sent/);
  assert.equal(calls.length,0);
  assert.match((await say('cancel')).reply,/stopped/);
  assert.equal(calls.length,0);
  assert.equal(getBalance(user.id),15);
  assert.match((await say('Apply for me [job_stale]')).reply,/Nothing sent/);
  assert.equal(calls.length,0);
  assert.match((await say('Apply for me [job_continue]')).reply,/Describe a project/);
  assert.match((await say('Answer: Improving the help desk')).reply,/submitted ✓/);
  assert.equal(calls.length,1);
  assert.ok(calls[0].some(a=>a.value==='Improving the help desk'));
  assert.equal(getBalance(user.id),10);
  assert.match((await say('submit job 1')).reply,/already submitted/);
  assert.equal(calls.length,1);
});
