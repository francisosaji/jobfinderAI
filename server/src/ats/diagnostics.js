'use strict';
/**
 * Short, non-sensitive notes for an ATS auto-submit attempt.
 * Logs and the packet diagnostics never include answers, resumes, or secrets.
 */

function trimAtsError(error) {
  let s = '';
  if (error instanceof Error) s = error.message || '';
  else if (typeof error === 'string') s = error;
  else if (error && error.message) s = String(error.message);
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted]');
  s = s.replace(/\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/g, '[redacted]');
  s = s.replace(/\/home\/[^/\s]+/g, '/home/[redacted]');
  s = s.replace(/\/Users\/[^/\s]+/g, '/Users/[redacted]');
  if (s.length > 200) s = s.slice(0, 200);
  return s;
}

function countFields(counts) {
  const src = counts || {};
  const out = {};
  for (const key of ['questions', 'requiredUnmapped', 'status']) {
    if (src[key] == null || src[key] === '') continue;
    const n = Number(src[key]);
    if (!Number.isNaN(n)) out[key] = n;
  }
  return out;
}

function makeAtsDiagnostics({ stage, reason, counts, error } = {}) {
  const out = {
    stage: String(stage || 'unknown'),
    reason: String(reason || 'unknown'),
    counts: countFields(counts),
  };
  const trimmed = trimAtsError(error);
  if (trimmed) out.error = trimmed;
  return out;
}

function diagnosticsFromBrowserResult(browserResult) {
  if (browserResult && browserResult.diagnostics && browserResult.diagnostics.stage) {
    return browserResult.diagnostics;
  }
  if (!browserResult || browserResult.browserUnavailable) {
    return makeAtsDiagnostics({
      stage: 'browser_launch',
      reason: 'browser_unavailable',
      error: browserResult && browserResult.error,
    });
  }
  if (browserResult.captcha) return makeAtsDiagnostics({ stage: 'captcha', reason: 'captcha' });
  if (browserResult.loginWall) return makeAtsDiagnostics({ stage: 'submit', reason: 'login_wall' });
  if (browserResult.robotsBlocked) return makeAtsDiagnostics({ stage: 'robots', reason: 'robots_blocked' });
  if (browserResult.ok && browserResult.confirmed) {
    return makeAtsDiagnostics({ stage: 'confirmation', reason: 'confirmed' });
  }
  const unmapped = browserResult.unknownLabels && browserResult.unknownLabels.length;
  if (unmapped) {
    return makeAtsDiagnostics({
      stage: 'mapping',
      reason: 'unmapped_required',
      counts: { requiredUnmapped: browserResult.unknownLabels.length },
    });
  }
  return makeAtsDiagnostics({
    stage: 'submit',
    reason: 'unrecognized',
    error: browserResult && browserResult.error,
  });
}

function logAts(level, info) {
  const src = info || {};
  const bits = [
    '[ats]',
    `application=${src.applicationId || '-'}`,
    `ats=${src.atsType || '-'}`,
    `stage=${src.stage || '-'}`,
  ];
  if (src.result) bits.push(`result=${String(src.result).replace(/\s+/g, '_')}`);
  if (src.reason && /^[a-z0-9_]+$/i.test(src.reason)) bits.push(`reason=${src.reason}`);
  const counts = countFields(src.counts);
  for (const key of ['questions', 'requiredUnmapped', 'status']) {
    if (counts[key] != null) bits.push(`${key}=${counts[key]}`);
  }
  const error = trimAtsError(src.error);
  if (error) bits.push(`error=${error}`);
  const line = bits.join(' ');
  if (level === 'error') console.error(line);
  else console.log(line);
}

module.exports = {
  trimAtsError, makeAtsDiagnostics, diagnosticsFromBrowserResult, logAts,
};
