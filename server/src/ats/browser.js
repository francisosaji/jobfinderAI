'use strict';
/**
 * Optional Playwright submitter. The package is not required to boot or deploy.
 * If Chromium cannot be loaded, this logs once and the caller uses the
 * "ready — needs your click" packet instead of submitting.
 * A captcha is only detected. It is never solved, bypassed, or sent to a
 * solving service. When the agent cannot finish a Greenhouse, Lever, or
 * Ashby form, the filled page stays open for the applicant.
 */
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../db');
const { urlAllowed } = require('./robots');
const { logAts, makeAtsDiagnostics, trimAtsError } = require('./diagnostics');
const live = require('./live');
// The Block/Greenhouse frame check lives in the Greenhouse adapter;
// browser.js keeps re-exporting it for existing callers and tests.
const { blockForm } = require('./adapters/greenhouse');

let missingLogged = false;
let launchLogged = false;

/**
 * Browser concurrency (Phase 3): one slow employer form must not block
 * every user. Each user gets their own serial chain (their submissions
 * never run in parallel with each other), and a global semaphore caps
 * concurrent Chromium work (ATS_BROWSER_CONCURRENCY, default 3).
 */
const MAX_CONCURRENT = Math.max(1, Number(process.env.ATS_BROWSER_CONCURRENCY || 3) || 3);
const userQueues = new Map(); // userId -> Promise chain
let running = 0;
const waiting = [];

function queueStats() {
  return {
    maxConcurrent: MAX_CONCURRENT,
    running,
    waiting: waiting.length,
    usersQueued: [...userQueues.values()].filter((chain) => chain && chain._pending).length,
  };
}

function acquireSlot() {
  if (running < MAX_CONCURRENT) {
    running += 1;
    return Promise.resolve(() => {
      running -= 1;
      const next = waiting.shift();
      if (next) {
        running += 1;
        next();
      }
    });
  }
  return new Promise((resolve) => {
    waiting.push(() => resolve(() => {
      running -= 1;
      const next = waiting.shift();
      if (next) {
        running += 1;
        next();
      }
    }));
  });
}

function enqueue(fn, userId) {
  const key = userId || 'anonymous';
  const prior = userQueues.get(key) || Promise.resolve();
  const run = prior.then(async () => {
    const release = await acquireSlot();
    try {
      return await fn();
    } finally {
      release();
    }
  }, async () => {
    const release = await acquireSlot();
    try {
      return await fn();
    } finally {
      release();
    }
  });
  const tracked = run.then(() => {}, () => {});
  tracked._pending = true;
  run.then(() => { tracked._pending = false; }, () => { tracked._pending = false; });
  userQueues.set(key, tracked);
  return run;
}

const FORM_WAIT_MS = 15000;
const FORM_FIELD_SELECTOR = [
  '.ashby-application-form-field-entry',
  'input[type="file"]',
  'form input:not([type="hidden"])',
  'form textarea:not([name="g-recaptcha-response"])',
  'form select',
  '.application-question input',
].join(', ');
const VISIBLE_CAPTCHA_SELECTOR = [
  'iframe[src*="recaptcha"]',
  'iframe[src*="hcaptcha"]',
  'iframe[src*="challenges.cloudflare.com"]',
  'iframe[src*="turnstile"]',
  '.g-recaptcha',
  '.h-captcha',
].join(', ');
const SUBMIT_BUTTON_SELECTOR = '.ashby-application-form-submit-button, button[type="submit"], input[type="submit"], button:has-text("Submit application"), button:has-text("Submit Application"), button:has-text("Submit")';

function formWaitSelector(applyUrl) {
  if (/ashbyhq\.com/i.test(String(applyUrl || ''))) return '.ashby-application-form-field-entry';
  return FORM_FIELD_SELECTOR;
}

function browserNavigationPlan(applyUrl) {
  return {
    waitUntil: 'domcontentloaded',
    selector: formWaitSelector(applyUrl),
    timeoutMs: FORM_WAIT_MS,
  };
}

function logMissing() {
  if (missingLogged) return;
  missingLogged = true;
  console.error('[ats] Playwright is not installed, so company forms use the ready-needs-your-click packet. Install with: npx playwright install chromium. OS packages are listed in server/README.md. The service user has no sudo.');
}

function logLaunch(err) {
  if (launchLogged) return;
  launchLogged = true;
  const message = err && err.message ? err.message : String(err || 'launch failed');
  console.error(`[ats] Chromium could not launch (${message}). Company forms use the ready-needs-your-click packet until Playwright Chromium is installed.`);
}

function loadPlaywright(requireImpl = require) {
  try {
    return requireImpl('playwright');
  } catch (err) {
    logMissing();
    return null;
  }
}

async function launchChromium(pw) {
  try {
    return await pw.chromium.launch({ headless: true });
  } catch (err) {
    logLaunch(err);
    return null;
  }
}

let readinessCache = null; // { at, ready, error }
let readinessCheck = null;
/**
 * Boot / health self-check: can Chromium actually launch on this server?
 * Cached for ATS_SELFCHECK_TTL_MS (default 5 min) so health endpoints do
 * not launch a browser on every call. When ATS_AUTOSUBMIT=true but this
 * returns false, the server must say so loudly instead of silently
 * degrading every submit to needs_click.
 */
async function checkBrowserReady() {
  const ttl = Number(process.env.ATS_SELFCHECK_TTL_MS || 5 * 60 * 1000) || 5 * 60 * 1000;
  if (readinessCache && Date.now() - readinessCache.at < ttl) return readinessCache.ready;
  if (readinessCheck) return readinessCheck;
  readinessCheck = (async () => {
    let ready = false;
    let error = null;
    try {
      const pw = loadPlaywright();
      if (!pw) {
        error = 'playwright_missing';
      } else {
        const launched = await launchChromium(pw);
        if (!launched) error = 'chromium_launch_failed';
        else {
          await launched.close().catch(() => {});
          ready = true;
        }
      }
    } catch (err) {
      error = err && err.message ? err.message : String(err);
    }
    readinessCache = { at: Date.now(), ready, error };
    readinessCheck = null;
    if (!ready) logAts('error', { stage: 'browser_launch', result: 'not_ready', reason: 'browser_unavailable', error });
    return ready;
  })();
  return readinessCheck;
}

function browserReadiness() {
  return readinessCache ? { ready: readinessCache.ready, error: readinessCache.error || null, checkedAt: new Date(readinessCache.at).toISOString() } : { ready: null, error: null, checkedAt: null };
}

