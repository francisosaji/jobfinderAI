'use strict';
/**
 * Live session lifecycle. The page is a mock. No browser is launched and
 * no captcha is solved by the server.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const test = require('node:test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobfinda-live-'));
process.env.DATA_DIR = tmp;
process.env.DATABASE_PATH = path.join(tmp, 'live.db');
process.env.JWT_SECRET = 'live-test-secret';
process.env.EMAIL_MODE = 'test';
process.env.ATS_AUTOSUBMIT = 'true';

const live = require('../src/ats/live');
const { decideAtsOutcome } = require('../src/ats/submit');

function mockPage(state) {
  const page = {
    clicks: [],
    typed: [],
    pressed: [],
    wheels: [],
    closed: false,
    setViewportSize: async () => {},
    screenshot: async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    mouse: {
      click: async (x, y) => { page.clicks.push({ x, y }); },
      wheel: async (dx, dy) => { page.wheels.push({ dx, dy }); },
    },
    keyboard: {
      type: async (text) => { page.typed.push(text); },
      press: async (key) => { page.pressed.push(key); },
    },
    evaluate: async () => ({ token: !!state.token, challenge: !!state.challenge }),
    close: async () => { page.closed = true; },
  };
  const browser = { closed: false, close: async () => { browser.closed = true; } };
  return { page, browser, state };
}

test.beforeEach(() => {
  live.resetForTests();
});

test.after(() => {
  live.resetForTests();
});

test('a live session is capped, scoped to its user, and scales taps into the phone viewport', async () => {
  const first = mockPage({});
  const second = mockPage({});
  const third = mockPage({});
  const a = live.tryAdopt({ page: first.page, browser: first.browser, userId: 'user-a', applicationId: 'app-a', atsType: 'ashby', kind: 'captcha' });
  const b = live.tryAdopt({ page: second.page, browser: second.browser, userId: 'user-a', applicationId: 'app-b', atsType: 'greenhouse', kind: 'review' });
  const c = live.tryAdopt({ page: third.page, browser: third.browser, userId: 'user-a', applicationId: 'app-c', atsType: 'lever', kind: 'captcha' });
  assert.ok(a && b);
  assert.strictEqual(c, null);
  assert.strictEqual(live.activeCount(), live.MAX_LIVE);
  assert.strictEqual(live.MAX_LIVE, 2);

  await live.applyInput('user-a', 'app-a', { type: 'click', x: 100, y: 50, width: 206, height: 390 });
  assert.deepStrictEqual(first.page.clicks, [{ x: 200, y: 100 }]);
  await live.applyInput('user-a', 'app-a', { type: 'keys', text: 'ab', backspaces: 1 });
  assert.deepStrictEqual(first.page.pressed, ['Backspace']);
  assert.deepStrictEqual(first.page.typed, ['ab']);
  await live.applyInput('user-a', 'app-a', { type: 'scroll', deltaY: 40, deltaX: 0 });
  assert.deepStrictEqual(first.page.wheels, [{ dx: 0, dy: 40 }]);

  await assert.rejects(
    () => live.applyInput('user-b', 'app-a', { type: 'click', x: 1, y: 1, width: 10, height: 10 }),
    (err) => err.status === 404,
  );
  await assert.rejects(() => live.frameFor('user-b', 'app-a'), (err) => err.status === 404);
  const frame = await live.frameFor('user-a', 'app-a');
  assert.ok(Buffer.isBuffer(frame.frame));
  assert.strictEqual(frame.status, 'open');
});

test('an idle session closes after 10 minutes and hands back the packet', async () => {
  const handed = [];
  live.setSettleHook(async (_session, result) => {
    handed.push(result);
    return result;
  });
  const { page, browser } = mockPage({});
  const session = live.tryAdopt({
    page, browser, userId: 'user-a', applicationId: 'app-idle', atsType: 'ashby', kind: 'captcha', idleMs: 1000,
  });
  session.lastActivity = Date.now() - 60 * 1000;
  await live.sweep();
  assert.strictEqual(handed.length, 1);
  assert.strictEqual(handed[0].confirmed, false);
  assert.match(handed[0].reason, /10 minutes/);
  assert.match(handed[0].reason, /needs your click/);
  assert.match(handed[0].reason, /Your answers are below/);
  assert.doesNotMatch(handed[0].reason, /solve|bypass/i);
  assert.strictEqual(browser.closed, true);
  assert.strictEqual(live.activeCount(), 0);
  const status = live.publicStatus('user-a', 'app-idle');
  assert.strictEqual(status.status, 'needs_click');
});

test('captcha solved path clicks submit only after verification and challenge closure', async () => {
  const state = { token: false, challenge: false };
  const { page, browser } = mockPage(state);
  const settled = [];
  let confirms = 0;
  live.setSettleHook(async (_session, result) => {
    settled.push(result);
    return result;
  });
  const session = live.tryAdopt({
    page,
    browser,
    userId: 'user-a',
    applicationId: 'app-token',
    jobId: 'job-1',
    atsType: 'ashby',
    kind: 'captcha',
    confirm: async () => {
      confirms += 1;
      return { confirmed: true, ok: true, confirmationText: 'Thank you — application received' };
    },
  });
  await live.capture(session);
  assert.strictEqual(confirms, 0, 'an empty captcha is not submitted');
  state.challenge = true;
  await live.capture(session);
  assert.strictEqual(confirms, 0, 'an open challenge is not submitted');
  state.challenge = false;
  state.token = false;
  await live.capture(session);
  assert.strictEqual(confirms, 0, 'dismissal is not verification');
  state.token = true;
  state.challenge = true;
  await live.capture(session);
  assert.strictEqual(confirms, 0);
  state.challenge = false;
  await live.capture(session);
  const finished = await live.waitFor('app-token');
  assert.strictEqual(confirms, 1);
  assert.strictEqual(finished.confirmed, true);
  assert.match(finished.confirmationText, /Thank you/);
  assert.strictEqual(settled.length, 1);
  assert.strictEqual(settled[0].confirmed, true);
  assert.strictEqual(browser.closed, true);
  assert.strictEqual(live.activeCount(), 0);
});

test('a repeated CAPTCHA keeps the session open without automatic retries', async () => {
  const state = { token: true, challenge: false };
  const { page, browser } = mockPage(state);
  const settled = [];
  live.setSettleHook(async (_session, result) => {
    settled.push(result);
    return result;
  });
  const session = live.tryAdopt({
    page,
    browser,
    userId: 'user-a',
    applicationId: 'app-reject',
    atsType: 'ashby',
    kind: 'captcha',
    confirm: async () => ({ captcha: true, confirmed: false }),
  });
  await live.capture(session);
  await session.chain;
  await live.capture(session);
  assert.strictEqual(session.status, 'open');
  assert.match(session.notice, /captcha/i);
  assert.strictEqual(session.autoTried, true);
  assert.strictEqual(settled.length, 0);
  assert.strictEqual(browser.closed, false);
});

test('Done, continue keeps the page open when the site has not confirmed', async () => {
  const { page } = mockPage({});
  let confirms = 0;
  live.tryAdopt({
    page,
    browser: { close: async () => {} },
    userId: 'user-a',
    applicationId: 'app-review',
    atsType: 'lever',
    kind: 'review',
    confirm: async () => {
      confirms += 1;
      return { unrecognized: true };
    },
  });
  const status = await live.continueSession('user-a', 'app-review');
  assert.strictEqual(confirms, 1);
  assert.strictEqual(status.status, 'open');
  assert.match(status.notice, /not confirmed/i);
  assert.strictEqual(live.activeCount(), 1);
});

test('cancel closes the session and live outcomes stay separate from the external handoff', async () => {
  const { page, browser } = mockPage({});
  live.tryAdopt({
    page, browser, userId: 'user-a', applicationId: 'app-cancel', atsType: 'greenhouse', kind: 'unmapped',
    confirm: async () => ({ confirmed: true }),
  });
  const cancelled = await live.cancelSession('user-a', 'app-cancel');
  assert.strictEqual(cancelled.status, 'needs_click');
  assert.match(cancelled.reason, /live step was closed/);
  assert.strictEqual(browser.closed, true);
  assert.strictEqual(live.activeCount(), 0);

  const held = decideAtsOutcome({
    atsType: 'ashby', enabled: true, unknownRequired: [],
    browserResult: { live: true, liveKind: 'captcha', captcha: true },
  });
  assert.strictEqual(held.action, 'needs_live');
  assert.strictEqual(held.liveKind, 'captcha');
  const fallback = decideAtsOutcome({
    atsType: 'ashby', enabled: true, unknownRequired: [], browserResult: { captcha: true },
  });
  assert.strictEqual(fallback.action, 'needs_click');
  assert.match(fallback.reason, /showed a captcha/);
  assert.match(fallback.reason, /Your answers are below/);
  assert.doesNotMatch(fallback.reason, /solve|bypass/i);

  const src = fs.readFileSync(path.join(__dirname, '../src/ats/live.js'), 'utf8')
    + fs.readFileSync(path.join(__dirname, '../src/ats/browser.js'), 'utf8');
  assert.doesNotMatch(src, /2captcha|anti-captcha|anticaptcha|capsolver|captcha\.guru|hcaptcha\.com\/1\/api/i);
});

test('passive badges and hidden frames do not prompt an applicant to solve a challenge', () => {
  const { actionableWidget } = require('../src/ats/browser');
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<div class="grecaptcha-badge"><iframe></iframe></div><iframe src="?size=invisible"></iframe><iframe style="visibility:hidden"></iframe><iframe title="reCAPTCHA challenge"></iframe>');
  const frames = [...dom.window.document.querySelectorAll('iframe')];
  for (const frame of frames) frame.getBoundingClientRect = () => ({width: 300, height: 80});
  assert.deepStrictEqual(frames.map(actionableWidget), [false, false, false, true]);
  dom.window.close();
});

test('late employer receipts are recognized without a second submission', async () => {
  const { clickSubmitAndConfirm } = require('../src/ats/browser');
  for (const receipt of ["We've received your application.", 'Your application has been sent!', 'Application received']) {
    let body = 'Submit application';
    let clicks = 0;
    const page = {
      evaluate: async () => '',
      locator: () => ({
        innerText: async () => body,
        filter() { return this; }, first() { return this; }, count: async () => 1,
        click: async opts => {
          if (opts.trial) return;
          clicks++;
          throw Error('navigation interrupted');
        },
      }),
      screenshot: async () => {},
    };
    assert.ok((await clickSubmitAndConfirm(page, {})).unrecognized);
    body = 'Your application was not submitted';
    assert.ok((await clickSubmitAndConfirm(page, {})).unrecognized);
    body = receipt;
    assert.equal((await clickSubmitAndConfirm(page, {})).confirmed, true);
    assert.equal(clicks, 1);
  }
});

test('existing receipt text never proves a new application', async () => {
  const { clickSubmitAndConfirm } = require('../src/ats/browser');
  const page = { locator: () => ({ innerText: async () => 'Thank you for applying' }) };
  assert.ok((await clickSubmitAndConfirm(page, {})).unrecognized);
});
