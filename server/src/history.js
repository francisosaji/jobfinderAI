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
