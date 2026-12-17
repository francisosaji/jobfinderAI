'use strict';
/**
 * In-memory live browser sessions for a Greenhouse, Lever, or Ashby form
 * the agent could not finish. The filled Playwright page stays open and
 * the applicant clicks, types, and scrolls it from their phone.
 *
 * Captchas are never solved here. Nothing in this file calls a solving
 * service or executes the widget. A person acts on the page; this module
 * only forwards those actions and watches for a token the site itself wrote.
 * Credits are not charged here. The settle hook records a submit only after
 * the company site confirms.
 */
const { logAts } = require('./diagnostics');

const MAX_LIVE = Math.max(1, Number(process.env.ATS_LIVE_MAX || 2) || 2);
const IDLE_MS = 10 * 60 * 1000;
const VIEWPORT = { width: 412, height: 780 };
const TOMBSTONE_MS = 2 * 60 * 1000;
const ANSWERS_NOTE = "Your answers are below; the company site can't receive them automatically.";

const KEYS = new Set(['Shift+Tab', 'Enter', 'Backspace', 'Tab', 'Escape', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

const sessions = new Map();
const tombstones = new Map();
let settleHook = null;
let sweeper = null;

function handoffReason(code) {
  const tail = ANSWERS_NOTE;
  if (code === 'idle_timeout') {
    return `Ready — needs your click. The live step expired after 10 minutes with no activity, so nothing was submitted and no credits were charged. ${tail}`;
  }

  if (code === 'cancelled') {
    return `Ready — needs your click. The live step was closed, so nothing was submitted and no credits were charged. ${tail}`;
  }
  if (code === 'cap') {
    return `Ready — needs your click. The live step could not be opened, so nothing was submitted and no credits were charged. ${tail}`;
  }
  return `Ready — needs your click. The live step is no longer open, so nothing was submitted and no credits were charged. ${tail}`;
}

function setSettleHook(fn) {
  settleHook = typeof fn === 'function' ? fn : null;
}

function ensureSweeper() {
  if (sweeper) return;
  sweeper = setInterval(() => {
    sweep().catch(() => {});
  }, 30 * 1000);
  if (sweeper.unref) sweeper.unref();
}

function activeSessions() {
  return [...sessions.values()].filter((session) => session.status === 'open');
}

function scalePoint(body, viewport) {
  const width = Number(body && body.width);
  const height = Number(body && body.height);
  const x = Number(body && body.x);
  const y = Number(body && body.y);
  const view = viewport || VIEWPORT;
  if (![width, height, x, y].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw Object.assign(new Error('click coordinates are required'), { status: 400 });
  }
  return {
    x: Math.max(0, Math.min(view.width - 1, Math.round((x * view.width) / width))),
    y: Math.max(0, Math.min(view.height - 1, Math.round((y * view.height) / height))),
  };
}

function clamp(n, min, max) {
  const value = Number(n);
  if (!Number.isFinite(value)) return 0;
  return Math.max(min, Math.min(max, value));
}

function enqueueSession(session, fn) {
  const run = session.chain.then(() => fn(), () => fn());
  session.chain = run.then(() => {}, () => {});
  return run;
}

function metaOf(session) {
  return { applicationId: session.applicationId, atsType: session.atsType };
}

// Best-effort durable record of a live session, so the applicant can see
// what happened to it after a restart or a lost connection. Never throws.
function recordLiveSession(session) {
  try {
    const { getDb } = require('../db');
    getDb().prepare(`INSERT INTO live_sessions (application_id, user_id, job_id, ats_type, kind, status, apply_url, last_activity_at)
      VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(application_id) DO UPDATE SET user_id=excluded.user_id, job_id=excluded.job_id,
        ats_type=excluded.ats_type, kind=excluded.kind, status=excluded.status, apply_url=excluded.apply_url,
        last_activity_at=CURRENT_TIMESTAMP`).run(
      session.applicationId, session.userId, session.jobId, session.atsType, session.kind, 'open', session.applyUrl || null);
  } catch (err) {
    // Live metadata is advisory; the session still works without it — but
    // a failed write is worth a log line, not silence.
    logAts('error', { applicationId: session.applicationId, atsType: session.atsType, stage: 'live_session', result: 'record_failed', error: err });
  }
}

function updateLiveSessionRecord(session, status, notice) {
  try {
    const { getDb } = require('../db');
    getDb().prepare(`UPDATE live_sessions SET status=?, notice=?, ended_at=CASE WHEN ? IN ('confirmed','handoff') THEN CURRENT_TIMESTAMP ELSE ended_at END,
      last_activity_at=CURRENT_TIMESTAMP WHERE application_id=?`).run(status, notice || null, status, session.applicationId);
  } catch { /* advisory only */ }
}

function liveSessionRecord(userId, applicationId) {
  try {
    const { getDb } = require('../db');
    const row = getDb().prepare('SELECT * FROM live_sessions WHERE application_id=? AND user_id=?').get(applicationId, userId);
    return row || null;
  } catch {
    return null;
  }
}

function tryAdopt(opts) {
  const options = opts || {};
  if (!options.page || !options.applicationId || !options.userId) return null;
  ensureSweeper();
  const existing = sessions.get(options.applicationId);
  if (existing && existing.status === 'open') {
    existing.status = 'closed';
    sessions.delete(options.applicationId);
    closeBrowser(existing).catch(() => {});
  }
  if (activeSessions().length >= MAX_LIVE) {
    logAts('error', {
      applicationId: options.applicationId,
      atsType: options.atsType,
      stage: 'live_session',
      result: 'not_started',
      reason: 'session_cap',
    });
    return null;
  }
  const session = {
    applicationId: options.applicationId,
    userId: options.userId,
    jobId: options.jobId || null,
    atsType: options.atsType || null,
    kind: options.kind || 'review',
    applyUrl: options.applyUrl || null,
    page: options.page,
    inputFrame: options.inputFrame || null,
    checkOnly: options.checkOnly,
    readConfirmation: options.readConfirmation,
    browser: options.browser || null,
    confirm: typeof options.confirm === 'function' ? options.confirm : async () => ({ unrecognized: true }),
    viewport: { ...VIEWPORT },
    idleMs: options.idleMs || IDLE_MS,
    createdAt: Date.now(),
    lastActivity: Date.now(),
    status: 'open',
    frame: null,
    frameAt: 0,
    notice: options.notice || '',
    sawChallenge: false,
    autoTried: false,
    cancelRequested: false,
    chain: Promise.resolve(),
    waiters: [],
    closePromise: null,
    finishPromise: null,
  };
  sessions.set(session.applicationId, session);
  recordLiveSession(session);
  logAts('log', { ...metaOf(session), stage: 'live_session', result: 'started', reason: session.kind });
  enqueueSession(session, async () => {
    try {
      if (session.page.setViewportSize) await session.page.setViewportSize(session.viewport);
    } catch { /* keep the default viewport for coordinate scaling */ }
  }).catch(() => {});
  return session;
}

async function closeBrowser(session) {
  try {
    if (session.page && session.page.close) await session.page.close();
  } catch { /* already closed */ }
  try {
    if (session.browser && session.browser.close) await session.browser.close();
  } catch { /* already closed */ }
}

function closeWith(session, result) {
  if (session.closePromise) return session.closePromise;
  session.status = 'closing';
  session.closePromise = (async () => {
    if (session.checkOnly?.() && !result?.confirmed) {
      result = { ...result, reason: 'Submission unconfirmed. Check the employer portal or receipt email before retrying. No credits charged.' };
    }
    let finalResult = {
      confirmed: !!(result && result.confirmed),
      reason: result && result.reason,
      confirmationText: result && result.confirmationText,
      screenshotPath: result && result.screenshotPath,
      code: result && result.code,
      kind: session.kind,
    };
    try {
      if (settleHook) {
        const hooked = await settleHook(session, finalResult);
        if (hooked && typeof hooked === 'object') {
          if (finalResult.confirmed && hooked.confirmed === false) finalResult = { ...finalResult, ...hooked, confirmed: false };
          else finalResult = { ...finalResult, ...hooked, confirmed: hooked.confirmed != null ? !!hooked.confirmed : finalResult.confirmed };
        }
      }
    } catch (err) {
      logAts('error', { ...metaOf(session), stage: 'live_session', result: 'error', reason: 'settle_failed', error: err });
      if (finalResult.confirmed) {
        finalResult = { confirmed: false, reason: handoffReason('lost'), kind: session.kind, code: 'lost' };
      }
    }
    session.status = 'closed';
    session.settled = finalResult;
    updateLiveSessionRecord(session, finalResult.confirmed ? 'confirmed' : 'handoff', finalResult.reason);
    tombstones.set(session.applicationId, { ...finalResult, userId: session.userId, at: Date.now() });
    await closeBrowser(session);
    sessions.delete(session.applicationId);
    const waiters = session.waiters.splice(0);
    for (const waiter of waiters) {
      try { waiter(finalResult); } catch { /* a waiter must not keep the browser */ }
    }
    logAts(finalResult.confirmed ? 'log' : 'error', {
      ...metaOf(session),
      stage: 'live_session',
      result: finalResult.confirmed ? 'submitted' : 'handoff',
      reason: finalResult.confirmed ? 'confirmed' : (result && result.code) || 'handoff',
    });
    return finalResult;
  })();
  return session.closePromise;
}

async function readCaptchaState(page) {
  try {
    return await page.evaluate(() => {
      function filled(name) {
        const nodes = document.querySelectorAll(`textarea[name="${name}"], input[name="${name}"]`);
        for (const el of nodes) {
          if (el && String(el.value || '').trim()) return true;
        }
        return false;
      }
      const token = filled('g-recaptcha-response') || filled('h-captcha-response') || filled('cf-turnstile-response');
      const frames = [...document.querySelectorAll('iframe')];
      const challenge = frames.some((frame) => {
        if (!frame.getClientRects().length || frame.closest('.grecaptcha-badge, [hidden]') || getComputedStyle(frame).visibility !== 'visible') return false;
        const src = frame.getAttribute('src') || '';
        const title = frame.getAttribute('title') || '';
        if (/bframe|challenge/i.test(src) && /recaptcha|hcaptcha/i.test(src)) return true;
        if (/recaptcha challenge/i.test(title)) return true;
        return false;
      });
      return { token, challenge };
    });
  } catch {
    return null;
  }
}

function noteCaptcha(session, state) {
  if (!state) return false;
  if (state.challenge) session.sawChallenge = true;
  if (session.sawChallenge && !state.challenge && !state.token) {
    session.notice = 'I could not verify the CAPTCHA yet. Check the employer form, then choose Continue when ready.';
  }
  return state.token && !state.challenge;
}

function frameDomain(applyUrl) {
  try {
    return new URL(applyUrl).hostname || null;
  } catch {
    return null;
  }
}

// Re-verify the approved employer frame on every frame tick. If the frame
// the applicant is typing in has gone (navigation, re-render, a fresh
// iframe), re-discover it from the apply URL instead of silently typing
// into the wrong page. Best effort: verification never breaks the frame.
async function verifyLiveFrame(session) {
  if (!session.applyUrl || !session.inputFrame) return;
  if (session.frameCheckAt && Date.now() - session.frameCheckAt < 2000) return;
  session.frameCheckAt = Date.now();
  let alive = false;
  try {
    alive = await session.inputFrame.evaluate(() => document.body && document.body.isConnected);
  } catch {
    alive = false;
  }
  if (alive) {
    session.frameVerifiedAt = Date.now();
    return;
  }
  let rediscovered = null;
  try {
    const host = frameDomain(session.applyUrl);
    if (host && /block\.xyz$/.test(host)) {
      const { blockForm } = require('./adapters/greenhouse');
      rediscovered = await blockForm(session.page, session.applyUrl, { retryMs: 4000, maxChecks: 1 });
    }
  } catch { /* re-discovery is best effort */ }
  if (rediscovered) {
    session.inputFrame = rediscovered;
    session.frameVerifiedAt = Date.now();
    session.notice = 'The employer form reloaded — I found the form again. Check your answers before continuing.';
    logAts('log', { ...metaOf(session), stage: 'live_session', result: 'frame_rediscovered', reason: 'frame_gone' });
  } else {
    session.inputFrame = null;
    session.notice = 'The employer form changed and I could not find its fields again. Use Reload, or close and reopen the form.';
    logAts('error', { ...metaOf(session), stage: 'live_session', result: 'frame_lost', reason: 'frame_gone' });
  }
}

async function capture(session) {
  let arm = false;
  let receipt = null;
  await enqueueSession(session, async () => {
    await verifyLiveFrame(session);
    const shot = await session.page.screenshot({ type: 'jpeg', quality: 60 });
    session.frame = Buffer.from(shot);
    session.frameAt = Date.now();
    if (session.checkOnly?.() && session.readConfirmation && !session.finishPromise && !session.cancelRequested) {
      receipt = await session.readConfirmation().catch(() => null);
      if (receipt?.confirmed) session.receiptFound = true;
      return;
    }
    if (session.kind === 'captcha' && !session.autoTried && !session.finishPromise && !session.cancelRequested) {
      const state = await readCaptchaState(session.page);
      if (noteCaptcha(session, state)) arm = true;
    } else if (session.kind === 'captcha') {
      const state = await readCaptchaState(session.page);
      noteCaptcha(session, state);
    }
  });
  if (receipt?.confirmed) {
    await closeWith(session, { ...receipt, code:'confirmed' });
    return session.frame;
  }
  if (arm) {
    session.autoTried = true;
    session.sawSolved = true;
    logAts('log', { ...metaOf(session), stage: 'captcha', result: 'token_present', reason: 'captcha' });
    finishSession(session, { manual: false }).catch(() => {});
  }
  return session.frame;
}

async function finishSession(session, { manual }) {
  if (session.cancelRequested || session.status !== 'open') return session.closePromise || session.settled;
  if (session.finishPromise) return session.finishPromise;
  session.finishPromise = enqueueSession(session, async () => {
    if (session.cancelRequested) {
      await closeWith(session, { confirmed: false, reason: handoffReason('cancelled'), code: 'cancelled' });
      return;
    }
    logAts('log', { ...metaOf(session), stage: 'submit', result: 'click' });
    let result;
    try {
      if (session.receiptFound) return;
      result = await session.confirm();
    } catch (err) {
      logAts('error', { ...metaOf(session), stage: 'submit', result: 'error', error: err });
      result = { unrecognized: true };
    }
    if (result && result.confirmed) {
      logAts('log', { ...metaOf(session), stage: 'confirmation', result: 'confirmed' });
      await closeWith(session, {
        confirmed: true,
        confirmationText: result.confirmationText,
        screenshotPath: result.screenshotPath,
        code: 'confirmed',
      });
      return;
    }
    session.autoTried = true;
    if (result && result.notice) {
      session.notice = result.notice;
    } else if (result && result.captcha) {
      session.notice = 'The captcha is still on the form. Complete it here, then choose Continue to submit.';
    } else {
      session.notice = 'The company site has not confirmed the application yet. Check for a receipt before retrying to avoid a duplicate.';
    }
    session.finishPromise = null;
    logAts('error', { ...metaOf(session), stage: 'confirmation', result: 'missing', reason: 'not_confirmed' });
  });
  return session.finishPromise;
}

function ownedOpen(userId, applicationId) {
  const session = sessions.get(applicationId);
  if (session && session.userId !== userId) {
    throw Object.assign(new Error('application not found'), { status: 404 });
  }
  if (!session || session.status !== 'open') return null;
  return session;
}

function freshTomb(userId, applicationId) {
  const tomb = tombstones.get(applicationId);
  if (!tomb) return null;
  if (tomb.userId !== userId) throw Object.assign(new Error('application not found'), { status: 404 });
  if (Date.now() - tomb.at > TOMBSTONE_MS) {
    tombstones.delete(applicationId);
    return null;
  }
  return tomb;
}

function tombView(tomb) {
  return {
    status: tomb.confirmed ? 'submitted' : 'needs_click',
    kind: tomb.kind || null,
    reason: tomb.reason || '',
    notice: '',
    viewport: { ...VIEWPORT },
  };
}

function openView(session) {
  return {
    status: 'open',
    kind: session.kind,
    notice: session.notice || '',
    reason: '',
    domain: frameDomain(session.applyUrl),
    expiresAt: session.lastActivity + (session.idleMs || IDLE_MS),
    frameVerifiedAt: session.frameVerifiedAt || null,
    viewport: { ...session.viewport },
  };
}

function releaseOrphan(userId, applicationId) {
  let row = null;
  try {
    const { getDb } = require('../db');
    row = getDb().prepare('SELECT id, user_id, status FROM applications WHERE id=?').get(applicationId);
  } catch {
    return null;
  }
  if (!row || row.user_id !== userId) {
    if (row) throw Object.assign(new Error('application not found'), { status: 404 });
    return null;
  }
  if (row.status !== 'needs_captcha' && row.status !== 'needs_live') return null;
  const reason = handoffReason('lost');
  try {
    const { getDb } = require('../db');
    getDb().prepare(`UPDATE applications SET status='needs_click', failure_reason=? WHERE id=? AND user_id=? AND status IN ('needs_captcha','needs_live')`)
      .run(reason, applicationId, userId);
  } catch { /* the next read still tells the client the session is gone */ }
  logAts('error', { applicationId, stage: 'live_session', result: 'handoff', reason: 'session_lost' });
  return { status: 'needs_click', kind: row.status === 'needs_captcha' ? 'captcha' : 'review', reason, notice: '', viewport: { ...VIEWPORT } };
}

function publicStatus(userId, applicationId) {
  const session = ownedOpen(userId, applicationId);
  if (session) {
    session.lastActivity = Date.now();
    return openView(session);
  }
  const tomb = freshTomb(userId, applicationId);
  if (tomb) return tombView(tomb);
  const orphan = releaseOrphan(userId, applicationId);
  if (orphan) return orphan;
  const record = liveSessionRecord(userId, applicationId);
  if (record) {
    if (record.status === 'confirmed') return { status: 'submitted', kind: record.kind || null, reason: '', notice: '', viewport: { ...VIEWPORT } };
    return { status: 'needs_click', kind: record.kind || null, reason: handoffReason('lost'), notice: record.notice || '', viewport: { ...VIEWPORT } };
  }
  throw Object.assign(new Error('live session not found'), { status: 404 });
}

// Attach a file to the employer form's file input in the live session — the
// applicant's own resume, or a file they just chose in the browser. Never
// submits anything; it only sets the input.
async function uploadToSession(userId, applicationId, { path: filePath, name: fileName } = {}) {
  const session = ownedOpen(userId, applicationId);
  if (!session) throw Object.assign(new Error('live session not found'), { status: 404 });
  if (!filePath || !fileName) throw Object.assign(new Error('a file is required'), { status: 400 });
  session.lastActivity = Date.now();
  return enqueueSession(session, async () => {
    if (session.status !== 'open') throw Object.assign(new Error('live session not found'), { status: 404 });
    const target = session.inputFrame || session.page;
    const input = target.locator('input[type=file]:visible').first();
    if ((await input.count()) !== 1) {
      throw Object.assign(new Error('No file upload field is visible in the employer form.'), { status: 409 });
    }
    await input.setInputFiles(filePath);
    const attached = await input.evaluate((el) => (el.files ? el.files.length : 0)).catch(() => 0);
    if (!attached) throw Object.assign(new Error('The file did not attach to the employer form.'), { status: 409 });
    session.notice = `Attached ${fileName}. Check the form shows it before continuing.`;
    return { attached: true, fileName };
  });
}

async function frameFor(userId, applicationId) {
  const session = ownedOpen(userId, applicationId);
  if (!session) {
    const tomb = freshTomb(userId, applicationId);
    if (tomb) return { done: true, ...tombView(tomb) };
    const orphan = releaseOrphan(userId, applicationId);
    if (orphan) return { done: true, ...orphan };
    return null;
  }
  session.lastActivity = Date.now();
  let frame = session.frame;
  try {
    frame = await capture(session);
    if (session.receiptFound) return { done:true, ...publicStatus(userId, applicationId) };
  } catch (err) {
    logAts('error', { ...metaOf(session), stage: 'live_session', result: 'frame_error', error: err });
    if (!frame) throw Object.assign(new Error('live frame unavailable'), { status: 503 });
  }
  return { done: false, frame, ...openView(session) };
}

// Keep the selected DOM node in the approved employer frame. Never return its value.
const textFields = 'textarea,input:is([type=text],[type=email],[type=tel],[type=number],[type=url],[type=search],[type=date],[type=checkbox],:not([type]))';
async function describeField(session) {
  const target = session.inputFrame || session.page;
  if (!target.evaluateHandle) return null;
  const node = await target.evaluateHandle(() => document.activeElement);
  const info = await node.evaluate((el, selector) => {
    if (!document.hasFocus() || !el || el.disabled || el.readOnly ||
        !(el.matches(selector) || el.isContentEditable || el.matches('select:not([multiple])'))) return null;
    const named = (el.getAttribute('aria-labelledby') || '').split(/\s+/)
      .map(id => document.getElementById(id)?.innerText).filter(Boolean).join(' ');
    const label = el.getAttribute('aria-label') || named || el.labels?.[0]?.innerText ||
      el.placeholder || el.name || el.id || 'Text field';
    const choices = el.tagName === 'SELECT' && el.options.length <= 500
      ? Array.from(el.options,(o,index)=>({index,label:o.label.trim().slice(0,180),disabled:o.matches(':disabled') || o.hidden})).filter(o=>!o.disabled && o.label)
      : null;
    if (el.tagName==='SELECT' && !choices?.length) return null;
    const kind = el.tagName === 'SELECT' ? 'select'
      : el.type === 'date' ? 'date'
      : el.type === 'checkbox' ? 'checkbox' : 'text';
    return { choices, kind,
      label: label.replace(/[_\s]+/g,' ').trim().slice(0,110),
      required: !!el.required || el.getAttribute('aria-required') === 'true',
      filled: kind === 'checkbox' ? !!el.checked : !!(el.value || (el.isContentEditable && el.textContent)) };
  }, textFields);
  if (!info) { await node.dispose(); return null; }
  session.selectedNode = node;
  return { ...info, revision:session.fieldRevision };
}

async function applyInput(userId, applicationId, body) {
  const session = ownedOpen(userId, applicationId);
  if (!session) throw Object.assign(new Error('live session not found'), { status: 404 });
  session.lastActivity = Date.now();
  const type = body && body.type;
  let field;
  await enqueueSession(session, async () => {
    if (session.status !== 'open' || session.finishPromise || session.receiptFound)
      throw Object.assign(new Error('The form is being checked.'), {status:409});
    const perform = async () => {
    if (type === 'inspect') return;
    if (type === 'choose') {
      const node = session.selectedNode;
      if (!node || body.revision !== session.fieldRevision || !Number.isInteger(body.index) ||
          typeof body.label !== 'string' || body.label.length > 180)
        throw Object.assign(new Error('Select the dropdown again.'), {status:409});
      const changed = await node.evaluate((el,{index,label})=>{
        if (!el.isConnected || !document.hasFocus() || document.activeElement !== el ||
            !el.matches('select:not([multiple]):enabled')) return false;
        const option = el.options[index];
        if (!option || option.matches(':disabled') || option.hidden || option.label.trim()!==label) return false;
        el.selectedIndex=index;
        el.dispatchEvent(new Event('input',{bubbles:true}));
        el.dispatchEvent(new Event('change',{bubbles:true}));
        return el.selectedIndex===index;
      },{index:body.index,label:body.label}).catch(()=>false);
      if (!changed) throw Object.assign(new Error('The menu changed. Check your selection in the employer form.'),{status:409});
      return;
    }
    if (type === 'nextBlank') {
      const target = session.inputFrame || session.page;
      const found = await target.evaluate(selector => {
        const inputs = Array.from(document.querySelectorAll(selector + ",select:not([multiple])"));
        const start = inputs.indexOf(document.activeElement)+1;
        const isEmpty = (el) => el.matches('input[type=checkbox]') ? !el.checked : !el.value.trim();
        for (const el of [...inputs.slice(start), ...inputs.slice(0,start)]) {
          if (!el.matches(':required,[aria-required=true]') || el.matches(':disabled') ||
              el.readOnly || !isEmpty(el) || !el.getClientRects().length ||
              el.closest('[inert],[aria-hidden=true]') || getComputedStyle(el).visibility!=='visible') continue;
          // A searchable select has an empty input even after a choice is displayed.
          if (el.matches('[role=combobox]') && el.parentElement?.parentElement
              ?.querySelector('[class*="singleValue"],[class*="multiValue"]')?.textContent.trim()) continue;
          el.scrollIntoView({block:'center',behavior:'instant'});
          el.focus({preventScroll:true});
          if (el === document.activeElement) return true;
        }
        return false;
      }, textFields);
      if (!found) throw Object.assign(new Error('No empty required field found. Check menus, uploads and verification separately.'),{status:409});
      return;
    }
    if (type === 'click') {
      const point = scalePoint(body, session.viewport);
      await session.page.mouse.click(point.x, point.y);
      logAts('log', { ...metaOf(session), stage: 'live_input', result: 'click' });
      return;
    }
    if (type === 'insert') {
      const text = body.text;
      if (typeof text !== 'string' || !text || text.length > 10000) {
        throw Object.assign(new Error('Enter up to 10,000 characters.'), { status: 400 });
      }
      const target = session.inputFrame || session.page;
      if (body.revision != null && (session.fieldRevision !== body.revision ||
          !session.selectedNode || !await session.selectedNode.evaluate(el =>
            el.isConnected && document.activeElement === el).catch(() => false))) {
        throw Object.assign(new Error('The selected field changed. Select it again. Your answer is still here.'),{status:409});
      }
      const focused = await target.evaluate(() => {
        if (!document.hasFocus()) return false;
        const el = document.activeElement;
        return !!el && !el.disabled && !el.readOnly && (el.isContentEditable ||
          el.matches('textarea, input:is([type="text"], [type="email"], [type="tel"], [type="number"], [type="url"], [type="search"], :not([type]))'));
      });
      if (!focused) throw Object.assign(new Error('Select an editable text field first.'), {status: 409});
      await session.page.keyboard.insertText(text);
      return;
    }
    if (type === 'date') {
      const value = String(body.value || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw Object.assign(new Error('Choose a date.'), { status: 400 });
      }
      const node = session.selectedNode;
      if (!node || body.revision !== session.fieldRevision ||
          !await node.evaluate(el => el.isConnected && document.activeElement === el).catch(() => false)) {
        throw Object.assign(new Error('The selected field changed. Select it again.'), { status: 409 });
      }
      const set = await node.evaluate((el, next) => {
        if (!el.isConnected || document.activeElement !== el || el.type !== 'date') return false;
        el.value = next;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return el.value === next;
      }, value).catch(() => false);
      if (!set) throw Object.assign(new Error('The date was not accepted. Check the form.'), { status: 409 });
      return;
    }
    if (type === 'toggle') {
      const node = session.selectedNode;
      if (!node || body.revision !== session.fieldRevision ||
          !await node.evaluate(el => el.isConnected && document.activeElement === el).catch(() => false)) {
        throw Object.assign(new Error('The selected field changed. Select it again.'), { status: 409 });
      }
      const toggled = await node.evaluate((el) => {
        if (!el.isConnected || document.activeElement !== el || el.type !== 'checkbox' || el.disabled) return null;
        el.click();
        return el.checked;
      }).catch(() => null);
      if (toggled === null) throw Object.assign(new Error('That field is not a checkbox.'), { status: 409 });
      return;
    }
    if (type === 'reload') {
      await session.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => null);
      session.inputFrame = null;
      session.frameVerifiedAt = null;
      session.notice = 'Form reloaded. Choose a field to continue.';
      logAts('log', { ...metaOf(session), stage: 'live_input', result: 'reload' });
      return;
    }
    if (type === 'keys' || type === 'type') {
      const backs = clamp(body.backspaces, 0, 40);
      for (let i = 0; i < backs; i += 1) await session.page.keyboard.press('Backspace');
      const text = String(body.text || '').slice(0, 500);
      if (text && session.page.keyboard && session.page.keyboard.type) await session.page.keyboard.type(text);
      logAts('log', { ...metaOf(session), stage: 'live_input', result: 'type' });
      return;
    }
    if (type === 'key') {
      const key = String(body.key || '');
      if (!KEYS.has(key)) throw Object.assign(new Error('unsupported key'), { status: 400 });
      await session.page.keyboard.press(key);
      logAts('log', { ...metaOf(session), stage: 'live_input', result: 'key' });
      return;
    }
    if (type === 'scroll') {
      const dx = clamp(body.deltaX, -2000, 2000);
      const dy = clamp(body.deltaY, -2000, 2000);
      await session.page.mouse.wheel(dx, dy);
      logAts('log', { ...metaOf(session), stage: 'live_input', result: 'scroll' });
      return;
    }
    throw Object.assign(new Error('unsupported input'), { status: 400 });
    };
    await perform();
    if (session.selectedNode) await session.selectedNode.dispose().catch(()=>{});
    session.selectedNode = null;
    session.fieldRevision = (session.fieldRevision || 0) + 1;
    field = await describeField(session).catch(()=>null);
  });
  return {...openView(session), field};
}

async function continueSession(userId, applicationId) {
  const session = ownedOpen(userId, applicationId);
  if (!session) {
    const tomb = freshTomb(userId, applicationId);
    if (tomb) return tombView(tomb);
    throw Object.assign(new Error('live session not found'), { status: 404 });
  }
  session.lastActivity = Date.now();
  logAts('log', { ...metaOf(session), stage: 'live_session', result: 'continue' });
  await finishSession(session, { manual: true });
  return publicStatus(userId, applicationId);
}

async function cancelSession(userId, applicationId) {
  const session = ownedOpen(userId, applicationId);
  if (!session) throw Object.assign(new Error('live session not found'), { status: 404 });
  session.cancelRequested = true;
  logAts('error', { ...metaOf(session), stage: 'live_session', result: 'cancelled', reason: 'cancelled' });
  await closeWith(session, { confirmed: false, reason: handoffReason('cancelled'), code: 'cancelled' });
  return tombView(freshTomb(userId, applicationId) || { reason: handoffReason('cancelled'), kind: session.kind });
}

function cancelForUser(userId) {
  const open = [...sessions.values()].filter((session) => session.userId === userId && session.status === 'open');
  return Promise.all(open.map((session) => {
    session.cancelRequested = true;
    logAts('error', { ...metaOf(session), stage: 'live_session', result: 'cancelled', reason: 'cancelled' });
    return closeWith(session, { confirmed: false, reason: handoffReason('cancelled'), code: 'cancelled' });
  }));
}

function waitFor(applicationId) {
  const session = sessions.get(applicationId);
  if (!session) {
    const tomb = tombstones.get(applicationId);
    if (tomb) return Promise.resolve(tomb);
    try {
      const { getDb } = require('../db');
      const row = getDb().prepare('SELECT status, failure_reason FROM applications WHERE id=?').get(applicationId);
      if (row && row.status === 'submitted') return Promise.resolve({ confirmed: true, code: 'confirmed' });
      if (row && row.status === 'needs_click') {
        return Promise.resolve({ confirmed: false, reason: row.failure_reason || handoffReason('lost'), code: 'lost' });
      }
    } catch { /* no database in a unit test */ }
    return Promise.resolve({ confirmed: false, reason: handoffReason('lost'), code: 'lost' });
  }
  if (session.settled) return Promise.resolve(session.settled);
  return new Promise((resolve) => {
    session.waiters.push(resolve);
  });
}

// Observe existing submissions even when no dashboard is requesting frames.
async function observeReceipt(session) {
  if (!session.checkOnly?.() || !session.readConfirmation || session.observing) return;
  session.observing = true;
  try {
    await enqueueSession(session, async () => {
      const busy = () => session.status !== 'open' || session.cancelRequested ||
        session.finishPromise || session.receiptFound || !session.checkOnly?.();
      if (busy()) return;
      const receipt = await session.readConfirmation();
      if (receipt?.confirmed && !busy()) {
        session.receiptFound = true;
        await closeWith(session, { ...receipt, code:'confirmed' });
      }
    });
  } finally { session.observing = false; }
}

async function sweep(now = Date.now()) {
  await Promise.allSettled(activeSessions().map(observeReceipt));
  const due = [...sessions.values()].filter((session) => session.status === 'open' && now - session.lastActivity >= session.idleMs);
  for (const session of due) {
    logAts('error', { ...metaOf(session), stage: 'live_session', result: 'idle_timeout', reason: 'idle_timeout' });
    await closeWith(session, { confirmed: false, reason: handoffReason('idle_timeout'), code: 'idle_timeout' });
  }
}

function resetForTests() {
  if (sweeper) clearInterval(sweeper);
  sweeper = null;
  sessions.clear();
  tombstones.clear();
  settleHook = null;
}

module.exports = {
  MAX_LIVE,
  IDLE_MS,
  VIEWPORT,
  ANSWERS_NOTE,
  handoffReason,
  setSettleHook,
  tryAdopt,
  scalePoint,
  applyInput,
  frameFor,
  continueSession,
  cancelSession,
  cancelForUser,
  publicStatus,
  uploadToSession,
  liveSessionRecord,
  waitFor,
  sweep,
  capture,
  resetForTests,
  awaitingReceipt: (userId, id) => !!ownedOpen(userId, id)?.checkOnly?.(),
  activeCount: () => activeSessions().length,
};
