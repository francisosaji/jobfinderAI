'use strict';
/**
 * ATS self-check — run at boot / deploy time, and by hand:
 *   node scripts/ats-selfcheck.js
 *
 * Launches headless Chromium, loads a small fixture application form, and
 * reports whether automatic submission can actually run on this server.
 * Exit 0 when ATS_AUTOSUBMIT=true and the browser is ready; exit 1
 * otherwise (with the reason in the JSON output). When ATS_AUTOSUBMIT is
 * off this is informational only — exit 0 — because needs_click is the
 * designed behaviour in that mode.
 *
 * Never touches a real employer form.
 */
const { autoSubmitEnabled, autosubmitReady, stagingVerified } = require('../src/ats/submit');
const { loadPlaywright, launchChromium, extractFormQuestions } = require('../src/ats/browser');

const FIXTURE_FORM = `
<form method="post" action="/apply">
  <label>First name <input name="first_name" required></label>
  <label>Last name <input name="last_name" required></label>
  <label>Email <input type="email" name="email" required></label>
  <label>Phone <input type="tel" name="phone"></label>
  <label>Resume <input type="file" name="resume" required></label>
  <label>Are you authorized to work in the US?
    <select name="work_authorization"><option>Yes</option><option>No</option></select>
  </label>
  <button type="submit">Submit application</button>
</form>`;

async function main() {
  const enabled = autoSubmitEnabled();
  const ready = await autosubmitReady();
  const result = {
    autosubmitEnabled: enabled,
    autosubmitReady: ready,
    stagingVerified: stagingVerified(),
    chromiumAvailable: false,
    fixtureQuestions: 0,
    fixtureReadable: false,
  };
  const pw = loadPlaywright();
  if (pw) {
    const browser = await launchChromium(pw);
    if (browser) {
      result.chromiumAvailable = true;
      try {
        const page = await browser.newPage();
        await page.setContent(FIXTURE_FORM);
        const questions = await page.evaluate(extractFormQuestions);
        result.fixtureQuestions = Array.isArray(questions) ? questions.length : 0;
        result.fixtureReadable = result.fixtureQuestions >= 5
          && questions.some((q) => q.type === 'file')
          && questions.some((q) => /first name/i.test(q.label));
        await page.close();
      } catch (err) {
        result.error = err && err.message ? err.message.slice(0, 200) : String(err);
      } finally {
        await browser.close().catch(() => {});
      }
    }
  }
  if (!ready) result.error = result.error || 'chromium_launch_failed';
  if (enabled && ready && !result.fixtureReadable) {
    result.error = 'fixture_form_unreadable';
  }
  console.log(JSON.stringify(result, null, 2));
  if (enabled && (!ready || !result.fixtureReadable)) {
    console.error('[ats-selfcheck] ATS_AUTOSUBMIT=true but the application browser is not ready. Automatic submissions will degrade to needs_click until Chromium launches and the fixture form reads.');
    process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(JSON.stringify({ autosubmitEnabled: autoSubmitEnabled(), autosubmitReady: false, error: err && err.message ? err.message : String(err) }));
  process.exit(1);
});
