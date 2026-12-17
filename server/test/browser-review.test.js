'use strict';
// Run with node --test test/browser-review.test.js after installing Playwright Chromium.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
process.env.DATA_DIR = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'jf-review-'));
process.env.DATABASE_PATH = process.env.DATA_DIR + '/review.db';
process.env.EMAIL_MODE = 'test';
process.env.JWT_SECRET = 'test-review';
process.env.BULK_STEP_DELAY_MS = '1';
process.env.ATS_AUTOSUBMIT = 'true';
const { getDb, initDb } = require('../src/db');
initDb();
const live = require('../src/ats/live');
const { startBulkRun, getRun, approveBulkRun } = require('../src/bulkApply');
const { getBalance } = require('../src/credits');

test('applicant reviews an incomplete form in Chromium before handing it back', async t => {
  let received = [];
  const fixture = http.createServer((req, res) => {
    if (req.url === '/robots.txt') return res.end('User-agent: *\nAllow: /');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.method === 'POST') {
      let data = '';
      req.on('data', b => data += b);
      req.on('end', () => {
        received.push(new URLSearchParams(data));
        res.end('<p>Thank you for applying</p>');
      });
      return;
    }
    res.end('<form method="post"><textarea name="example" required style="width:300px;height:120px"></textarea><select name="choice"><option>A</option><option>B</option></select><button type="submit">Submit</button></form>');
  });
  await new Promise(resolve => fixture.listen(0,'127.0.0.1',resolve));
  t.after(() => { live.resetForTests(); fixture.close(); });
  const url = 'http://127.0.0.1:' + fixture.address().port + '/form';
  const user = await require('../src/auth').signup({email:'review@example.test',password:'Test-review-321',name:'Test User'});
  getDb().prepare('UPDATE users SET email_verified_at=? WHERE id=?').run(new Date().toISOString(), user.id);
  const raw = {atsType:'greenhouse', applyUrl:url, canAutoSubmit:true, atsQuestions:[
    {id:'example', label:'Describe a specific project you enjoyed', type:'text', required:true}
  ]};
  getDb().prepare('INSERT INTO jobs (id,external_id,source,title,company,url,apply_type,raw_json) VALUES (?,?,?,?,?,?,?,?)')
    .run('local','local','greenhouse','Analyst','Fixture',url,'ats',JSON.stringify(raw));
  const { run } = startBulkRun(user.id,['local']);
  const wait = async phase => {
    for (let i=0;i<300;i++) {
      const data = getRun(user.id,run.id);
      if (data.run.phase === phase) return data.items[0];
      if (data.run.status === 'done') throw Error(data.items[0].reason);
      await new Promise(resolve => setTimeout(resolve,50));
    }
    throw Error('Timed out waiting for ' + phase);
  };
  await wait('awaiting_approval');
  const result = approveBulkRun(user.id,run.id,{reviewFirst:true});
  await assert.rejects(approveBulkRun(user.id,run.id), {status:409});
  const { applicationId } = await wait('needs_live');
  const input = body => live.applyInput(user.id,applicationId,body);
  assert.equal((await live.frameFor(user.id,applicationId)).kind,'applicant');
  assert.equal(getBalance(user.id),15);
  await assert.rejects(input({type:'insert',text:'wrong focus'}), {status:409});
  await input({type:'click',x:35,y:35,width:412,height:780});
  const answer = 'Résumé ' + 'a'.repeat(700);
  await input({type:'insert',text:answer});
  await input({type:'key',key:'Tab'});
  await input({type:'key',key:'ArrowDown'});
  assert.equal(received.length,0);
  await live.continueSession(user.id,applicationId);
  assert.equal((await result).run.phase,'running');
  assert.equal((await wait('done')).status,'submitted');
  assert.equal(received.length,1);
  assert.equal(received[0].get('example'), answer);
  assert.equal(received[0].get('choice'),'B');
  assert.equal(getBalance(user.id),10);
});

