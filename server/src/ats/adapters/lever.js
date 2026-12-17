'use strict';
/**
 * Lever adapter. Questions are parsed from the hosted application page
 * HTML. The live DOM is re-read immediately before filling and wins when
 * the two disagree on required fields.
 */
const { urlAllowed } = require('../robots');
const { parseLeverForm } = require('../forms');

async function fetchText(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'JobfindaAI/1.0 (+https://jobfinda.app; job application assistant)', Accept: 'text/html,application/json' },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

async function loadQuestions(ats) {
  if (!ats || !ats.applyUrl) return { questions: [], unreadable: true, reason: 'missing_apply_url' };
  try {
    if (!await urlAllowed(ats.applyUrl)) return { questions: [], unreadable: true, reason: 'robots' };
    const html = await fetchText(ats.applyUrl);
    const questions = parseLeverForm(html);
    if (!questions.length) return { questions: [], unreadable: true, reason: 'no_questions' };
    return { questions, unreadable: false, source: 'hosted_html' };
  } catch (err) {
    return { questions: [], unreadable: true, reason: err && err.message ? err.message : 'form unavailable' };
  }
}

module.exports = {
  atsType: 'lever',
  canAutoSubmit: true,
  loadQuestions,
  questionSource: 'hosted_html',
};
