'use strict';

const eligible = `status IN ('draft','in_review','failed','cancelled','needs_click','needs_answers','needs_verification')
  AND submitted_at IS NULL AND credits_charged=0
  AND lower(coalesce(failure_reason,'')) NOT LIKE '%unconfirmed%'
  AND lower(coalesce(failure_reason,'')) NOT LIKE '%check for a receipt%'
  AND NOT EXISTS (SELECT 1 FROM submission_claims c WHERE c.user_id=applications.user_id AND c.job_id=applications.job_id)`;

function archive(db, userId, ids, archived) {
  return db.prepare(`UPDATE applications SET archived_at=CASE WHEN ? THEN datetime('now') END,
    history_activity=datetime('now') WHERE user_id=? AND id IN (SELECT value FROM json_each(?))
    AND (archived_at IS NULL)=? AND ${eligible}`)
    .run(Number(archived),userId,JSON.stringify(ids),Number(archived)).changes;
}

function expireDrafts(db,userId) {
  return db.prepare(`UPDATE applications SET archived_at=datetime('now')
    WHERE user_id=? AND archived_at IS NULL AND status IN ('draft','in_review')
    AND coalesce(stage,'Ready')='Ready' AND coalesce(failure_reason,'')=''
    AND coalesce(json_array_length(packet_json,'$.unknownQuestions'),0)=0
    AND datetime(coalesce(history_activity,created_at)) <= datetime('now','-7 days')
    AND ${eligible}`).run(userId).changes;
}
module.exports = {archive,expireDrafts};

// One posting, one History row. The same job can be re-scanned under a
// new jobs row (new id, same posting URL), and retries create new
// application rows, so the Dec 14 review saw the same employer twice.
// Dedupe by the normalized posting URL (falling back to title+company),
// keeping the newest row — which is also the row carrying the latest
// status, credits and receipt state.
function normalizePostingUrl(url) {
  if (!url) return '';
  try {
    const u = new URL(String(url).trim());
    // Tracking params do not make it a different posting.
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|gclid|fbclid|msclkid|_ga)/i.test(key)) u.searchParams.delete(key);
    }
    return `${u.protocol}//${u.hostname.toLowerCase()}${u.pathname.replace(/\/+$/, '')}${u.search}`.toLowerCase();
  } catch {
    return String(url).trim().toLowerCase().replace(/\/+$/, '');
  }
}

function dedupeHistoryRows(rows) {
  const seen = new Map();
  for (const row of rows || []) {
    const job = row.job || {};
    const url = normalizePostingUrl(job.url || row.job_url || row.url || '');
    const posting = url || `${String(job.title || row.job_title || '').trim().toLowerCase()} @ ${String(job.company || row.job_company || '').trim().toLowerCase()}`;
    // Admin history mixes users: the same posting for two people is two rows.
    const key = `${row.userId || row.user_id || ''}|${posting}`;
    const prev = seen.get(key);
    if (!prev) { seen.set(key, row); continue; }
    // Rows arrive newest-first; keep the first (newest) unless it is an
    // old draft and the later row is a confirmed submission for the same
    // posting — a submission is the record that matters.
    if (prev.status !== 'submitted' && row.status === 'submitted') seen.set(key, row);
  }
  return [...seen.values()];
}
module.exports.normalizePostingUrl = normalizePostingUrl;
module.exports.dedupeHistoryRows = dedupeHistoryRows;


// Only reopen attempts that stopped before submission. A missing receipt
// after a possible click needs reconciliation, even on older packets.
// needs_verification rows are always 'verify' — never reopen/retry.
function reviewState(row, supported) {
  if (!row) return null;
  if (row.status === 'needs_verification') return 'verify';
  if (row.status !== 'needs_click' || row.archived_at || row.submitted_at ||
      row.credits_charged || (row.stage && row.stage !== 'Ready')) return null;
  let packet;
  try { packet = JSON.parse(row.packet_json || '{}') || {}; } catch { return 'verify'; }
  const reason = row.failure_reason || '';
  const diag = packet.atsDiagnostics || {};
  if (packet.confirmation || diag.stage === 'confirmation' ||
      ['not_confirmed','confirmed','submit_failed'].includes(diag.reason) ||
      /unconfirmed|check for a receipt|could not be recorded|after the captcha/i.test(reason)) return 'verify';
  if (/The live step is no longer open|form had a step the agent could not complete/i.test(reason) && !['navigation_failed','form_timeout','submit_button_missing','unmapped_required'].includes(diag.reason)) return 'verify';
  if (!supported) return null;
  if (/The live step (was closed|expired after).*nothing was submitted|Direct submit is off|browser is not available on the server/i.test(reason) ||
      ['browser_unavailable','navigation_failed','form_timeout','submit_button_missing','unmapped_required'].includes(diag.reason)) return 'reopen';
  return null;
}
module.exports.reviewState = reviewState;
