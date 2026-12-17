'use strict';
/**
 * Decision table for decideAtsOutcome: every gate the submit path can hit,
 * and the action + reason it must produce. Nothing here touches a browser
 * or a real employer — it pins the safety contract.
 */
const assert = require('node:assert/strict');
const test = require('node:test');
const { decideAtsOutcome } = require('../src/ats/submit');

const base = { atsType: 'greenhouse', enabled: true, browserResult: null, unknownRequired: [] };

test('unknown required questions ask first, never guess', () => {
  const out = decideAtsOutcome({
    ...base,
    unknownRequired: [{ key: 'work_authorization', label: 'Are you authorized to work in the US?', prompt: 'Are you authorized to work in the US?' }],
  });
  assert.equal(out.action, 'ask');
  assert.equal(out.reason_code, 'unmapped_required');
  assert.equal(out.questions.length, 1);
});

test('workday and other non-direct ATS types always need a click', () => {
  for (const atsType of ['workday', 'taleo', 'icims', null]) {
    const out = decideAtsOutcome({ ...base, atsType });
    assert.equal(out.action, 'needs_click', atsType);
    assert.match(out.reason, /not auto-submitted|needs your click/i);
    assert.match(out.reason, /Nothing was sent|no credits were charged/i);
  }
});

test('auto-submit off needs a click and says nothing was sent', () => {
  const out = decideAtsOutcome({ ...base, enabled: false });
  assert.equal(out.action, 'needs_click');
  assert.match(out.reason, /Automatic submit is turned off/);
  assert.match(out.reason, /Nothing was sent/);
});

test('a live browser hold reports the live kind, not a submission', () => {
  for (const liveKind of ['applicant', 'unmapped', 'captcha', 'review']) {
    const out = decideAtsOutcome({ ...base, browserResult: { live: true, liveKind } });
    assert.equal(out.action, 'needs_live', liveKind);
    assert.equal(out.liveKind, liveKind);
    assert.equal(out.reason_code, 'live_' + liveKind);
  }
});

test('a click that may have happened needs verification, never a retry', () => {
  const out = decideAtsOutcome({ ...base, browserResult: { mayHaveSubmitted: true } });
  assert.equal(out.action, 'needs_verification');
  assert.equal(out.reason_code, 'not_confirmed');
  assert.match(out.reason, /do not submit again/i);
  assert.match(out.reason, /No credits were charged/);
});

test('browser unavailable, captcha, login wall and robots all need a click', () => {
  const cases = [
    [{ browserUnavailable: true }, /browser is not available/],
    [{ captcha: true }, /captcha/],
    [{ loginWall: true }, /asked for a login/],
    [{ robotsBlocked: true }, /could not complete/],
    [{ unrecognized: true }, /could not complete/],
    [{ ok: false }, /could not complete/],
    [{ ok: true, confirmed: false }, /could not complete/],
  ];
  for (const [browserResult, re] of cases) {
    const out = decideAtsOutcome({ ...base, browserResult });
    assert.equal(out.action, 'needs_click', JSON.stringify(browserResult));
    assert.match(out.reason, re);
    assert.match(out.reason, /nothing was submitted/i);
  }
});

test('a confirmed receipt submits and keeps the confirmation number', () => {
  const out = decideAtsOutcome({
    ...base,
    browserResult: { ok: true, confirmed: true, confirmationText: 'Thank you for applying', confirmationNumber: 'GH-12345', screenshotPath: '/tmp/shot.png' },
  });
  assert.equal(out.action, 'submitted');
  assert.equal(out.reason_code, 'confirmed');
  assert.equal(out.confirmation.confirmationNumber, 'GH-12345');
  assert.equal(out.confirmation.text, 'Thank you for applying');
});

test('a confirmed receipt without a number still submits with a null number', () => {
  const out = decideAtsOutcome({ ...base, browserResult: { ok: true, confirmed: true, confirmationText: 'Application received' } });
  assert.equal(out.action, 'submitted');
  assert.equal(out.confirmation.confirmationNumber, null);
});

test('live hold wins over a possible submission, and ask wins over everything', () => {
  const liveFirst = decideAtsOutcome({ ...base, browserResult: { live: true, liveKind: 'captcha', mayHaveSubmitted: true } });
  assert.equal(liveFirst.action, 'needs_live');
  const askFirst = decideAtsOutcome({
    ...base, enabled: false,
    unknownRequired: [{ key: 'q1', label: 'Q1' }],
    browserResult: { mayHaveSubmitted: true },
  });
  assert.equal(askFirst.action, 'ask');
});
