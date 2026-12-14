'use strict';
/**
 * Optional Playwright submitter. The package is not required to boot or deploy.
 * If Chromium cannot be loaded, this logs once and the caller uses the
 * "ready — needs your click" packet instead of submitting.
 */
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../db');
const { urlAllowed } = require('./robots');

let missingLogged = false;
let launchLogged = false;
let queue = Promise.resolve();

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

function enqueue(fn) {
  const run = queue.then(fn, fn);
  queue = run.then(() => {}, () => {});
  return run;
}

async function launchChromium(pw) {
  try {
    return await pw.chromium.launch({ headless: true });
  } catch (err) {
    logLaunch(err);
    return null;
  }
}

function extractQuestionsInPage() {
  const questions = [];
  const seen = new Set();
  const controls = document.querySelectorAll('input, textarea, select');
  for (const el of controls) {
    const type = (el.getAttribute('type') || el.tagName || '').toLowerCase();
    if (type === 'hidden' || type === 'submit' || type === 'button' || type === 'checkbox' && !el.name) continue;
    const name = el.getAttribute('name') || el.id || '';
    if (!name || seen.has(name)) continue;
    if (type === 'radio') {
      seen.add(name);
      const group = [...document.querySelectorAll(`input[type="radio"][name="${CSS.escape(name)}"]`)];
      const options = group.map((radio) => {
        const id = radio.id;
        const lab = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
        return { value: radio.value || '', label: (lab && lab.innerText || radio.value || '').trim() };
      }).filter((o) => o.label);
      const label = labelFor(el) || name;
      questions.push({ id: name, name, label, required: group.some((r) => r.required), type: 'select', options });
      continue;
    }
    seen.add(name);
    const label = labelFor(el) || el.getAttribute('aria-label') || el.getAttribute('placeholder') || name;
    const options = el.tagName === 'SELECT'
      ? [...el.options].map((o) => ({ value: o.value, label: (o.label || o.textContent || '').trim() })).filter((o) => o.label)
      : [];
    questions.push({
      id: name,
      name,
      label: label.trim(),
      required: !!(el.required || el.getAttribute('aria-required') === 'true'),
      type: type === 'file' ? 'file' : el.tagName === 'TEXTAREA' ? 'textarea' : options.length ? 'select' : 'text',
      options,
    });
  }
  function labelFor(el) {
    if (el.id) {
      const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lab) return lab.innerText || '';
    }
    const wrap = el.closest('label');
    if (wrap) return wrap.innerText || '';
    const prev = el.closest('div, li, p');
    const lab = prev && prev.querySelector('label');
    return lab ? lab.innerText || '' : '';
  }
  return questions.filter((q) => q.label);
}

