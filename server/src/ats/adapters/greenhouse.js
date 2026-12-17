'use strict';
/**
 * Greenhouse adapter.
 * Questions come from the public boards API (read-only job data).
 * The application form mounts inside an iframe on the employer's own
 * posting page (Block is the reference case): only a frame tied to the
 * original posting — host boards/job-boards.greenhouse.io, token === gh_jid
 * — is ever trusted.
 */
const { urlAllowed } = require('../robots');
const { parseGreenhouseQuestions } = require('../forms');

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'JobfindaAI/1.0 (+https://jobfinda.app; job application assistant)', Accept: 'application/json' },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function loadQuestions(ats) {
  if (!ats || !ats.boardToken || !ats.atsJobId) return { questions: [], unreadable: true, reason: 'missing_board_token' };
  try {
    const data = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(ats.boardToken)}/jobs/${encodeURIComponent(ats.atsJobId)}?questions=true`);
    return { questions: parseGreenhouseQuestions(data), unreadable: false, source: 'boards_api' };
  } catch (err) {
    return { questions: [], unreadable: true, reason: err && err.message ? err.message : 'form unavailable' };
  }
}

// Block renders the posting first and mounts the Greenhouse form after Apply.
// Only trust a board frame tied to the job in the original posting.
async function blockForm(page, posting, allowed = urlAllowed) {
  const original = new URL(posting);
  const id = original.searchParams.get('gh_jid');
  if (!/^\d+$/.test(id || '') || !/^(www\.)?block\.xyz$/.test(original.hostname)) return page;
  const selector = 'input[type="file"], input#first_name, input[name="first_name"]';
  let opened = false;
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    const current = new URL(page.url());
    if (current.protocol !== 'https:' || !/^(www\.)?block\.xyz$/.test(current.hostname) ||
        current.pathname.replace(/\/$/, '') !== original.pathname.replace(/\/$/, '') ||
        (current.searchParams.has('gh_jid') && current.searchParams.get('gh_jid') !== id)) break;
    for (const frame of page.mainFrame().childFrames()) {
      const url = new URL(frame.url() || 'about:blank');
      if (url.protocol !== 'https:' || !/^(boards|job-boards)\.greenhouse\.io$/.test(url.host)) continue;
      const match = url.pathname === '/embed/job_app' ?
        url.searchParams.get('token') === id : url.pathname.endsWith('/jobs/' + id);
      if (!match || !await frame.locator(selector).count()) continue;
      const host = await frame.frameElement();
      if (!await host.isVisible()) continue;
      if (!await allowed(url.href) || frame.url() !== url.href) break;
      await host.scrollIntoViewIfNeeded({timeout: 2500});
      return frame;
    }
    if (await page.locator('input#first_name:visible, input[name="first_name"]:visible').count()) return page;
    if (!opened) {
      const apply = page.locator('a,button').filter({hasText:/^\s*apply(?: now)?\s*[→↗]?\s*$/i,visible:true}).first();
      if (await apply.count() && await apply.evaluate(el => !el.closest('form') && !el.form &&
          (!el.href || (new URL(el.href).origin === location.origin && new URL(el.href).pathname === location.pathname)))) {
        opened = true;
        await apply.click({timeout:2500});
      }
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Could not identify the Block application for this posting.');
}

/**
 * Re-verify the frame on a later tick: same host, same token, still
 * attached and visible. Greenhouse embeds mount asynchronously and can be
 * replaced; a frame that no longer matches must be re-discovered, never
 * trusted blindly.
 */
async function verifyFrame(page, posting) {
  try {
    const original = new URL(posting);
    const id = original.searchParams.get('gh_jid');
    if (!/^\d+$/.test(id || '')) return { ok: true, frame: page };
    for (const frame of page.mainFrame().childFrames()) {
      const url = new URL(frame.url() || 'about:blank');
      if (url.protocol !== 'https:' || !/^(boards|job-boards)\.greenhouse\.io$/.test(url.host)) continue;
      const match = url.pathname === '/embed/job_app'
        ? url.searchParams.get('token') === id : url.pathname.endsWith('/jobs/' + id);
      if (!match) continue;
      const host = await frame.frameElement();
      if (!await host.isVisible()) continue;
      return { ok: true, frame };
    }
    return { ok: false, reason: 'frame_gone' };
  } catch (err) {
    return { ok: false, reason: err && err.message ? err.message : 'frame_check_failed' };
  }
}

module.exports = {
  atsType: 'greenhouse',
  canAutoSubmit: true,
  loadQuestions,
  blockForm,
  verifyFrame,
  // The boards API is the single question source for planning; the live DOM
  // is re-read immediately before filling (see browser.submitHostedForm)
  // and wins when the two disagree on required fields.
  questionSource: 'boards_api',
};
