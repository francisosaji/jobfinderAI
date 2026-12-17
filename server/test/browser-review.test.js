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