async function withPage(applyUrl, fn) {
  const allowed = await urlAllowed(applyUrl);
  if (!allowed) return { robotsBlocked: true };
  const pw = loadPlaywright();
  if (!pw) return { browserUnavailable: true };
  const browser = await launchChromium(pw);
  if (!browser) return { browserUnavailable: true };
  try {
    const page = await browser.newPage({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36' });
    await page.goto(applyUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await new Promise((r) => setTimeout(r, 1200));
    return await fn(page);
  } catch (err) {
    return { unrecognized: true, error: err && err.message ? err.message : 'browser step failed' };
  } finally {
    await browser.close().catch(() => {});
  }
}

async function readFormQuestions(applyUrl) {
  return enqueue(async () => {
    const result = await withPage(applyUrl, async (page) => {
      const questions = await page.evaluate(extractQuestionsInPage);
      return { questions };
    });
    if (result && result.questions) return result.questions;
    return null;
  });
}

async function pageBlocked(page) {
  const captcha = await page.locator('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], iframe[src*="turnstile"], .g-recaptcha, .h-captcha').count();
  if (captcha) return { captcha: true };
  const passwords = await page.locator('input[type="password"]').count();
  const files = await page.locator('input[type="file"]').count();
  const text = await page.locator('body').innerText().catch(() => '');
  if (passwords && !files && /sign in|log in|create account/i.test(text)) return { loginWall: true };
  return null;
}

async function fillAnswers(page, answers) {
  const missed = [];
  for (const answer of answers || []) {
    if (answer.filePath) {
      const named = page.locator(`input[type="file"][name=${JSON.stringify(answer.name)}]`).first();
      const target = (await named.count()) ? named : page.locator('input[type="file"]').first();
      if (await target.count()) {
        await target.setInputFiles(answer.filePath);
        continue;
      }
      if (answer.required) missed.push(answer.label);
      continue;
    }
    const filled = await page.evaluate((a) => {
      const sel = a.name ? document.querySelector(`[name="${CSS.escape(a.name)}"]`) : null;
      const el = sel || [...document.querySelectorAll('label')].map((lab) => {
        if (!lab.innerText || !lab.innerText.toLowerCase().includes(String(a.label || '').toLowerCase().slice(0, 40))) return null;
        const id = lab.getAttribute('for');
        return (id && document.getElementById(id)) || lab.querySelector('input, textarea, select');
      }).find(Boolean);
      if (!el) return false;
      const tag = el.tagName;
      const value = a.optionValue != null && a.optionValue !== '' ? String(a.optionValue) : String(a.value || '');
      if (tag === 'SELECT') {
        const opt = [...el.options].find((o) => o.value === value || (o.label || '').trim().toLowerCase() === String(a.value || '').trim().toLowerCase());
        if (!opt) return false;
        el.value = opt.value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }
      if ((el.getAttribute('type') || '').toLowerCase() === 'radio') {
        const group = [...document.querySelectorAll(`input[type="radio"][name="${CSS.escape(el.name)}"]`)];
        const radio = group.find((r) => r.value === value || r.value.toLowerCase() === value.toLowerCase());
        if (!radio) return false;
        radio.click();
        return true;
      }
      el.focus();
      el.value = String(a.value || '');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }, { name: answer.name, label: answer.label, value: answer.value, optionValue: answer.optionValue || '' });
    if (!filled && answer.required) missed.push(answer.label);
  }
  return missed;
}

async function submitHostedForm({ applyUrl, answers, confirmationId }) {
  return enqueue(() => withPage(applyUrl, async (page) => {
    const blocked = await pageBlocked(page);
    if (blocked) return blocked;
    const missed = await fillAnswers(page, answers);
    if (missed.length) return { unrecognized: true, unknownLabels: missed };
    const button = page.locator('button[type="submit"], input[type="submit"], button:has-text("Submit application"), button:has-text("Submit Application"), button:has-text("Submit")').first();
    if (!(await button.count())) return { unrecognized: true };
    await button.click({ timeout: 8000 });
    try {
      await page.waitForFunction(() => /thank you|thanks for applying|application (has been |was )?received|successfully submitted|we (have )?received your application/i.test(document.body && document.body.innerText || ''), null, { timeout: 15000 });
    } catch {
      const after = await pageBlocked(page);
      if (after) return after;
      return { unrecognized: true };
    }
    const text = await page.locator('body').innerText().catch(() => '');
    const line = (text || '').split('\n').map((s) => s.trim()).find((s) => /thank you|received|submitted|applying/i.test(s)) || 'Application submitted';
    let screenshotPath = null;
    try {
      const dir = path.join(DATA_DIR, 'ats-confirmations');
      fs.mkdirSync(dir, { recursive: true });
      screenshotPath = path.join(dir, `${confirmationId || Date.now().toString(36)}.png`);
      await page.screenshot({ path: screenshotPath });
    } catch { screenshotPath = null; }
    return { ok: true, confirmed: true, confirmationText: line.slice(0, 500), screenshotPath };
  }));
}

module.exports = { loadPlaywright, submitHostedForm, readFormQuestions, logMissing };
