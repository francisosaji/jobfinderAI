'use strict';
/**
 * Jobfinda AI — live bulk application runs.
 *
 * POST /applications/bulk starts a run and returns immediately; the run
 * then works through the selected jobs one at a time, in order, and the
 * client polls GET /applications/bulk/:runId so each job's step changes
 * on screen as the server works — the user watches it happen live.
 *
 * Steps per job (same as the single-job flow): Reading the posting ->
 * Tailoring your resume to this -> Writing your cover letter -> Filling
 * in your application fields -> Review your application packet ->
 * Submitting application -> Submitted / Needs your login / Failed.
 *
 * Rules kept: 5 credits per confirmed submission only, never apply to
 * the same job twice, exactly one email per submitted job (all in
 * submitApplication). Board jobs (apply_type 'board') run through the
 * packet steps, then end as needs_click with reason_code
 * 'board_login_required': packet prepared and saved, NO credits charged,
 * and the item is flagged prominently so the user notices it needs their
 * own board login. Skipped/failed jobs show their reason live, no charge.
 *
 * Steps are real telemetry (Phase 2): prepareApplicationAsync records
 * each stage as it actually completes, and the item's step/step_index
 * mirrors the latest recorded step. There is no timed step loop.
 */
const { getDb, uid, nowIso } = require('./db');
const { STEPS, prepareApplicationAsync, submitApplication, getApplication } = require('./apply');
const { assertEmailVerified } = require('./auth');
const { serializeJob } = require('./jobs');
const { requireAnswers, isAnswerableQuestion, saveAnswers } = require('./ats/answers');
const { setPendingAts, clearPendingAts } = require('./agent');
const live = require('./ats/live');

const { listAttempts } = require('./attempts');

const LIVE_STEPS = [...STEPS, 'Submitting application'];
const BOARD_LABELS = { linkedin: 'LinkedIn', indeed: 'Indeed', ziprecruiter: 'ZipRecruiter', glassdoor: 'Glassdoor', monster: 'Monster', simplyhired: 'SimplyHired', snagajob: 'Snagajob', careerbuilder: 'CareerBuilder', dice: 'Dice', usajobs: 'USAJOBS', company: 'Company pages' };
const boardLabel = (s) => BOARD_LABELS[String(s || '').toLowerCase()] || String(s || 'the board');

/** Item statuses that count as finished for the run header. */
const DONE_ITEM_STATUSES = ['submitted', 'needs_click', 'needs_answers', 'needs_verification', 'failed', 'skipped'];
const resumingApplications = new Set();

