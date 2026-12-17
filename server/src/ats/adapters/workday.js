'use strict';
/**
 * Workday adapter — always needs the applicant's click.
 *
 * Workday is never auto-submitted by design: its forms are multi-step,
 * often require an account, and are hostile to headless filling. Any
 * Workday posting returns the needs_click hold with a clear reason; the
 * packet and the apply link are saved and nothing is sent.
 */
async function loadQuestions() {
  return { questions: [], unreadable: true, reason: 'workday' };
}

module.exports = {
  atsType: 'workday',
  canAutoSubmit: false,
  loadQuestions,
  questionSource: 'none',
  needsClickReason: 'Ready — needs your click. Workday and other sites outside Greenhouse, Lever, and Ashby are not auto-submitted. Your packet and the apply link are saved. Nothing was sent, and no credits were charged.',
};