/**
 * Read hosted application controls. Runs inside the page (Playwright evaluate)
 * and in unit tests against a DOM. Self-contained: no outer bindings.
 * Ashby renders questions after load: yes/no buttons, checkbox and radio
 * groups, a resume file input, and a location combobox with no name.
 * The hidden reCAPTCHA textarea and other hidden fields are not questions.
 */
function extractFormQuestions(rootDoc) {
  const doc = rootDoc || (typeof document !== 'undefined' ? document : globalThis.document);
  const questions = [];
  const seen = new Set();

  function clean(s) {
    return String(s || '').replace(/[✱*]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function textOf(node) {
    if (!node) return '';
    return String(node.textContent || '');
  }
  function cssEscape(value) {
    if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(String(value));
    return String(value).replace(/["\\]/g, '\\$&');
  }
  function push(q) {
    const label = clean(q.label);
    if (!label) return;
    if (/g-recaptcha-response|h-captcha-response/i.test(label)) return;
    const id = q.id || q.name || label;
    if (/g-recaptcha-response|h-captcha-response/i.test(String(id))) return;
    const key = `${String(id).toLowerCase()}::${label.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    questions.push({
      id: String(id),
      name: String(q.name || q.id || label),
      label,
      required: !!q.required,
      type: q.type || 'text',
      options: q.options || [],
    });
  }
  function entryOf(el) {
    if (!el || !el.closest) return null;
    return el.closest('.ashby-application-form-field-entry')
      || el.closest('[data-field-path]')
      || el.closest('fieldset')
      || el.parentElement;
  }
  function titleOf(container) {
    if (!container || !container.querySelector) return '';
    const title = container.querySelector('.ashby-application-form-question-title');
    if (title && clean(textOf(title))) return textOf(title);
    const legend = container.querySelector('legend');
    if (legend && clean(textOf(legend))) return textOf(legend);
    return '';
  }
  function fieldPath(container) {
    if (!container) return '';
    if (container.getAttribute && container.getAttribute('data-field-path')) {
      return container.getAttribute('data-field-path');
    }
    const parent = container.closest ? container.closest('[data-field-path]') : null;
    return parent ? parent.getAttribute('data-field-path') || '' : '';
  }
  function requiredOf(container, control) {
    const title = container && container.querySelector
      ? container.querySelector('.ashby-application-form-question-title, legend')
      : null;
    if (title) {
      if (/_required/i.test(title.getAttribute('class') || '')) return true;
      if (/[✱*]/.test(textOf(title))) return true;
    }
    if (container && container.getAttribute && container.getAttribute('aria-required') === 'true') return true;
    if (control && (control.required || (control.getAttribute && control.getAttribute('aria-required') === 'true'))) return true;
    return false;
  }
  function optionText(input) {
    const id = input.id;
    if (id) {
      const lab = doc.querySelector(`label[for="${cssEscape(id)}"]`);
      if (lab && clean(textOf(lab))) return clean(textOf(lab));
    }
    const wrap = input.closest ? input.closest('label') : null;
    if (wrap && clean(textOf(wrap))) return clean(textOf(wrap));
    const aria = input.getAttribute && input.getAttribute('aria-label');
    if (clean(aria || '')) return clean(aria);
    return clean(input.value || '');
  }
  function identOf(el) {
    return `${el.getAttribute('name') || ''} ${el.id || ''} ${el.getAttribute('class') || ''}`;
  }
  function skipControl(el) {
    if (!el || !el.getAttribute) return true;
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (/g-recaptcha-response|h-captcha-response|recaptcha-token/i.test(identOf(el))) return true;
    if (type === 'hidden' || type === 'submit' || type === 'button' || type === 'reset' || type === 'image') return true;
    if (el.closest && el.closest('.ashby-application-form-input-yesno')) return true;
    if (type === 'file' || type === 'checkbox' || type === 'radio') return false;
    if (el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete')) return false;
    if (el.hasAttribute && el.hasAttribute('hidden')) return true;
    if (el.getAttribute('aria-hidden') === 'true') return true;
    const style = el.getAttribute('style') || '';
    if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(style)) return true;
    return false;
  }
  function labelForControl(el) {
    if (el.id) {
      const lab = doc.querySelector(`label[for="${cssEscape(el.id)}"]`);
      if (lab && clean(textOf(lab))) return textOf(lab);
    }
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy.split(/\s+/).map((id) => {
        const n = doc.getElementById(id);
        return n ? textOf(n) : '';
      }).join(' ');
      if (clean(text)) return text;
    }
    const aria = el.getAttribute('aria-label');
    if (clean(aria || '')) return aria;
    const titled = titleOf(entryOf(el));
    if (clean(titled)) return titled;
    const wrap = el.closest ? el.closest('label') : null;
    if (wrap && clean(textOf(wrap))) return textOf(wrap);
    return el.getAttribute('placeholder') || '';
  }

  const ashby = !!(doc.querySelector('.ashby-application-form-container, .ashby-application-form-field-entry, .ashby-application-form-input-yesno'));
  const root = doc.querySelector('.ashby-application-form-container') || doc.body || doc;

  if (ashby && root) {
    root.querySelectorAll('.ashby-application-form-input-yesno').forEach((group) => {
      const buttons = [...group.querySelectorAll('button')].filter((b) => clean(textOf(b)));
      if (buttons.length < 2) return;
      const entry = entryOf(group);
      const path = fieldPath(entry) || fieldPath(group);
      const label = titleOf(entry) || group.getAttribute('aria-label') || '';
      push({
        id: path || clean(label),
        name: path || clean(label),
        label,
        required: requiredOf(entry, group),
        type: 'select',
        options: buttons.map((b) => ({ label: clean(textOf(b)), value: clean(textOf(b)) })),
      });
    });

    const checkboxSeen = new Set();
    root.querySelectorAll('input[type="checkbox"]').forEach((el) => {
      if (checkboxSeen.has(el) || skipControl(el)) return;
      const entry = entryOf(el);
      const boxes = [...(entry ? entry.querySelectorAll('input[type="checkbox"]') : [el])].filter((b) => !skipControl(b));
      boxes.forEach((b) => checkboxSeen.add(b));
      if (!boxes.length) return;
      const options = boxes.map((b) => {
        const text = optionText(b);
        return { label: text, value: b.value || text };
      }).filter((o) => o.label);
      const path = fieldPath(entry);
      const label = titleOf(entry) || (options[0] && options[0].label) || '';
      push({
        id: path || el.getAttribute('name') || el.id || clean(label),
        name: path || el.getAttribute('name') || el.id || clean(label),
        label,
        required: requiredOf(entry, el),
        type: 'select',
        options,
      });
    });

    const radioSeen = new Set();
    root.querySelectorAll('input[type="radio"]').forEach((el) => {
      if (radioSeen.has(el) || skipControl(el)) return;
      const entry = entryOf(el);
      let group = entry ? [...entry.querySelectorAll('input[type="radio"]')] : [el];
      group = group.filter((r) => !skipControl(r));
      if (group.length < 2 && el.getAttribute('name')) {
        group = [...root.querySelectorAll(`input[type="radio"][name="${cssEscape(el.getAttribute('name'))}"]`)].filter((r) => !skipControl(r));
      }
      group.forEach((r) => radioSeen.add(r));
      const options = group.map((r) => {
        const text = optionText(r);
        return { label: text, value: r.value || text };
      }).filter((o) => o.label);
      const path = fieldPath(entry);
      const name = path || el.getAttribute('name') || clean(titleOf(entry));
      push({
        id: name,
        name,
        label: titleOf(entry) || el.getAttribute('name') || '',
        required: requiredOf(entry, el) || group.some((r) => r.required),
        type: 'select',
        options,
      });
    });

    root.querySelectorAll('input, textarea, select').forEach((el) => {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (type === 'checkbox' || type === 'radio') return;
      if (skipControl(el)) return;
      const autofill = el.closest && el.closest('.ashby-application-form-autofill-uploader, .ashby-application-form-autofill-pane, .ashby-application-form-autofill-input');
      if (autofill && type === 'file') return;
      const entry = entryOf(el);
      const path = fieldPath(entry);
      const label = labelForControl(el);
      const tag = (el.tagName || '').toUpperCase();
      let qType = 'text';
      let options = [];
      if (type === 'file') qType = 'file';
      else if (tag === 'TEXTAREA') qType = 'textarea';
      else if (tag === 'SELECT') {
        qType = 'select';
        options = [...el.options].map((o) => ({
          value: o.value,
          label: clean(o.label || o.textContent || ''),
        })).filter((o) => o.label);
      }
      const id = path || el.getAttribute('name') || el.id || clean(label);
      push({
        id,
        name: id,
        label,
        required: requiredOf(entry, el),
        type: qType,
        options,
      });
    });

    if (!questions.some((q) => q.type === 'file')) {
      const file = root.querySelector('input[type="file"]');
      if (file) {
        const entry = entryOf(file);
        push({
          id: fieldPath(entry) || file.getAttribute('name') || file.id || '_systemfield_resume',
          name: fieldPath(entry) || file.getAttribute('name') || file.id || '_systemfield_resume',
          label: titleOf(entry) || 'Resume',
          required: requiredOf(entry, file),
          type: 'file',
          options: [],
        });
      }
    }
    if (questions.length) return questions;
  }

  const controls = doc.querySelectorAll('input, textarea, select');
  const genericSeen = new Set();
  function labelFor(el) {
    if (el.id) {
      const lab = doc.querySelector(`label[for="${cssEscape(el.id)}"]`);
      if (lab) return textOf(lab);
    }
    const wrap = el.closest ? el.closest('label') : null;
    if (wrap) return textOf(wrap);
    const prev = el.closest ? el.closest('div, li, p') : null;
    const lab = prev && prev.querySelector('label');
    return lab ? textOf(lab) : '';
  }
  for (const el of controls) {
    const type = (el.getAttribute('type') || el.tagName || '').toLowerCase();
    if (type === 'hidden' || type === 'submit' || type === 'button') continue;
    if (type === 'checkbox' && !el.name) continue;
    const name = el.getAttribute('name') || el.id || '';
    if (/g-recaptcha-response|h-captcha-response/i.test(`${name} ${el.id || ''}`)) continue;
    if (!name || genericSeen.has(name)) continue;
    if (type === 'radio') {
      genericSeen.add(name);
      const group = [...doc.querySelectorAll(`input[type="radio"][name="${cssEscape(name)}"]`)];
      const options = group.map((radio) => {
        const id = radio.id;
        const lab = id ? doc.querySelector(`label[for="${cssEscape(id)}"]`) : null;
        return { value: radio.value || '', label: clean((lab && textOf(lab)) || radio.value || '') };
      }).filter((o) => o.label);
      const label = clean(labelFor(el) || name);
      if (!label) continue;
      questions.push({
        id: name,
        name,
        label,
        required: group.some((r) => r.required),
        type: 'select',
        options,
      });
      continue;
    }
    genericSeen.add(name);
    const label = clean(labelFor(el) || el.getAttribute('aria-label') || el.getAttribute('placeholder') || name);
    if (!label) continue;
    const options = el.tagName === 'SELECT'
      ? [...el.options].map((o) => ({ value: o.value, label: clean(o.label || o.textContent || '') })).filter((o) => o.label)
      : [];
    questions.push({
      id: name,
      name,
      label,
      required: !!(el.required || el.getAttribute('aria-required') === 'true'),
      type: type === 'file' ? 'file' : el.tagName === 'TEXTAREA' ? 'textarea' : options.length ? 'select' : 'text',
      options,
    });
  }
  return questions.filter((q) => q.label && !/g-recaptcha-response/i.test(q.name));
}

// Block/Greenhouse frame handling lives in ./adapters/greenhouse.js and is
// re-exported below. Generic (non-Block) forms use the top-level page.

async function withPage(applyUrl, fn, ctx) {
  const meta = {
    applicationId: ctx && ctx.applicationId,
    atsType: ctx && ctx.atsType,
    confirmationId: ctx && (ctx.confirmationId || ctx.applicationId),
  };
  let allowed = false;
  try {
    allowed = await urlAllowed(applyUrl);
  } catch (err) {
    logAts('error', { ...meta, stage: 'robots', result: 'error', error: err });
    return {
      robotsBlocked: true,
      diagnostics: makeAtsDiagnostics({ stage: 'robots', reason: 'robots_blocked', error: err }),
    };
  }
  logAts(allowed ? 'log' : 'error', { ...meta, stage: 'robots', result: allowed ? 'allowed' : 'blocked' });
  if (!allowed) {
    return {
      robotsBlocked: true,
      diagnostics: makeAtsDiagnostics({ stage: 'robots', reason: 'robots_blocked' }),
    };
  }
  const pw = loadPlaywright();
  if (!pw) {
    logAts('error', { ...meta, stage: 'browser_launch', result: 'unavailable', error: 'playwright_missing' });
    return {
      browserUnavailable: true,
      diagnostics: makeAtsDiagnostics({ stage: 'browser_launch', reason: 'browser_unavailable', error: 'playwright_missing' }),
    };
  }
  const browser = await launchChromium(pw);
  if (!browser) {
    logAts('error', { ...meta, stage: 'browser_launch', result: 'failed', error: 'chromium_launch_failed' });
    return {
      browserUnavailable: true,
      diagnostics: makeAtsDiagnostics({ stage: 'browser_launch', reason: 'browser_unavailable', error: 'chromium_launch_failed' }),
    };
  }
  logAts('log', { ...meta, stage: 'browser_launch', result: 'ok' });
  let keepOpen = false;
  try {
    const page = await browser.newPage({ ...(ctx?.liveHandoff ? { viewport: { width: 412, height: 780 } } : {}), userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36' });
    const plan = browserNavigationPlan(applyUrl);
    let response = null;
    try {
      response = await page.goto(applyUrl, { waitUntil: plan.waitUntil, timeout: 20000 });
    } catch (err) {
      logAts('error', { ...meta, stage: 'navigation', result: 'error', error: err });
      return {
        unrecognized: true,
        error: trimAtsError(err),
        diagnostics: makeAtsDiagnostics({ stage: 'navigation', reason: 'navigation_failed', error: err }),
      };
    }
    let status = 0;
    try { status = response ? response.status() : 0; } catch { status = 0; }
    logAts(status >= 400 ? 'error' : 'log', {
      ...meta,
      stage: 'navigation',
      result: status ? String(status) : 'ok',
      counts: { status },
    });
    if (status >= 400) {
      return {
        unrecognized: true,
        error: `HTTP ${status}`,
        diagnostics: makeAtsDiagnostics({
          stage: 'navigation', reason: 'navigation_failed', counts: { status }, error: `HTTP ${status}`,
        }),
      };
    }
    let form;
    try {
      form = await blockForm(page, applyUrl);
      if (form === page) await page.waitForSelector(plan.selector, { timeout: plan.timeoutMs });
      else await form.waitForSelector('input#first_name, input[name="first_name"], input[type="email"]', { timeout: plan.timeoutMs });
    } catch (err) {
      logAts('error', { ...meta, stage: 'navigation', result: 'form_timeout', error: err });
      if (!form && /^(www\.)?block\.xyz$/.test(new URL(applyUrl).hostname)) {
        return { unrecognized: true, error: 'Block application could not be verified. Review the original posting.',
          diagnostics: makeAtsDiagnostics({stage:'navigation',reason:'form_timeout'}) };
      }
      const held = await maybeHoldLive(page, browser, { ...ctx, applyUrl }, meta, 'unreadable');
      if (held) {
        keepOpen = true;
        return held;
      }
      return {
        unrecognized: true,
        error: trimAtsError(err),
        diagnostics: makeAtsDiagnostics({ stage: 'navigation', reason: 'form_timeout', error: err }),
      };
    }
    const result = await fn(form, meta, browser);
    if (result && result.keepOpen) keepOpen = true;
    return result;
  } catch (err) {
    logAts('error', { ...meta, stage: 'browser', result: 'error', error: err });
    return {
      unrecognized: true,
      error: trimAtsError(err),
      diagnostics: makeAtsDiagnostics({ stage: 'browser', reason: 'browser_error', error: err }),
    };
  } finally {
    if (!keepOpen) await browser.close().catch(() => {});
  }
}

async function readFormQuestions(applyUrl, ctx) {
  return enqueue(async () => {
    const result = await withPage(applyUrl, async (page, meta) => {
      const blocked = await pageBlocked(page);
      let questions = [];
      try {
        questions = await page.evaluate(extractFormQuestions);
        if (!Array.isArray(questions)) questions = [];
      } catch (err) {
        logAts('error', { ...meta, stage: 'questions', result: 'error', counts: { questions: 0 }, error: err });
        return {
          questions: [],
          captcha: !!(blocked && blocked.captcha),
          loginWall: !!(blocked && blocked.loginWall),
          unreadable: true,
          diagnostics: makeAtsDiagnostics({
            stage: 'questions', reason: 'extract_failed', counts: { questions: 0 }, error: err,
          }),
        };
      }
      const captcha = !!(blocked && blocked.captcha);
      logAts(questions.length ? 'log' : 'error', {
        ...meta,
        stage: 'questions',
        result: questions.length ? 'found' : 'none',
        counts: { questions: questions.length },
      });
      if (captcha) {
        logAts('error', { ...meta, stage: 'captcha', result: 'detected', counts: { questions: questions.length } });
      }
      const reason = captcha ? 'captcha' : (questions.length ? 'questions_found' : 'no_questions');
      return {
        questions,
        captcha,
        loginWall: !!(blocked && blocked.loginWall),
        unreadable: !questions.length,
        diagnostics: makeAtsDiagnostics({
          stage: captcha ? 'captcha' : 'questions',
          reason,
          counts: { questions: questions.length },
        }),
      };
    }, ctx);
    return result;
  }, ctx && ctx.userId);
}

async function pageBlocked(page) {
  // Detect only. Do not click, solve, or otherwise interact with the widget.
  if (await captchaTarget(page)) return { captcha: true };
  const passwords = await page.locator('input[type="password"]').count();
  const files = await page.locator('input[type="file"]').count();
  const text = await page.locator('body').innerText().catch(() => '');
  if (passwords && !files && /sign in|log in|create account/i.test(text)) return { loginWall: true };
  return null;
}

// Re-read mapped answers after the employer's change handlers run. Blank
// fields are retried once; a value that differs from what was sent is never
// silently accepted — it goes to missed[] and the live handoff. Controlled
// comboboxes and verification-code fields are left alone (fillCombo and
// the live form own those).
async function reconcileAnswer(page, answer) {
  if (!answer || !answer.name || answer.value == null || answer.value === '' || answer.filePath) return null;
  if (typeof page.locator !== 'function') return null;
  const name = JSON.stringify(answer.name);
  const input = page.locator(`input[name=${name}]:visible, textarea[name=${name}]:visible, select[name=${name}]:visible, input[id=${name}]:visible, textarea[id=${name}]:visible, select[id=${name}]:visible`);
  if (await input.count() !== 1) return null;
  const kind = await input.evaluate((el) => {
    if (el.disabled || el.readOnly) return 'skip';
    if (el.getAttribute('role') === 'combobox' || el.autocomplete === 'one-time-code') return 'skip';
    const tag = el.tagName;
    if (tag === 'SELECT') return 'select';
    if (tag === 'TEXTAREA') return 'text';
    if (['text', 'tel', 'email', 'url', 'number', 'search'].includes(el.type)) return 'text';
    return 'skip';
  }).catch(() => 'skip');
  if (kind === 'skip') return null;
  const norm = (v) => (answer.key === 'phone' ? String(v || '').replace(/\D/g, '') : String(v || '').trim());
  const expected = norm(answer.value);
  const expectedOption = norm(answer.optionValue || '');
  if (!expected && !expectedOption) return false;
  const read = async () => input.evaluate((el) => {
    if (el.tagName === 'SELECT') {
      const opt = el.options[el.selectedIndex];
      return opt ? (opt.label || opt.value) : '';
    }
    return el.value;
  }).catch(() => null);
  let actual = await read();
  if (actual === '') {
    await input.fill(String(answer.optionValue || answer.value), { timeout: 1500 }).catch(() => {});
    await input.blur({ timeout: 1500 }).catch(() => {});
    actual = await read();
  }
  if (actual === null) return null;
  const got = norm(actual);
  return got === expected || (!!expectedOption && got === expectedOption);
}

/**
 * Live-DOM re-read immediately before filling: the static question list
 * (boards API / hosted HTML) and the live form can disagree — Greenhouse
 * renders different question sets per visit. The live DOM is authoritative
 * for required fields: anything required there that no mapped answer covers
 * is reported as unmapped, never silently skipped.
 */
async function findUnmappedRequired(page, answers) {
  let domQuestions = [];
  try {
    domQuestions = await page.evaluate(extractFormQuestions);
  } catch {
    return [];
  }
  if (!Array.isArray(domQuestions)) return [];
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const coveredNames = new Set((answers || []).map((a) => norm(a.name)));
  const coveredLabels = new Set((answers || []).map((a) => norm(a.label)));
  return domQuestions
    .filter((q) => q.required && q.type !== 'file')
    .filter((q) => !coveredNames.has(norm(q.name)) && !coveredLabels.has(norm(q.label)))
    .map((q) => q.label);
}

// Only use the listbox owned by this input. Never select by position or type a guess.
async function fillCombo(page, answer) {
  if (!answer.name || !answer.value || !page.locator) return null;
  const id = JSON.stringify(String(answer.name));
  const input = page.locator(`input[role=combobox][id=${id}]:visible,input[role=combobox][name=${id}]:visible`);
  const count = await input.count();
  if (!count) return null;
  if (count !== 1 || !/^(location|reuse_\w+|work_authorization|sponsorship|prior_employment|relocation|eeo_gender|reuse_gender|q:.+)$/.test(answer.key)) return false;
  if (/signatur|consent|certify|agree|arbitration|verification|security code|password|captcha|one.time|otp|interview expectations/i.test(answer.label)) return false;
  const norm = s => String(s || '').trim().toLowerCase().replace(/\s+/g,' ');
  const expected = norm(answer.value);
  if (!expected || expected.length > 140 || !await input.isEnabled()) return false;
  const selected = () => input.evaluate(el => {
    const root = el.parentElement?.parentElement;
    return root?.querySelector('[class*="singleValue"],[class*="multiValue"]')?.textContent || el.value;
  });
  const current = await selected();
  if (current) return norm(current) === expected;
  const timeout = 1400;
  await input.click({timeout});
  try {
    if (answer.key === 'location') await input.fill(String(answer.value),{timeout});
    const owner = await input.getAttribute('aria-controls');
    if (!owner || /\s/.test(owner)) return false;
    const list = page.locator(`[role=listbox][id=${JSON.stringify(owner)}]:visible`);
    const choice = list.getByRole('option',{name:String(answer.value),exact:true});
    await choice.first().waitFor({state:'visible',timeout});
    if (await list.count() !== 1 || await choice.count() !== 1 ||
        await input.getAttribute('aria-controls') !== owner || !await choice.isEnabled() ||
        norm(await choice.innerText()) !== expected) return false;
    await choice.click({timeout});
    await list.waitFor({state:'hidden',timeout});
    return norm(await selected()) === expected;
  } finally {
    if (await input.getAttribute('aria-expanded') === 'true') await input.press('Escape',{timeout});
  }
}

async function fillAnswers(page, answers) {
  const missed = [];
  for (const answer of answers || []) {
    if (answer.filePath) {
      const named = answer.name
        ? page.locator(`input[type="file"][name=${JSON.stringify(answer.name)}]`).first()
        : page.locator('input[type="file"]').first();
      const namedCount = answer.name ? await named.count() : 0;
      const target = namedCount ? named : page.locator('input[type="file"]').first();
      if (await target.count()) {
        await target.setInputFiles(answer.filePath);
        continue;
      }
      if (answer.required) missed.push(answer.label);
      continue;
    }
    const combo = await fillCombo(page, answer).catch(() => false);
    if (combo !== null) {
      if (!combo && answer.required) missed.push(answer.label);
      continue;
    }
    const filled = await page.evaluate((a) => {
      function norm(s) { return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase(); }
      function cssEscape(value) {
        if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(String(value));
        return String(value).replace(/["\\]/g, '\\$&');
      }
      const want = norm(a.optionValue || a.value);
      const label = norm(a.label);
      function setText(el, value) {
        if (!el) return false;
        const tag = el.tagName;
        if (tag === 'SELECT') {
          const opt = [...el.options].find((o) => o.value === value || norm(o.label || o.textContent) === norm(value));
          if (!opt) return false;
          el.value = opt.value;
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        }
        if ((el.getAttribute('type') || '').toLowerCase() === 'radio') {
          const group = [...document.querySelectorAll(`input[type="radio"][name="${cssEscape(el.name)}"]`)];
          const radio = group.find((r) => r.value === value || norm(r.value) === norm(value));
          if (!radio) return false;
          radio.click();
          return true;
        }
        el.focus();
        if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) ||
            el.disabled || el.readOnly || el.getAttribute('role') === 'combobox' ||
            (tag === 'INPUT' && !['text','tel','url','email','number','search'].includes(el.type))) return false;
        // Controlled inputs can shadow the instance setter and ignore the following input event.
        const proto = tag === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
        const next = String(a.value ?? '');
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, next);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return !!next.trim() && !!el.value.trim();
      }
      const entries = [...document.querySelectorAll('.ashby-application-form-field-entry, [data-field-path]')];
      const entry = entries.find((e) => {
        const path = e.getAttribute('data-field-path') || '';
        if (a.name && path === a.name) return true;
        if (a.name && e.querySelector(`[name="${cssEscape(a.name)}"]`)) return true;
        const title = e.querySelector('.ashby-application-form-question-title, legend');
        const text = norm(title && title.textContent);
        return label && text && (text === label || text.includes(label.slice(0, 48)));
      });
      if (entry) {
        const yesno = entry.querySelector('.ashby-application-form-input-yesno');
        if (yesno) {
          const btn = [...yesno.querySelectorAll('button')].find((b) => norm(b.textContent) === want || norm(b.textContent) === norm(a.value));
          if (!btn) return false;
          btn.click();
          return true;
        }
        const radios = [...entry.querySelectorAll('input[type="radio"]')];
        if (radios.length) {
          const radio = radios.find((r) => {
            const wrap = r.closest('label');
            const id = r.id;
            const lab = id ? document.querySelector(`label[for="${cssEscape(id)}"]`) : null;
            const text = norm((lab && lab.textContent) || (wrap && wrap.textContent) || r.value);
            return r.value === String(a.optionValue || '') || norm(r.value) === want || text === want || text === norm(a.value);
          });
          if (!radio) return false;
          radio.click();
          return true;
        }
        const boxes = [...entry.querySelectorAll('input[type="checkbox"]')];
        if (boxes.length) {
          const box = boxes.find((r) => {
            const wrap = r.closest('label');
            const text = norm((wrap && wrap.textContent) || r.value);
            return norm(r.value) === want || text === want || (want && text.includes(want));
          });
          if (!box) return false;
          if (!box.checked) box.click();
          return true;
        }
        const el = entry.querySelector('select, textarea, [role="combobox"], input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"])');
        if (el) return setText(el, String(a.optionValue || a.value || ''));
      }
      const sel = a.name ? document.querySelector(`[name="${cssEscape(a.name)}"]`) : null;
      const byId = a.name && document.getElementById(a.name);
      const el = sel || (byId && byId.matches("input, textarea, select") && byId) || [...document.querySelectorAll('label')].map((lab) => {
        if (!label || !lab.textContent || !norm(lab.textContent).includes(label.slice(0, 40))) return null;
        const id = lab.getAttribute('for');
        return (id && document.getElementById(id)) || lab.querySelector('input, textarea, select');
      }).find(Boolean);
      if (!el) return false;
      if (/g-recaptcha-response|h-captcha-response/i.test(`${el.getAttribute('name') || ''} ${el.id || ''}`)) return false;
      return setText(el, String(a.optionValue || a.value || ''));
    }, { name: answer.name, label: answer.label, value: answer.value, optionValue: answer.optionValue || '' });
    const retained = await reconcileAnswer(page, answer).catch(() => false);
    if (retained === false || (!filled && retained === null && answer.required)) missed.push(answer.label);
  }
  return missed;
}

async function isLoginWall(page) {
  const passwords = await page.locator('input[type="password"]').count();
  const files = await page.locator('input[type="file"]').count();
  const text = await page.locator('body').innerText().catch(() => '');
  return !!(passwords && !files && /sign in|log in|create account/i.test(text));
}

// A passive badge can stay visible for the entire job description.
function actionableWidget(el) {
  if (el.closest('.grecaptcha-badge, [hidden], [aria-hidden="true"]')) return false;
  if (el.matches('[data-size="invisible"], iframe[src*="size=invisible"]')) return false;
  if (el.tagName !== 'IFRAME' && el.querySelector('iframe, .grecaptcha-badge')) return false;
  const box = el.getBoundingClientRect();
  const style = el.ownerDocument.defaultView.getComputedStyle(el);
  return box.width > 1 && box.height > 1 && style.visibility === 'visible' && style.opacity !== '0';
}

async function captchaTarget(page) {
  const widgets = page.locator(VISIBLE_CAPTCHA_SELECTOR);
  for (const widget of await widgets.all()) {
    if (await widget.isVisible() && await widget.evaluate(actionableWidget)) return widget;
  }
  return null;
}

async function revealLiveTarget(page, kind) {
  try {
    if (kind === 'unmapped' || kind === 'applicant') {
      const missing = page.locator('form :invalid, form [aria-invalid="true"], form [aria-required="true"]:placeholder-shown').filter({visible: true}).first();
      if (await missing.count()) {
        await missing.scrollIntoViewIfNeeded({timeout: 2000});
        return;
      }
    }
    const target = kind === 'captcha' ? await captchaTarget(page)
      : page.locator(SUBMIT_BUTTON_SELECTOR).filter({ visible: true }).first();
    if (target && await target.count()) await target.scrollIntoViewIfNeeded({ timeout: 2000 });
  } catch { /* the applicant can still scroll the live view */ }
}

async function maybeHoldLive(page, browser, ctx, meta, kind) {
  if (!ctx || !ctx.liveHandoff || !ctx.userId || !ctx.applicationId) return null;
  if (ctx.notice !== emailNotice) await revealLiveTarget(page, kind);
  if (kind === 'captcha') logAts('log', { ...meta, stage: 'captcha', result: 'in_view' });
  if (!initialReceipts.has(page)) initialReceipts.set(page, await readReceipt(page));
  const adopted = live.tryAdopt({
    notice: ctx.notice || (pendingPages.has(page) ? pendingNotice : undefined),
    checkOnly: () => pendingPages.has(page),
    // A receipt may arrive after a manual employer verification. This callback never clicks.
    readConfirmation: async () => {
      if (!pendingPages.has(page)) return null;
      const line = await readReceipt(page);
      if (!line || line === initialReceipts.get(page)) return null;
      return recordReceipt(page, meta, line);
    },
    page: page.page ? page.page() : page,
    inputFrame: page.page ? page : null,
    browser,
    userId: ctx.userId,
    applicationId: ctx.applicationId,
    jobId: ctx.jobId,
    applyUrl: ctx.applyUrl || null,
    atsType: ctx.atsType || meta.atsType,
    kind,
    confirm: () => clickSubmitAndConfirm(page, meta),
  });
  if (!adopted) return null;
  return {
    live: true,
    liveKind: kind,
    captcha: kind === 'captcha',
    keepOpen: true,
    diagnostics: makeAtsDiagnostics({ stage: 'live_session', reason: kind }),
  };
}

const receipt = /^(?:thank(?:s| you) for (?:applying|submitting your application|your application)|(?:your )?application (?:has been |was )?(?:successfully )?(?:received|submitted|sent)|we(?: have|['’]ve)? received your application)(?:[.!…\s]*$|[.!]\s+|\s+to\s+)/i;
const pendingPages = new WeakSet();
const initialReceipts = new WeakMap();

async function readReceipt(page) {
  const text = await page.locator('body').innerText({ timeout: 3000 });
  return text.split('\n').map(s => s.trim()).find(s => receipt.test(s));
}

async function fieldPrompt(page) {
  return page.evaluate(() => {
    const field = [...document.querySelectorAll('form :invalid, [aria-invalid="true"], .ashby-application-form-field-entry :invalid')]
      .find(el => el.getClientRects().length && !el.disabled && !el.matches('fieldset,form'));
    if (!field) return '';
    field.scrollIntoView({ block: 'center' });
    const label = field.labels?.[0]?.innerText || field.getAttribute('aria-label') ||
      field.closest('.ashby-application-form-field-entry')?.querySelector('.ashby-application-form-question-title')?.innerText;
    return label ? 'Please check “' + label.trim().slice(0, 110) + '”, then choose Continue.' :
      'Please correct the highlighted field, then choose Continue.';
  });
}

const pendingNotice = 'I clicked Submit but have not confirmed receipt. Choose Continue to check again without resubmitting.';

const emailNotice = 'Check your email. Enter the verification code directly in the employer form, one character per box. Finish verification in that form, then choose Continue to check for a receipt without resubmitting.';

async function emailChallenge(page) {
  return page.evaluate(() => {
    const text = document.body?.innerText || '';
    if (!/verification code (?:was |has been )?sent|code (?:we )?sent to your email/i.test(text)) return false;
    const fields = [...document.querySelectorAll('input')].filter(el =>
      el.getClientRects().length && !el.disabled && !el.readOnly &&
      (el.autocomplete === 'one-time-code' || el.maxLength === 1 ||
       /security code|verification code/i.test(el.getAttribute('aria-label') || '')));
    if (!fields.length) return false;
    fields[0].scrollIntoView({ block: 'center' });
    return true;
  }).catch(() => false);
}

async function clickSubmitAndConfirm(page, meta) {
  const current = await readReceipt(page);
  if (current && initialReceipts.has(page) && current !== initialReceipts.get(page)) {
    return recordReceipt(page, meta, current);
  }
  // A second Continue while a first click is still pending: the first click
  // may already have submitted. Never assume it did not.
  if (pendingPages.has(page)) return { unrecognized: true, mayHaveSubmitted: true, notice: await emailChallenge(page) ? emailNotice : pendingNotice };
  if (current) return { unrecognized: true, notice: 'Check for an existing receipt before applying again.' };
  if (await emailChallenge(page)) return { unrecognized:true, notice:emailNotice };
  initialReceipts.set(page, current);
  const notice = await fieldPrompt(page);
  if (notice) return { unrecognized: true, notice };
  const button = page.locator(SUBMIT_BUTTON_SELECTOR).filter({ visible: true }).first();
  if (!(await button.count())) {
    logAts('error', { ...meta, stage: 'submit', result: 'not_clicked', reason: 'submit_button_missing' });
    return {
      unrecognized: true,
      submitButtonMissing: true,
      diagnostics: makeAtsDiagnostics({ stage: 'submit', reason: 'submit_button_missing' }),
    };
  }
  logAts('log', { ...meta, stage: 'submit', result: 'click' });
  try {
    await button.click({ trial: true, timeout: 3000 });
  } catch {
    return { unrecognized: true, notice: 'Submit is unavailable. Check the required fields and verification, then choose Continue.' };
  }
  pendingPages.add(page);
  try {
    await button.click({ timeout: 8000 });
  } catch {
    // The click threw — it may still have dispatched (e.g. navigation
    // interrupted it). Treat as possibly submitted, never as safe to retry.
    return { unrecognized: true, mayHaveSubmitted: true, notice: pendingNotice };
  }
  try {
    await page.waitForFunction(pattern => (document.body?.innerText || '').split('\n').some(s => new RegExp(pattern, 'i').test(s.trim())), receipt.source, { timeout: 15000 });
  } catch {
    // A verification step is neither a receipt nor permission to repeat the POST.
    if (await emailChallenge(page)) return { unrecognized: true, mayHaveSubmitted: true, notice: emailNotice };
    const notice = await fieldPrompt(page).catch(() => '');
    if (notice) {
      // A validation error after the click proves the form was rejected:
      // no submission happened, so this one is safe to fix and retry.
      pendingPages.delete(page);
      return { unrecognized: true, notice };
    }
    const after = await pageBlocked(page).catch(() => null);
    if (after && after.captcha && !await page.evaluate(() => [...document.querySelectorAll('[name="g-recaptcha-response"],[name="h-captcha-response"],[name="cf-turnstile-response"]')].some(el => el.value?.trim()))) {
      pendingPages.delete(page);
      logAts('error', { ...meta, stage: 'captcha', result: 'detected' });
      logAts('error', { ...meta, stage: 'confirmation', result: 'none', reason: 'captcha' });
      return { captcha: true, diagnostics: makeAtsDiagnostics({ stage: 'captcha', reason: 'captcha' }) };
    }
    if (after && after.loginWall) {
      logAts('error', { ...meta, stage: 'confirmation', result: 'none', reason: 'login_wall' });
      return { loginWall: true, mayHaveSubmitted: true, diagnostics: makeAtsDiagnostics({ stage: 'submit', reason: 'login_wall' }) };
    }
    logAts('error', { ...meta, stage: 'confirmation', result: 'missing', reason: 'not_confirmed' });
    return { unrecognized: true, mayHaveSubmitted: true, notice: pendingNotice, diagnostics: makeAtsDiagnostics({ stage: 'confirmation', reason: 'not_confirmed' }) };
  }
  const text = await page.locator('body').innerText().catch(() => '');
  const line = (text || '').split('\n').map((s) => s.trim()).find((s) => receipt.test(s));
  if (!line) return { unrecognized: true, mayHaveSubmitted: true };
  return recordReceipt(page, meta, line);
}

async function recordReceipt(page, meta, line) {
  pendingPages.delete(page);
  let screenshotPath = null;
  try {
    const dir = path.join(DATA_DIR, 'ats-confirmations');
    fs.mkdirSync(dir, { recursive: true });
    screenshotPath = path.join(dir, `${(meta && meta.confirmationId) || Date.now().toString(36)}.png`);
    await (page.page ? page.page() : page).screenshot({ path: screenshotPath });
  } catch { screenshotPath = null; }
  const confirmationNumber = await parseConfirmationNumber(page);
  logAts('log', { ...meta, stage: 'confirmation', result: 'confirmed' });
  return {
    ok: true,
    confirmed: true,
    confirmationText: line.slice(0, 500),
    confirmationNumber,
    screenshotPath,
    diagnostics: makeAtsDiagnostics({ stage: 'confirmation', reason: 'confirmed' }),
  };
}

// Confirmation / application / reference number on the receipt page, when
// the employer prints one (e.g. "Confirmation number: ABC-123456" or
// "Your confirmation number is ABC-123456"). The number may carry a
// letter prefix separated by a hyphen ("GH-2026-8841").
const CONFIRMATION_NUMBER = /(?:confirmation|application|reference|submission)\s*(?:number|#|id|no\.?)?\s*(?:is\s+|was\s+)?[:#]?\s*([A-Za-z]{0,4}[-\s]?\d[\w-]{3,40})/i;
async function parseConfirmationNumber(page) {
  try {
    const target = page.page ? page.page() : page;
    const text = await target.locator('body').innerText({ timeout: 3000 });
    const m = String(text || '').match(CONFIRMATION_NUMBER);
    return m ? m[1].slice(0, 60) : null;
  } catch {
    return null;
  }
}

async function submitHostedForm({ reviewFirst = false, applyUrl, answers, confirmationId, applicationId, atsType, userId, jobId }) {
  return enqueue(() => withPage(applyUrl, async (page, meta, browser) => {
    if (await isLoginWall(page)) {
      logAts('error', { ...meta, stage: 'submit', result: 'not_clicked', reason: 'login_wall' });
      return { loginWall: true, diagnostics: makeAtsDiagnostics({ stage: 'submit', reason: 'login_wall' }) };
    }
    const filled = await fillAnswers(page, answers);
    // Live-DOM re-read: required questions the static list never saw.
    const domUnknown = await findUnmappedRequired(page, answers).catch(() => []);
    const missed = [...new Set([...filled, ...domUnknown])];
    const notice = missed.length ? 'Please check ' + missed.slice(0, 3).join(', ').slice(0,180) +
      (missed.length > 3 ? ' and ' + (missed.length - 3) + ' more fields.' : '.') : '';
    // Explicit applicant review must never fall through to the automatic click.
    if (reviewFirst) {
      const held = await maybeHoldLive(page, browser, { liveHandoff: true, userId, applicationId, jobId, atsType, notice, applyUrl }, meta, 'applicant');
      return held || { browserUnavailable: true, liveUnavailable: 'cap' };
    }
    const showCaptcha = await captchaTarget(page);
    if (missed.length) {
      logAts('error', {
        ...meta, stage: 'mapping', result: 'unmapped_required', counts: { requiredUnmapped: missed.length },
      });
      const held = await maybeHoldLive(page, browser, { liveHandoff: true, userId, applicationId, jobId, atsType, confirmationId, notice, applyUrl }, meta, 'unmapped');
      if (held) return held;
      logAts('error', { ...meta, stage: 'submit', result: 'not_clicked', reason: 'unmapped_required' });
      return {
        unrecognized: true,
        unknownLabels: missed,
        liveUnavailable: 'cap',
        diagnostics: makeAtsDiagnostics({
          stage: 'mapping', reason: 'unmapped_required', counts: { requiredUnmapped: missed.length },
        }),
      };
    }
    if (showCaptcha) {
      logAts('error', { ...meta, stage: 'captcha', result: 'detected' });
      const held = await maybeHoldLive(page, browser, { liveHandoff: true, userId, applicationId, jobId, atsType, confirmationId, applyUrl }, meta, 'captcha');
      if (held) return held;
      logAts('error', { ...meta, stage: 'submit', result: 'not_clicked', reason: 'captcha' });
      return { captcha: true, liveUnavailable: 'cap', diagnostics: makeAtsDiagnostics({ stage: 'captcha', reason: 'captcha' }) };
    }
    const clicked = await clickSubmitAndConfirm(page, meta);
    if (clicked && clicked.confirmed) return clicked;
    if (clicked && clicked.loginWall) return clicked;
    // A click that may have dispatched must go to needs_verification, never
    // back to the applicant for another click — that risks a duplicate.
    if (clicked && clicked.mayHaveSubmitted) return clicked;
    if (clicked && clicked.captcha) {
      const held = await maybeHoldLive(page, browser, { liveHandoff: true, userId, applicationId, jobId, atsType, confirmationId, applyUrl }, meta, 'captcha');
      if (held) return held;
      return { ...clicked, liveUnavailable: 'cap' };
    }
    const held = await maybeHoldLive(page, browser, { liveHandoff: true, userId, applicationId, jobId, atsType, confirmationId, notice: clicked?.notice, applyUrl }, meta, 'review');
    if (held) return held;
    return clicked || {
      unrecognized: true,
      liveUnavailable: 'cap',
      diagnostics: makeAtsDiagnostics({ stage: 'confirmation', reason: 'not_confirmed' }),
    };
  }, { applicationId, atsType, userId, jobId, confirmationId, liveHandoff: true }), userId);
}

module.exports = {
  blockForm,
  fillAnswers,
  clickSubmitAndConfirm,
  reconcileAnswer,
  findUnmappedRequired,
  parseConfirmationNumber,
  queueStats,
  actionableWidget,
  loadPlaywright,
  launchChromium,
  checkBrowserReady,
  browserReadiness,
  submitHostedForm,
  readFormQuestions,
  logMissing,
  extractFormQuestions,
  browserNavigationPlan,
  formWaitSelector,
  FORM_WAIT_MS,
  FORM_FIELD_SELECTOR,
};
