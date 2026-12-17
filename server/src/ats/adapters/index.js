'use strict';
/**
 * One adapter per ATS behind a common interface:
 *   { atsType, canAutoSubmit, loadQuestions(ats), questionSource }
 * Greenhouse, Lever and Ashby can use the hosted form; Workday always
 * returns needs_click. New ATS types are added here, never by editing
 * the submitter's decision tree.
 */
const greenhouse = require('./greenhouse');
const lever = require('./lever');
const ashby = require('./ashby');
const workday = require('./workday');

const ADAPTERS = { greenhouse, lever, ashby, workday };

function adapterFor(atsType) {
  return ADAPTERS[String(atsType || '').toLowerCase()] || null;
}

function isAutoSubmittableType(atsType) {
  const adapter = adapterFor(atsType);
  return !!adapter && adapter.canAutoSubmit === true;
}

/**
 * Single question source per attempt: the adapter's source (Greenhouse
 * boards API, Lever/Ashby hosted HTML). The returned object records which
 * source was used so diagnostics can say so.
 */
async function loadQuestions(ats) {
  const adapter = adapterFor(ats && ats.atsType);
  if (!adapter) return { questions: [], unreadable: true, reason: 'unsupported_ats' };
  const loaded = await adapter.loadQuestions(ats);
  return { ...loaded, source: loaded.source || adapter.questionSource || 'unknown' };
}

module.exports = { adapterFor, isAutoSubmittableType, loadQuestions, ADAPTERS };