function serializeRun(row) {
  if (!row) return null;
  return {
    id: row.id, userId: row.user_id, status: row.status,
    phase: row.phase || (row.status === 'done' ? 'done' : 'running'),
    total: row.total, done: row.done, creditsCharged: row.credits_charged,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function publicQuestion(q) {
  return {
    key: q.key,
    label: q.label,
    prompt: q.prompt || '',
    type: q.type || 'text',
    options: (q.options || []).map((o) => ({ label: o.label, value: o.value })),
  };
}

function questionsForItem(row) {
  if (!row || row.status !== 'needs_answers' || row.application_status !== 'needs_answers') return [];
  let packet = {};
  try { packet = JSON.parse(row.packet_json || '{}'); } catch { packet = {}; }
  return (packet.unknownQuestions || []).filter(isAnswerableQuestion).map(publicQuestion);
}

function packetOf(row) {
  try { return JSON.parse((row && row.packet_json) || '{}'); } catch { return {}; }
}

function serializeItem(row) {
  if (!row) return null;
  const packet = packetOf(row);
  return {
    id: row.id, runId: row.run_id, jobId: row.job_id,
    applicationId: row.application_id || null,
    job: row.job_title ? { title: row.job_title, company: row.job_company, source: row.job_source, url: row.job_url, applyType: row.job_apply_type } : null,
    step: row.step, stepIndex: row.step_index,
    status: row.status, reason: row.reason,
    creditsCharged: row.credits_charged,
    browserAvailable: !!packet.job?.canAutoSubmit && require('./ats/submit').autoSubmitEnabled(),
    coverLetter: row.cover_letter || null,
    questions: questionsForItem(row),
    fields: packet.fields || null,
    resumeId: packet.resumeId || null,
    liveKind: packet.liveKind || (row.status === 'needs_captcha' ? 'captcha' : null),
    applyUrl: packet.applyUrl || null,
    // Phase 2: the gate that stopped this item, from the application's
    // machine-readable reason_code (never a substring of the reason).
    reasonCode: row.application_reason_code || (packet.atsDiagnostics && packet.atsDiagnostics.reason) || null,
    diagnostics: packet.atsDiagnostics || null,
    confirmation: packet.confirmation || null,
    hasConfirmation: !!(packet.confirmation),
    attempts: row.application_id ? listAttempts(row.application_id) : [],
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function getRun(userId, runId) {
  const d = getDb();
  const row = d.prepare('SELECT * FROM bulk_runs WHERE id=? AND user_id=?').get(runId, userId);
  if (!row) return null;
  const items = d.prepare(
    `SELECT i.*, j.title AS job_title, j.company AS job_company, j.source AS job_source,
            j.url AS job_url, j.apply_type AS job_apply_type, a.cover_letter,
            a.id AS application_id, a.status AS application_status, a.reason_code AS application_reason_code,
            a.failure_reason AS application_failure_reason, a.packet_json
     FROM bulk_run_items i
     LEFT JOIN jobs j ON j.id = i.job_id
     LEFT JOIN applications a ON a.job_id = i.job_id AND a.user_id = ?
     WHERE i.run_id=? ORDER BY i.position ASC`).all(userId, runId);
  return { run: serializeRun(row), items: items.map(serializeItem) };
}

function activeRunFor(userId) {
  const row = getDb().prepare(
    `SELECT * FROM bulk_runs WHERE user_id=? AND status IN ('running','queued') AND COALESCE(phase,'') != 'awaiting_approval' ORDER BY created_at DESC LIMIT 1`).get(userId);
  return row ? serializeRun(row) : null;
}

function updateItem(itemId, patch) {
  const d = getDb();
  const sets = [];
  const vals = [];
  for (const [k, v] of Object.entries(patch)) { sets.push(`${k}=?`); vals.push(v); }
  sets.push('updated_at=?'); vals.push(nowIso());
  d.prepare(`UPDATE bulk_run_items SET ${sets.join(', ')} WHERE id=?`).run(...vals, itemId);
  return d.prepare('SELECT * FROM bulk_run_items WHERE id=?').get(itemId);
}

function bumpRun(runId) {
  const d = getDb();
  d.prepare(`UPDATE bulk_runs SET done = (SELECT COUNT(*) FROM bulk_run_items WHERE run_id=? AND status IN ('submitted','needs_click','needs_answers','needs_verification','failed','skipped')), updated_at=? WHERE id=?`)
    .run(runId, nowIso(), runId);
}

function startBulkRun(userId, jobIds) {
  const d = getDb();
  const existing = activeRunFor(userId);
  if (existing) return { run: existing, alreadyRunning: true };
  const runId = uid('run_');
  d.prepare(`INSERT INTO bulk_runs (id, user_id, status, total, done) VALUES (?,?, 'running', ?, 0)`)
    .run(runId, userId, jobIds.length);
  jobIds.forEach((jobId, i) => {
    d.prepare(`INSERT INTO bulk_run_items (id, run_id, job_id, position, step, step_index, status)
               VALUES (?,?,?,?, '', -1, 'queued')`).run(uid('item_'), runId, jobId, i);
  });
  // Fire and forget — the request returns immediately with the run id;
  // the client polls for progress. Errors inside are recorded per item.
  processBulkRun(runId, userId).catch(() => {});
  return { run: serializeRun(d.prepare('SELECT * FROM bulk_runs WHERE id=?').get(runId)), alreadyRunning: false };
}

const WAITING = 'Waiting for your approval before anything is submitted.';

async function processBulkRun(runId, userId, { submit = false, reviewFirst = false } = {}) {
  const d = getDb();
  const items = d.prepare('SELECT * FROM bulk_run_items WHERE run_id=? ORDER BY position ASC').all(runId);
  for (const item of items) {
    const runNow = d.prepare('SELECT phase FROM bulk_runs WHERE id=?').get(runId);
    if (runNow && runNow.phase === 'cancelled') return;
    if (DONE_ITEM_STATUSES.includes(item.status)) continue;
    const job = d.prepare('SELECT * FROM jobs WHERE id=?').get(item.job_id);
    if (['needs_captcha', 'needs_live'].includes(item.status)) {
      const held = getApplication(userId, item.job_id);
      if (held && submit) {
        await finishLiveIfHeld(userId, item, job, {
          needsLive: true,
          needsCaptcha: item.status === 'needs_captcha',
          application: { id: held.id },
          explanation: item.reason,
        });
      }
      const after = d.prepare('SELECT phase FROM bulk_runs WHERE id=?').get(runId);
      if (after && after.phase === 'cancelled') return;
      continue;
    }
    if (!job) {
      updateItem(item.id, { status: 'failed', step: '', step_index: -1, reason: 'Job not found.' });
      bumpRun(runId);
      continue;
    }
    const existing = getApplication(userId, item.job_id);
    if (existing && existing.status === 'submitted') {
      updateItem(item.id, { status: 'skipped', step: '', step_index: -1, reason: 'Already applied to this job — no charge.' });
      bumpRun(runId);
      continue;
    }
    if (existing && existing.status === 'needs_verification') {
      updateItem(item.id, { status: 'needs_verification', step: 'Submitting application', step_index: STEPS.length, reason: 'Check with the employer before retrying — a click may already have submitted this application.' });
      bumpRun(runId);
      continue;
    }
    try {
      if (!submit) {
        // Real step telemetry: prepareApplicationAsync records each
        // stage as it actually completes, and the item mirrors the
        // latest recorded step. No timed loop — steps never check off
        // before the work happens.
        updateItem(item.id, { status: 'working', step: LIVE_STEPS[0], step_index: 0, reason: '' });
        const prepared = await prepareApplicationAsync(userId, item.job_id, 'bulk');
        void prepared;
        updateItem(item.id, {
          status: 'working', step: 'Review your application packet', step_index: STEPS.length - 1, reason: WAITING,
        });
        continue;
      }
      if (item.reason !== WAITING && item.step !== 'Review your application packet') {
        await prepareApplicationAsync(userId, item.job_id, 'bulk');
      }
      updateItem(item.id, { step: reviewFirst ? 'Opening browser for review' : 'Submitting application', step_index: STEPS.length, status: 'working', reason: '' });
      if (d.prepare('SELECT phase FROM bulk_runs WHERE id=?').get(runId)?.phase === 'cancelled') return;
      const result = await submitApplication(userId, item.job_id, { reviewFirst });
      await finishLiveIfHeld(userId, item, job, result);
      const runRow = d.prepare('SELECT status, phase FROM bulk_runs WHERE id=?').get(runId);
      if (runRow && runRow.phase === 'cancelled') return;
    } catch (err) {
      const msg = err && err.message ? err.message : 'Application failed.';
      const already = /already applied/i.test(msg);
      updateItem(item.id, {
        status: already ? 'skipped' : 'failed',
        step: 'Submitting application', step_index: STEPS.length,
        reason: already ? 'Already applied to this job — no charge.' : msg,
      });
    }
    bumpRun(runId);
  }
  if (!submit) {
    d.prepare(`UPDATE bulk_runs SET phase='awaiting_approval', updated_at=? WHERE id=?`).run(nowIso(), runId);
    return;
  }
  const charged = d.prepare(`SELECT COALESCE(SUM(credits_charged),0) AS c FROM bulk_run_items WHERE run_id=?`).get(runId).c;
  d.prepare(`UPDATE bulk_runs SET status='done', phase='done', credits_charged=?, updated_at=? WHERE id=?`).run(charged, nowIso(), runId);
}

async function approveBulkRun(userId, runId, { reviewFirst = false, background = false } = {}) {
  const found = getRun(userId, runId);
  if (!found) throw Object.assign(new Error('application run not found'), { status: 404 });
  if (found.run.status === 'done') return found;
  assertEmailVerified(userId, 'apply');
  if (reviewFirst && (found.items.length !== 1 || !found.items[0].browserAvailable)) {
    throw Object.assign(new Error('Choose one supported employer form for browser review.'), { status: 409 });
  }
  const claim = getDb().prepare("UPDATE bulk_runs SET phase='running' WHERE id=? AND user_id=? AND phase='awaiting_approval' AND status='running'").run(runId, userId);
  if (!claim.changes) throw Object.assign(new Error('This run is no longer waiting for approval.'), { status: 409 });
  const processing = processBulkRun(runId, userId, { submit: true, reviewFirst });
  // The HTTP caller polls by run id. Internal callers can still await completion.
  if (reviewFirst || background) {
    processing.catch(() => {
      const db = getDb();
      db.prepare("UPDATE bulk_run_items SET status='failed', reason=? WHERE run_id=? AND status IN ('working','queued')").run('Browser session interrupted. Check Job History before retrying.', runId);
      bumpRun(runId);
      markRunDone(runId);
    });
  } else await processing;
  return getRun(userId, runId);
}

function syncPending(userId, jobId, result) {
  if (result && result.needsAnswers) {
    setPendingAts(userId, (result.questions || []).filter(isAnswerableQuestion).map((q) => ({
      key: q.key, label: q.label, prompt: q.prompt, jobId,
    })));
  } else {
    clearPendingAts(userId, jobId);
  }
}

async function finishLiveIfHeld(userId, item, job, result) {
  if (!result || !result.needsLive || !result.application) {
    if (item && job) recordSubmitResult(userId, item, job, result);
    else if (result) syncPending(userId, (job && job.id) || (result.application && result.application.jobId), result);
    return result;
  }
  if (!item) {
    syncPending(userId, job && job.id, result);
    return result;
  }
  const d = getDb();
  updateItem(item.id, {
    status: result.needsCaptcha ? 'needs_captcha' : 'needs_live',
    step: 'Submitting application',
    step_index: STEPS.length,
    credits_charged: 0,
    reason: result.explanation || '',
  });
  d.prepare(`UPDATE bulk_runs SET status='running', phase='needs_live', updated_at=? WHERE id=? AND status!='done'`).run(nowIso(), item.run_id);
  const finished = await live.waitFor(result.application.id);
  if (finished && finished.confirmed) {
    updateItem(item.id, {
      status: 'submitted', step: 'Submitting application', step_index: STEPS.length, credits_charged: 5, reason: '',
    });
    clearPendingAts(userId, item.job_id);
    return { ...result, needsLive: false };
  }
  const runRow = d.prepare('SELECT status, phase FROM bulk_runs WHERE id=?').get(item.run_id);
  if (runRow && (runRow.phase === 'cancelled' || runRow.status === 'done')) return finished;
  recordSubmitResult(userId, item, job, {
    needsClick: true,
    needsVerification: !!(finished && finished.needsVerification),
    explanation: (finished && finished.reason) || result.explanation,
  });
  return finished;
}

function recordSubmitResult(userId, item, job, result) {
  // One status per outcome — no collapsing distinct holds into one
  // bucket, and never a substring of the reason. Board-login need is
  // needs_click + reason_code='board_login_required' on the application.
  if (result.needsAnswers) {
    updateItem(item.id, {
      status: 'needs_answers', step: 'Submitting application', step_index: STEPS.length,
      credits_charged: 0,
      reason: result.explanation || 'More answers are needed before this can be submitted. Nothing was sent, and no credits were charged.',
    });
  } else if (result.needsVerification) {
    updateItem(item.id, {
      status: 'needs_verification', step: 'Submitting application', step_index: STEPS.length,
      credits_charged: 0,
      reason: result.explanation || 'A click may have submitted this application, but no receipt was seen. Check with the employer before retrying — no credits were charged.',
    });
  } else if (result.needsClick || result.needsAccount) {
    updateItem(item.id, {
      status: 'needs_click', step: 'Submitting application', step_index: STEPS.length,
      credits_charged: 0,
      reason: result.explanation || `Your application is ready. Open it on ${boardLabel(job.source)} and submit it yourself. Nothing was sent, and no credits were charged.`,
    });
  } else {
    updateItem(item.id, {
      status: 'submitted', step: 'Submitting application', step_index: STEPS.length,
      credits_charged: 5, reason: '',
    });
  }
  syncPending(userId, item.job_id, result);
}

function markRunDone(runId) {
  const d = getDb();
  const open = d.prepare(`SELECT COUNT(*) AS n FROM bulk_run_items WHERE run_id=? AND status IN ('queued','working')`).get(runId).n;
  if (open) return;
  const charged = d.prepare(`SELECT COALESCE(SUM(credits_charged),0) AS c FROM bulk_run_items WHERE run_id=?`).get(runId).c;
  d.prepare(`UPDATE bulk_runs SET status='done', phase='done', credits_charged=?, updated_at=? WHERE id=?`).run(charged, nowIso(), runId);
}

function latestRunItem(userId, jobId) {
  return getDb().prepare(
    `SELECT i.* FROM bulk_run_items i
     JOIN bulk_runs r ON r.id = i.run_id
     WHERE r.user_id=? AND i.job_id=?
     ORDER BY i.updated_at DESC LIMIT 1`
  ).get(userId, jobId);
}

async function completeAnsweredApplication(userId, row) {
  await prepareApplicationAsync(userId, row.job_id, row.origin || 'manual');
  return submitApplication(userId, row.job_id);
}

async function runResume(userId, row, item) {
  const d = getDb();
  const job = d.prepare('SELECT * FROM jobs WHERE id=?').get(row.job_id);
  try {
    if (item) {
      updateItem(item.id, { step: 'Submitting application', step_index: STEPS.length, status: 'working', reason: '' });
    }
    const result = await completeAnsweredApplication(userId, row);
    await finishLiveIfHeld(userId, item, job, result);
    if (item) {
      bumpRun(item.run_id);
      markRunDone(item.run_id);
    }
    return result;
  } catch (err) {
    if (item) {
      const msg = err && err.message ? err.message : 'Application failed.';
      const already = /already applied/i.test(msg);
      updateItem(item.id, {
        status: already ? 'skipped' : 'failed',
        step: 'Submitting application', step_index: STEPS.length,
        reason: already ? 'Already applied to this job — no charge.' : msg,
      });
      bumpRun(item.run_id);
      markRunDone(item.run_id);
      return null;
    }
    throw err;
  }
}

/**
 * Save the applicant's answers and continue the same application:
 * prepare again, then the approved submit. Credits stay on the submit rules.
 * A Jobs-page run is marked running immediately so the progress card can poll.
 */
async function resumeFromAnswers(userId, applicationId, answers) {
  const d = getDb();
  const row = d.prepare('SELECT * FROM applications WHERE id=? AND user_id=?').get(applicationId, userId);
  if (!row) throw Object.assign(new Error('application not found'), { status: 404 });
  if (row.status === 'submitted') throw Object.assign(new Error('already applied to this job'), { status: 409 });
  if (row.status === 'needs_verification') throw Object.assign(new Error('Check with the employer first — a click may already have submitted this application.'), { status: 409 });
  if (resumingApplications.has(row.id)) {
    throw Object.assign(new Error('application is already resuming'), { status: 409 });
  }
  let packet = {};
  try { packet = JSON.parse(row.packet_json || '{}'); } catch { packet = {}; }
  const entries = requireAnswers(packet.unknownQuestions, answers);
  saveAnswers(userId, entries, row.job_id);
  resumingApplications.add(row.id);
  const item = latestRunItem(userId, row.job_id);
  if (item && item.status !== 'submitted') {
    d.prepare(`UPDATE bulk_runs SET status='running', phase='running', updated_at=? WHERE id=?`).run(nowIso(), item.run_id);
    updateItem(item.id, { status: 'working', step: LIVE_STEPS[0], step_index: 0, reason: '', credits_charged: 0 });
    runResume(userId, row, item).finally(() => resumingApplications.delete(row.id)).catch(() => {});
    return getRun(userId, item.run_id);
  }
  try {
    return await runResume(userId, row, null);
  } finally {
    resumingApplications.delete(row.id);
  }
}

function cancelBulkRun(userId, runId) {
  const d = getDb();
  const found = getRun(userId, runId);
  if (!found) throw Object.assign(new Error('application run not found'), { status: 404 });
  if (found.run.status === 'done') return found;
  live.cancelForUser(userId).catch(() => {});
  d.prepare(`UPDATE bulk_run_items SET status='skipped', reason=?, updated_at=? WHERE run_id=? AND status IN ('working','queued','needs_captcha','needs_live')`)
    .run('Cancelled before submit — nothing was sent.', nowIso(), runId);
  d.prepare(`UPDATE bulk_runs SET status='done', phase='cancelled', updated_at=? WHERE id=?`).run(nowIso(), runId);
  return getRun(userId, runId);
}

function recoverInterruptedRuns() {
  const d = getDb();
  // Expired submission claims are swept here and every 5 minutes
  // (index.js): a crash must never leave a user locked out of applying.
  try { require('./apply').cleanupExpiredClaims(); } catch { /* table may predate the migration */ }
  const reason = live.handoffReason('lost');
  // A live session that died mid-flight may already have clicked
  // Submit: reconcile as needs_verification, never a silent retry.
  d.prepare(`UPDATE applications SET status='needs_verification', reason_code='not_confirmed', failure_reason=? WHERE status IN ('needs_captcha','needs_live')`).run(reason);
  const runs = d.prepare(`SELECT * FROM bulk_runs WHERE status IN ('running','queued')`).all();
  for (const run of runs) {
    if (run.phase === 'awaiting_approval') continue;
    d.prepare(`UPDATE bulk_run_items SET status='needs_verification', reason=?, updated_at=? WHERE run_id=? AND status IN ('needs_captcha','needs_live')`).run(reason, nowIso(), run.id);
    d.prepare(`UPDATE bulk_run_items SET status='skipped', reason=?, updated_at=? WHERE run_id=? AND status IN ('working','queued')`).run('The server restarted before this step finished. Nothing was submitted and no credits were charged.', nowIso(), run.id);
    const charged = d.prepare(`SELECT COALESCE(SUM(credits_charged),0) AS c FROM bulk_run_items WHERE run_id=?`).get(run.id).c;
    const done = d.prepare(`SELECT COUNT(*) AS n FROM bulk_run_items WHERE run_id=? AND status IN ('submitted','needs_click','needs_answers','needs_verification','failed','skipped')`).get(run.id).n;
    d.prepare(`UPDATE bulk_runs SET status='done', phase='done', done=?, credits_charged=?, updated_at=? WHERE id=?`).run(done, charged, nowIso(), run.id);
  }
}

module.exports = {
  LIVE_STEPS, startBulkRun, getRun, activeRunFor, approveBulkRun, cancelBulkRun, resumeFromAnswers, recoverInterruptedRuns, serializeJob,
};
