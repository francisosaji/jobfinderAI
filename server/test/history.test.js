'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { archive, expireDrafts } = require('../src/history');
test.before(() => {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(),'history-'));
  process.env.DATABASE_PATH = path.join(process.env.DATA_DIR,'history.db');
  require('../src/db').initDb();
});
test.after(() => {
  require('../src/db').getDb().close();
  fs.rmSync(process.env.DATA_DIR,{recursive:true,force:true});
});
test('history protects owned, live, claimed and submitted records and restores inactive drafts', () => {
  const db = require('../src/db').getDb();
  db.exec("INSERT INTO users(id,email,password_hash) VALUES ('u','u@example.invalid','x'),('v','v@example.invalid','x')");
  for (const [id,status] of Object.entries({a:'draft',b:'submitted',c:'needs_live',d:'in_review',e:'needs_click',f:'draft',g:'draft'})) {
    db.prepare("INSERT INTO jobs(id,title,company,source,url) VALUES (?,'Role','Example','test',?)").run(id,id);
    db.prepare("INSERT INTO applications(id,job_id,user_id,status,created_at) VALUES (?,?,?,?,datetime('now','-8 days'))").run(id,id,id==='f'?'v':'u',status);
  }
  db.exec("UPDATE applications SET failure_reason='Submission unconfirmed' WHERE id='e'; INSERT INTO submission_claims (user_id,job_id,started_at,expires_at) VALUES('u','g',datetime('now'),datetime('now','+15 minutes'))");
  assert.equal(expireDrafts(db,'u'),2);
  assert.equal(archive(db,'u',['d'],false),1);
  assert.equal(expireDrafts(db,'u'),0);
  assert.equal(archive(db,'u',['a','b','c','d','e','f','g'],true),1);
  assert.equal(db.prepare('SELECT sum(credits_charged) AS n FROM applications').get().n,0);
});
test('checks delayed receipts once without a submit or an open dashboard', async t=>{
  const live = require('../src/ats/live');
  t.after(()=>live.resetForTests());
  let sent=0, settled=0, ready=false;
  live.setSettleHook((session,result)=>{if(result.confirmed) settled++;});
  live.tryAdopt({applicationId:'receipt',userId:'u',page:{},checkOnly:()=>true,
    readConfirmation:async()=>({confirmed:ready}),confirm:async()=>{sent++;}});
  await live.sweep();
  assert.equal(settled,0);
  ready=true;
  await Promise.all([live.sweep(),live.sweep()]);
  assert.equal(settled,1);
  assert.equal(sent,0);
});


test('only eligible incomplete browser attempts can reopen for review', () => {
  const {reviewState} = require('../src/history');
  const row = {status:'needs_click',failure_reason:'The live step was closed, so nothing was submitted.'};
  assert.equal(reviewState(row,true),'reopen');
  assert.equal(reviewState(row,false),null);
  for (const extra of [{stage:'Applied'},{credits_charged:5},{submitted_at:'today'},{archived_at:'today'},
    {status:'submitted'},{status:'needs_account'},{status:'needs_live'}])
    assert.equal(reviewState({...row,...extra},true),null);
  for (const extra of [{failure_reason:'The live step is no longer open'},{failure_reason:'Submission unconfirmed'},{packet_json:'{"atsDiagnostics":{"reason":"not_confirmed"}}'},
    {packet_json:'{"confirmation":{"text":"Received"}}'},{failure_reason:'Not accepted after the captcha'}])
    assert.equal(reviewState({...row,...extra},true),'verify');
});
