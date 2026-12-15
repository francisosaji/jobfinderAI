'use strict';
/**
 * Auto-submit readiness (Phase 0).
 *
 * The Dec 15, 2026 failure was silent: with ATS_AUTOSUBMIT off (or
 * Chromium missing) every submit degraded to "needs your click" and
 * nothing told the user why. This module answers, with evidence,
 * whether the server can actually submit — and it fails loudly:
 * `autosubmitReady` is true only when the flag is on AND Chromium
 * launches. The result is cached for 60 s so /api/health never blocks
 * on a browser launch.
 *
 * No secrets are ever included in the result.
 */
const { autoSubmitEnabled } = require('./submit');
const { trimAtsError } = require('./diagnostics');

const CACHE_TTL_MS = 60 * 1000;
const LAUNCH_TIMEOUT_MS = 10 * 1000;

let cache = null;
let cacheAt = 0;
let inflight = null;

function loadPlaywright() {
  try {
    return require('playwright');
  } catch {
    return null;
  }
}

async function probeChromium() {
  const pw = loadPlaywright();
  if (!pw || !pw.chromium) return { ok: false, reason: 'browser_unavailable', error: 'Playwright is not installed.' };
  let browser = null;
  try {
    const launch = pw.chromium.launch({ headless: true });
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('Chromium launch timed out')), LAUNCH_TIMEOUT_MS));
    browser = await Promise.race([launch, timeout]);
    return { ok: true, reason: 'ready' };
  } catch (err) {
    return { ok: false, reason: 'browser_unavailable', error: trimAtsError(err) };
  } finally {
    if (browser) {
      try { await browser.close(); } catch { /* already closed */ }
    }
  }
}

async function checkAutosubmitReady({ force = false } = {}) {
  const enabled = autoSubmitEnabled();
  if (!enabled) {
    cache = { autosubmitEnabled: false, autosubmitReady: false, browserAvailable: null, reason: 'autosubmit_off' };
    cacheAt = Date.now();
    return cache;
  }
  if (!force && cache && cache.autosubmitEnabled && Date.now() - cacheAt < CACHE_TTL_MS) return cache;
  if (inflight) return inflight;
  inflight = (async () => {
    const probe = await probeChromium();
    cache = {
      autosubmitEnabled: true,
      autosubmitReady: probe.ok,
      browserAvailable: probe.ok,
      reason: probe.reason,
      ...(probe.error ? { error: probe.error } : {}),
    };
    cacheAt = Date.now();
    inflight = null;
    return cache;
  })();
  return inflight;
}

/** Last known status without launching a browser (used by /api/health). */
function getAutosubmitStatus() {
  if (cache) return cache;
  const enabled = autoSubmitEnabled();
  return {
    autosubmitEnabled: enabled,
    autosubmitReady: false,
    browserAvailable: null,
    reason: enabled ? 'unknown' : 'autosubmit_off',
  };
}

function resetAutosubmitCache() {
  cache = null;
  cacheAt = 0;
  inflight = null;
}

module.exports = { checkAutosubmitReady, getAutosubmitStatus, resetAutosubmitCache };
