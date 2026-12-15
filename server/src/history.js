'use strict';

const eligible = `status IN ('draft','in_review','failed','cancelled','needs_click','needs_account')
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