test('controlled fields persist and email verification never repeats submission', async t => {
  const { fillAnswers, clickSubmitAndConfirm } = require('../src/ats/browser');
  const browser = await require('playwright').chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<form><input id="first_name" required>
    <button type="submit">Submit application</button></form>
    <script>
      const field = document.querySelector('input');
      const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      let tracked = '', saved = '';
      Object.defineProperty(field, 'value', {
        get: native.get, set(v) { tracked = v; native.set.call(this, v); }
      });
      field.oninput = () => { if (tracked !== field.value) saved = field.value; };
      field.onblur = () => { field.value = saved; };
      window.posts = 0;
      document.querySelector('form').onsubmit = e => {
        e.preventDefault();
        window.posts++;
        document.body.insertAdjacentHTML('beforeend','<p>A verification code was sent to your email</p><input maxlength="1" required>');
      };
    </script>`);
  assert.deepEqual(await fillAnswers(page, [{ name:'first_name', label:'First name', value:'Alex', required:true }]), []);
  await page.locator('#first_name').blur();
  assert.equal(await page.locator('#first_name').inputValue(), 'Alex');
  const meta = { atsType:'greenhouse', applicationId:'fixture' };
  for (let i=0; i<2; i++) {
    const result = await clickSubmitAndConfirm(page, meta);
    assert.match(result.notice, /Check your email/);
    assert.ok(!result.confirmed);
  }
  assert.equal(await page.evaluate(() => window.posts), 1);
  await page.setContent('<p>Thank you for applying!</p>');
  assert.equal((await clickSubmitAndConfirm(page, meta)).confirmed, true);
});

test('Block Apply reveals only the matching board frame and accepts applicant input', async t => {
  const { blockForm, fillAnswers } = require('../src/ats/browser');
  const browser = await require('playwright').chromium.launch();
  t.after(async () => { live.resetForTests(); await browser.close(); });
  const page = await browser.newPage();
  const url = 'https://block.xyz/careers/jobs/123?gh_jid=123';
  await page.route('**/*', route => route.fulfill({contentType:'text/html; charset=utf-8',
    body:route.request().url() === url ?
      `<iframe src="https://boards.greenhouse.io/embed/job_app?token=321"></iframe>
       <button onclick="this.insertAdjacentHTML('afterend',document.querySelector('template').innerHTML)">Apply →</button>
       <template><iframe src="https://boards.greenhouse.io/embed/job_app?token=123"></iframe></template>` :
      '<form><input id="first_name" required><input id="last_name" required></form>'
  }));
  await page.goto(url);
  const frame = await blockForm(page,url,async () => true);
  assert.match(frame.url(), /token=123$/);
  assert.deepEqual(await fillAnswers(frame,[{name:'first_name',label:'First Name',value:'Alex',required:true}]),[]);
  assert.equal(await frame.locator('#first_name').inputValue(),'Alex');
  live.tryAdopt({page,inputFrame:frame,applicationId:'embed',userId:'candidate'});
  const input = body => live.applyInput('candidate','embed',body);
  const { field } = await input({type:'nextBlank'});
  assert.equal(field.label,'last name');
  assert.equal(field.required,true);
  await frame.locator('#first_name').click();
  await assert.rejects(input({type:'insert',text:'Wrong',revision:field.revision}),{status:409});
  assert.equal(await frame.locator('#first_name').inputValue(),'Alex');
  const next = await input({type:'nextBlank'});
  const updated = await input({type:'insert',text:'Example',revision:next.field.revision});
  assert.equal(updated.field.filled,true);
  assert.equal(JSON.stringify(updated.field).includes('Example'),false);
  await assert.rejects(input({type:'nextBlank'}),{status:409});
  assert.equal(await frame.locator('#last_name').inputValue(),'Example');
  assert.equal(await page.frame({url:/token=321$/}).locator('#first_name').inputValue(),'');
});

test('agent repairs a blank contact field and leaves a rejected response for review', async t => {
  const { fillAnswers } = require('../src/ats/browser');
  const browser = await require('playwright').chromium.launch();
  t.after(()=>browser.close());
  const page = await browser.newPage();
  await page.setContent(`<input id="first_name" oninput="if(!this.dataset.tried){this.dataset.tried=1;this.value=''}">
    <input id="last_name" oninput="this.value=''">`);
  const missing = await fillAnswers(page, ['first_name','last_name'].map(key=>({key,name:key,label:key,value:'Alex',required:true})));
  assert.deepEqual(missing,['last_name']);
  assert.equal(await page.locator('#first_name').inputValue(),'Alex');
});

test('delayed confirmation settles a live session without a second click', async t => {
  live.resetForTests();
  t.after(()=>live.resetForTests());
  let clicks = 0;
  live.tryAdopt({userId:'owner',applicationId:'delayed',page:{screenshot:async()=>Buffer.from('ok')},
    checkOnly:()=>true,readConfirmation:async()=>({confirmed:true,confirmationText:'Application received'}),
    confirm:async()=>{clicks++;}});
  const status = await live.frameFor('owner','delayed');
  assert.equal(status.status,'submitted');
  assert.equal(clicks,0);
});

test('saved contact aliases work while verification stays out of applicant memory', () => {
  const { mapFields } = require('../src/ats/mapFields');
  const { isAnswerableQuestion } = require('../src/ats/answers');
  const result = mapFields([{label:'Given name'},{label:'Contact number'}],{name:'Alex Example',savedAnswers:{phone:'5550100'}});
  assert.deepEqual(result.answers.map(a=>a.value),['Alex','5550100']);
  assert.equal(isAnswerableQuestion({key:'q:email_verification_code',label:'Email verification code'}),false);
});



test('guided menu only updates the selected field and rejects stale options', async t=>{
  const browser = await require('playwright').chromium.launch();
  t.after(async()=>{live.resetForTests();await browser.close();});
  const page = await browser.newPage();
  await page.setContent('<select required aria-label="Shift"><option value="" disabled selected>Pick</option><option>Day</option><option>Night</option></select>');
  live.tryAdopt({page,applicationId:'menu',userId:'candidate'});
  const input=body=>live.applyInput('candidate','menu',body);
  const {field}=await input({type:'nextBlank'});
  assert.deepEqual(field.choices.map(o=>o.label),['Day','Night']);
  const pick={type:'choose',index:2,label:'Night',revision:field.revision};
  await assert.rejects(input({...pick,label:'Day'}),{status:409});
  await input(pick);
  assert.equal(await page.locator('select').inputValue(),'Night');
  await assert.rejects(input(pick),{status:409});
});

test('agent chooses a unique exact option from the linked list only',async t=>{
  const {fillAnswers}=require('../src/ats/browser');
  const browser=await require('playwright').chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.setContent(`<input role="combobox" id="eligible" aria-controls="mine" onclick="document.getElementById('mine').hidden=false">
    <div role="listbox"><div role="option" onclick="throw Error('wrong list')">Yes</div></div>
    <div role="listbox" id="mine" hidden><div role="option">Yes with conditions</div>
    <div role="option" onclick="document.getElementById('eligible').value='Yes';this.parentElement.hidden=true">Yes</div></div>`);
  const q={name:'eligible',label:'Eligible',key:'work_authorization',value:'Yes',required:true};
  assert.deepEqual(await fillAnswers(page,[q]),[]);
  assert.deepEqual(await fillAnswers(page,[{...q,value:'No'}]),['Eligible']);
  assert.equal(await page.locator('#eligible').inputValue(),'Yes');
  await page.locator('#eligible').fill('');
  await page.locator('#mine').evaluate(el=>el.append(el.lastElementChild.cloneNode(true)));
  assert.deepEqual(await fillAnswers(page,[q]),['Eligible']);
  assert.equal(await page.locator('#eligible').inputValue(),'');
});

test('live date and checkbox fields are described, set, and found by nextBlank', async t => {
  const browser = await require('playwright').chromium.launch();
  t.after(() => { live.resetForTests(); browser.close(); });
  const page = await browser.newPage();
  await page.setContent(`<form>
    <label>Full name <input type="text" name="full_name" required></label>
    <label>Start date <input type="date" name="start" required></label>
    <label><input type="checkbox" name="consent" required> I consent</label>
  </form>`);
  live.tryAdopt({ page, browser, userId: 'candidate', applicationId: 'live-dates', atsType: 'greenhouse', kind: 'review', applyUrl: 'https://boards.greenhouse.io/example/jobs/1' });
  const input = body => live.applyInput('candidate', 'live-dates', body);
  await page.locator('input[type=date]').click();
  const dateField = (await input({ type: 'inspect' })).field;
  assert.equal(dateField.kind, 'date');
  assert.equal(dateField.filled, false);
  await input({ type: 'date', value: '2026-03-01', revision: dateField.revision });
  assert.equal(await page.locator('input[type=date]').inputValue(), '2026-03-01');
  await page.locator('input[type=checkbox]').focus();
  const boxField = (await input({ type: 'inspect' })).field;
  assert.equal(boxField.kind, 'checkbox');
  assert.equal(boxField.filled, false);
  await input({ type: 'toggle', revision: boxField.revision });
  assert.equal(await page.locator('input[type=checkbox]').isChecked(), true);
  // Date and checkbox are filled; the empty required text field is next.
  const next = (await input({ type: 'nextBlank' })).field;
  assert.equal(next.kind, 'text');
  assert.equal(next.label, 'Full name');
});

test('live upload attaches a file to the employer form and rejects a form without one', async t => {
  const browser = await require('playwright').chromium.launch();
  t.after(() => { live.resetForTests(); browser.close(); });
  const filePath = require('node:path').join(process.env.DATA_DIR, 'live-resume.pdf');
  fs.writeFileSync(filePath, '%PDF-1.4\n%live test\n');
  const page = await browser.newPage();
  await page.setContent('<form><input type="file" id="resume"></form>');
  live.tryAdopt({ page, browser, userId: 'candidate', applicationId: 'live-upload', atsType: 'greenhouse', kind: 'review' });
  const attached = await live.uploadToSession('candidate', 'live-upload', { path: filePath, name: 'resume.pdf' });
  assert.deepEqual(attached, { attached: true, fileName: 'resume.pdf' });
  assert.equal(await page.locator('#resume').evaluate(el => el.files.length), 1);
  const plain = await browser.newPage();
  await plain.setContent('<form><input type="text" name="name"></form>');
  live.tryAdopt({ page: plain, browser, userId: 'candidate', applicationId: 'live-upload-none', atsType: 'greenhouse', kind: 'review' });
  await assert.rejects(live.uploadToSession('candidate', 'live-upload-none', { path: filePath, name: 'resume.pdf' }), { status: 409 });
});

test('live toolbar data and durable metadata survive a restart', async t => {
  const browser = await require('playwright').chromium.launch();
  t.after(() => { live.resetForTests(); browser.close(); });
  const page = await browser.newPage();
  await page.setContent('<form><input type="text" name="name"></form>');
  // The durable record references users(id), so the session belongs to a real account.
  const user = await require('../src/auth').signup({ email: 'live-meta@example.test', password: 'Test-live-321', name: 'Meta User' });
  live.tryAdopt({ page, browser, userId: user.id, applicationId: 'live-meta', atsType: 'greenhouse', kind: 'review', applyUrl: 'https://boards.greenhouse.io/example/jobs/1' });
  const view = live.publicStatus(user.id, 'live-meta');
  assert.equal(view.domain, 'boards.greenhouse.io');
  assert.ok(view.expiresAt > Date.now() && view.expiresAt <= Date.now() + 10 * 60 * 1000);
  const record = live.liveSessionRecord(user.id, 'live-meta');
  assert.equal(record.status, 'open');
  assert.equal(record.apply_url, 'https://boards.greenhouse.io/example/jobs/1');
  // A restart clears in-memory sessions; the durable record still explains it.
  live.resetForTests();
  const afterRestart = live.publicStatus(user.id, 'live-meta');
  assert.equal(afterRestart.status, 'needs_click');
});

test('a lost employer frame is re-verified and the session survives on the top page', async t => {
  const browser = await require('playwright').chromium.launch();
  t.after(() => { live.resetForTests(); browser.close(); });
  const fixture = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.url === '/frame') return res.end('<form><input type="text" name="name" required></form>');
    res.end('<iframe src="/frame" style="width:400px;height:600px"></iframe>');
  });
  await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
  t.after(() => fixture.close());
  const base = 'http://127.0.0.1:' + fixture.address().port;
  const page = await browser.newPage();
  await page.goto(base + '/form');
  const frame = page.frame({ url: /\/frame$/ });
  assert.ok(frame, 'frame found');
  const session = live.tryAdopt({ page, browser, userId: 'candidate', applicationId: 'live-frame', atsType: 'greenhouse', kind: 'review', applyUrl: base + '/form', inputFrame: frame });
  assert.ok(session);
  await page.evaluate(() => document.querySelector('iframe').remove());
  await live.capture(session);
  assert.equal(session.inputFrame, null);
  assert.match(session.notice, /could not find/i);
  assert.equal(live.publicStatus('candidate', 'live-frame').status, 'open');
});

async function blockTestUser(email) {
  const user = await require('../src/auth').signup({ email, password: 'Test-block-321', name: 'Block User' });
  getDb().prepare('UPDATE users SET email_verified_at=? WHERE id=?').run(new Date().toISOString(), user.id);
  return user;
}

function blockSeedResume(userId, text, fileName) {
  const filePath = fileName ? require('node:path').join(process.env.DATA_DIR, fileName) : null;
  if (filePath) fs.writeFileSync(filePath, '%PDF-1.4\n%original resume file\n');
  getDb().prepare(`INSERT INTO resumes (id, user_id, original_name, mime_type, storage_path, text_content) VALUES (?,?,?,?,?,?)`)
    .run('res_block_' + Math.random().toString(36).slice(2, 8), userId, fileName || 'resume.pdf', 'application/pdf', filePath, text);
  return filePath;
}

function blockSeedJob(id, url, raw) {
  getDb().prepare(`INSERT INTO jobs (id,external_id,source,title,company,url,apply_type,raw_json) VALUES (?,?,?,?,?,?,?,?)`)
    .run(id, id, 'greenhouse', 'Analyst', 'Fixture', url, 'ats', JSON.stringify(raw));
}

test('Block fixture: no confirmation after click needs verification, never auto-retries', async t => {
  const fixture = http.createServer((req, res) => {
    if (req.url === '/robots.txt') return res.end('User-agent: *\nAllow: /');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.method === 'POST') return res.end('<p>Thanks, we will be in touch soon.</p>');
    res.end('<form method="post"><input type="text" name="notes"><button type="submit">Submit</button></form>');
  });
  await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
  t.after(() => { live.resetForTests(); fixture.close(); });
  const url = 'http://127.0.0.1:' + fixture.address().port + '/form';
  const user = await blockTestUser('block-no-receipt@example.test');
  t.after(async () => { await live.cancelForUser(user.id).catch(() => {}); live.resetForTests(); });
  blockSeedResume(user.id, 'Analyst with five years of experience.');
  blockSeedJob('job_block_noreceipt', url, { atsType: 'greenhouse', applyUrl: url, canAutoSubmit: true, atsQuestions: [] });
  const { submitApplication, verifyApplication } = require('../src/apply');
  const result = await submitApplication(user.id, 'job_block_noreceipt');
  assert.equal(result.application.status, 'needs_verification');
  assert.equal(result.application.reasonCode, 'not_confirmed');
  assert.equal(result.needsVerification, true);
  assert.equal(getBalance(user.id), 15);
  // A second attempt is blocked, not retried: the employer may already have it.
  await assert.rejects(submitApplication(user.id, 'job_block_noreceipt'), /may already have been sent|check with the employer/i);
  assert.equal(getBalance(user.id), 15);
  // The applicant says it was not received: failed, still no charge.
  const denied = await verifyApplication(user.id, result.application.id, false);
  assert.equal(denied.application.status, 'failed');
  assert.equal(getBalance(user.id), 15);
  // A second job, same silent form: the applicant confirms it did arrive.
  blockSeedJob('job_block_noreceipt2', url + '?job=2', { atsType: 'greenhouse', applyUrl: url + '?job=2', canAutoSubmit: true, atsQuestions: [] });
  const second = await submitApplication(user.id, 'job_block_noreceipt2');
  assert.equal(second.application.status, 'needs_verification');
  const before = getDb().prepare("SELECT COUNT(*) AS c FROM emails WHERE user_id=? AND kind='application_submitted'").get(user.id).c;
  const confirmed = await verifyApplication(user.id, second.application.id, true);
  assert.equal(confirmed.application.status, 'submitted');
  assert.equal(getBalance(user.id), 15);
  const after = getDb().prepare("SELECT COUNT(*) AS c FROM emails WHERE user_id=? AND kind='application_submitted'").get(user.id).c;
  assert.equal(after - before, 1);
});

test('Block fixture: confirmation number is captured from the receipt', async t => {
  const { parseConfirmationNumber } = require('../src/ats/browser');
  const browser = await require('playwright').chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<p>Thank you for applying. Your confirmation number is ABC-123456.</p>');
  assert.equal(await parseConfirmationNumber(page), 'ABC-123456');
  await page.setContent('<p>Application received. Reference #: GH-98765.</p>');
  assert.equal(await parseConfirmationNumber(page), 'GH-98765');
  await page.setContent('<p>Thanks for your interest. We will review your application.</p>');
  assert.equal(await parseConfirmationNumber(page), null);
  // End to end: the number lands on the confirmed application.
  const fixture = http.createServer((req, res) => {
    if (req.url === '/robots.txt') return res.end('User-agent: *\nAllow: /');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.method === 'POST') return res.end('<p>Thank you for applying. Your confirmation number is BLK-2026-7788.</p>');
    res.end('<form method="post"><input type="text" name="notes"><button type="submit">Submit</button></form>');
  });
  await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
  t.after(() => { live.resetForTests(); fixture.close(); });
  const url = 'http://127.0.0.1:' + fixture.address().port + '/form';
  const user = await blockTestUser('block-receipt@example.test');
  t.after(async () => { await live.cancelForUser(user.id).catch(() => {}); live.resetForTests(); });
  blockSeedResume(user.id, 'Analyst with five years of experience.');
  blockSeedJob('job_block_receipt', url, { atsType: 'greenhouse', applyUrl: url, canAutoSubmit: true, atsQuestions: [] });
  const { submitApplication } = require('../src/apply');
  const result = await submitApplication(user.id, 'job_block_receipt');
  assert.equal(result.application.status, 'submitted');
  assert.equal(result.application.confirmation.confirmationNumber, 'BLK-2026-7788');
  assert.equal(getBalance(user.id), 10);
});

test('Block fixture: the original resume file is uploaded, not a regeneration', async t => {
  const fixture = http.createServer((req, res) => {
    if (req.url === '/robots.txt') return res.end('User-agent: *\nAllow: /');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.method === 'POST') {
      let data = '';
      req.on('data', (b) => { data += b; });
      req.on('end', () => { fixture.posts.push(data); res.end('<p>Thank you for applying</p>'); });
      return;
    }
    res.end('<form method="post" enctype="multipart/form-data"><input type="file" name="resume" required><button type="submit">Submit</button></form>');
  });
  fixture.posts = [];
  await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
  t.after(() => { live.resetForTests(); fixture.close(); });
  const url = 'http://127.0.0.1:' + fixture.address().port + '/form';
  const user = await blockTestUser('block-upload@example.test');
  t.after(async () => { await live.cancelForUser(user.id).catch(() => {}); live.resetForTests(); });
  blockSeedResume(user.id, 'Analyst with five years of experience.', 'Francis_Osaji_Resume_2026.pdf');
  blockSeedJob('job_block_upload', url, {
    atsType: 'greenhouse', applyUrl: url, canAutoSubmit: true,
    atsQuestions: [{ id: 'resume', label: 'Resume', type: 'file', required: true }],
  });
  const { submitApplication } = require('../src/apply');
  const result = await submitApplication(user.id, 'job_block_upload');
  assert.equal(result.application.status, 'submitted');
  assert.equal(fixture.posts.length, 1);
  assert.match(fixture.posts[0], /Francis_Osaji_Resume_2026\.pdf/);
  assert.doesNotMatch(fixture.posts[0], /filename="Resume\.pdf"/);
});

test('Block fixture: education option mismatch asks instead of recording the wrong degree', async t => {
  const user = await blockTestUser('block-education@example.test');
  blockSeedResume(user.id, 'PhD Information Security, University of the Cumberlands.');
  require('../src/ats/answers').saveAnswer(user.id, 'reuse_education', 'PhD Information Security');
  blockSeedJob('job_block_edu', 'http://127.0.0.1/form', {
    atsType: 'greenhouse', applyUrl: 'http://127.0.0.1/form', canAutoSubmit: true,
    atsQuestions: [{ id: 'education_degree', label: 'Highest level of education', type: 'select', required: true, options: ['Information Systems', 'Computer Science'] }],
  });
  const { submitApplication } = require('../src/apply');
  const result = await submitApplication(user.id, 'job_block_edu');
  assert.equal(result.needsAnswers, true);
  assert.equal(result.application.status, 'needs_answers');
  const unknown = result.application.packet.unknownQuestions || [];
  assert.equal(unknown.length, 1);
  assert.match(unknown[0].prompt || '', /Information Systems/);
  assert.match(unknown[0].prompt || '', /Information Security/);
  assert.equal(getBalance(user.id), 15);
});
