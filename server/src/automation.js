'use strict';
/**
 * Jobfinda AI — automation / scheduling.
 * Dashboard Automation tab: days, time/timezone, applications per day,
 * saved search or profile preferences, max credits per day, minimum match,
 * pause / resume / cancel, run-now.
 * A 15-minute checker prepares scheduled applications within caps,
 * respecting dealbreakers and credits. Never applies to the same job twice.
 */
const { getDb, uid, nowIso } = require('./db');
const { scanJobs } = require('./jobs');
const { prepareApplicationAsync, submitApplication } = require('./apply');
const { COST_PER_APPLICATION } = require('./credits');

function serializeAutomation(row) {
  if (!row) return null;
  return {
    id: row.id, userId: row.user_id, name: row.name,
    days: JSON.parse(row.days || '[]'), timeOfDay: row.time_of_day, timezone: row.timezone,
    applicationsPerDay: row.applications_per_day, maxCreditsPerDay: row.max_credits_per_day,
    minMatch: row.min_match, savedSearch: JSON.parse(row.saved_search_json || '{}'),
    status: row.status, lastRunAt: row.last_run_at, nextRunAt: row.next_run_at,
    createdAt: row.created_at,
  };
}

function createAutomation(userId, data) {
  const d = getDb();
  const id = uid('auto_');
  d.prepare(`INSERT INTO automations (id, user_id, name, days, time_of_day, timezone,
    applications_per_day, max_credits_per_day, min_match, saved_search_json)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
    id, userId, data.name || 'Daily applications',
    JSON.stringify(data.days || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']),
    data.timeOfDay || '09:00', data.timezone || 'America/New_York',
    Math.min(10, Math.max(1, data.applicationsPerDay != null ? Number(data.applicationsPerDay) : 3)),
    data.maxCreditsPerDay != null ? Number(data.maxCreditsPerDay) : 15,
    data.minMatch != null ? Number(data.minMatch) : 60,
    JSON.stringify(data.savedSearch || {}));
  return serializeAutomation(d.prepare('SELECT * FROM automations WHERE id=?').get(id));
}

function updateAutomation(userId, id, data) {
  const d = getDb();
  const row = d.prepare('SELECT * FROM automations WHERE id=? AND user_id=?').get(id, userId);
  if (!row) throw Object.assign(new Error('automation not found'), { status: 404 });
  const fields = [];
  const args = [];
  const map = { name: 'name', timeOfDay: 'time_of_day', timezone: 'timezone', applicationsPerDay: 'applications_per_day', maxCreditsPerDay: 'max_credits_per_day', minMatch: 'min_match' };
  for (const [k, col] of Object.entries(map)) if (data[k] !== undefined) { fields.push(`${col}=?`); args.push(data[k]); }
  if (data.days !== undefined) { fields.push('days=?'); args.push(JSON.stringify(data.days)); }
  if (data.savedSearch !== undefined) { fields.push('saved_search_json=?'); args.push(JSON.stringify(data.savedSearch)); }
  if (data.status !== undefined) {
    if (!['active', 'paused', 'cancelled'].includes(data.status)) throw Object.assign(new Error('invalid status'), { status: 400 });
    fields.push('status=?'); args.push(data.status);
  }
  if (!fields.length) return serializeAutomation(row);
  fields.push('updated_at=?'); args.push(nowIso());
  d.prepare(`UPDATE automations SET ${fields.join(', ')} WHERE id=?`).run(...args, id);
  return serializeAutomation(d.prepare('SELECT * FROM automations WHERE id=?').get(id));
}

function listAutomations(userId) {
  return getDb().prepare('SELECT * FROM automations WHERE user_id=? ORDER BY created_at DESC').all(userId).map(serializeAutomation);
}

/**
 * Run one automation once, within caps. Returns a summary.
 * Skips jobs already applied to, jobs below min match, and stops when the
 * daily credit cap or the user's balance (< 5 credits) is hit.
 */
async function runAutomation(automationInput) {
  // Accept either a DB row (snake_case) or a serialized object (camelCase).
  const a = automationInput.user_id ? automationInput : {
    id: automationInput.id, user_id: automationInput.userId,
    applications_per_day: automationInput.applicationsPerDay,
    max_credits_per_day: automationInput.maxCreditsPerDay,
    min_match: automationInput.minMatch,
    saved_search_json: JSON.stringify(automationInput.savedSearch || {}),
  };
  const automation = a;
  const d = getDb();
  const user = d.prepare('SELECT * FROM users WHERE id=?').get(automation.user_id);
  if (!user || user.status !== 'active') return { id: automation.id, skipped: 'user unavailable' };
  if (!user.email_verified_at) return { id: automation.id, applied: 0, needsAccount: 0, skipped: 0, maxApps: 0, skippedReason: 'email not verified' };
  const profile = d.prepare('SELECT * FROM profiles WHERE user_id=? ORDER BY updated_at DESC LIMIT 1').get(user.id);
  const search = JSON.parse(automation.saved_search_json || '{}');
  const jobs = await scanJobs({
    query: search.query || profile?.role_title || '',
    location: search.location || profile?.location || '',
    workType: search.workType || profile?.work_type || 'any',
    minMatch: automation.min_match,
  }, {
    roleTitle: profile?.role_title, location: profile?.location, workType: profile?.work_type,
    dealbreakers: JSON.parse(profile?.dealbreakers || '[]'),
    mustHaves: JSON.parse(profile?.must_haves || '[]'),
    salaryMin: profile?.salary_min, salaryMax: profile?.salary_max,
  });
  const maxApps = Math.min(automation.applications_per_day, Math.floor(automation.max_credits_per_day / COST_PER_APPLICATION));
  let applied = 0, needsAccount = 0, skipped = 0;
  for (const job of jobs) {
    if (applied >= maxApps) break;
    if (d.prepare('SELECT * FROM users WHERE id=?').get(user.id).credits < COST_PER_APPLICATION) break;
    const already = d.prepare('SELECT id FROM applications WHERE user_id=? AND job_id=?').get(user.id, job.id);
    if (already) { skipped++; continue; }
    try {
      await prepareApplicationAsync(user.id, job.id, 'scheduled');
      const result = await submitApplication(user.id, job.id);
      if (result.needsAccount || result.needsClick || result.needsAnswers) needsAccount++;
      else applied++;
    } catch (err) {
      if (err.status === 409) skipped++;
      else skipped++;
    }
  }
  d.prepare('UPDATE automations SET last_run_at=?, updated_at=? WHERE id=?').run(nowIso(), nowIso(), automation.id);
  return { id: automation.id, applied, needsAccount, skipped, maxApps };
}

/** 15-minute checker: run every due, active automation. Intended to be called on a 15-min interval (cron / setInterval in index.js). */
async function runDueAutomations() {
  const d = getDb();
  const now = new Date();
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const today = dayNames[now.getDay()];
  const rows = d.prepare("SELECT * FROM automations WHERE status='active'").all();
  const results = [];
  for (const row of rows) {
    const a = serializeAutomation(row);
    const days = a.days || [];
    if (days.length && !days.includes(today)) continue;
    // Due if never run, or last run was on an earlier calendar day.
    const last = a.lastRunAt ? new Date(a.lastRunAt) : null;
    if (last && last.toDateString() === now.toDateString()) continue;
    results.push(await runAutomation(a));
  }
  return results;
}

module.exports = { createAutomation, updateAutomation, listAutomations, runAutomation, runDueAutomations, serializeAutomation };
