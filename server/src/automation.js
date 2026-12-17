'use strict';
/**
 * Jobfinda AI — automation / scheduling.
 * Dashboard Automation tab: days, time/timezone, applications per day,
 * saved search or profile preferences, max credits per day, minimum match,
 * pause / resume / cancel, run-now.
 * A one-minute checker prepares scheduled applications within caps,
 * respecting dealbreakers and credits. Never applies to the same job twice.
 */
const { getDb, uid, nowIso } = require('./db');
const { scanJobs, listingConflict } = require('./jobs');
const { prepareApplicationAsync, submitApplication } = require('./apply');
const { COST_PER_APPLICATION } = require('./credits');

let scanJobsImpl = scanJobs;
/** Test seam: replace the board scan with a stub. Pass null to restore. */
function setScanJobsForTests(fn) {
  scanJobsImpl = typeof fn === 'function' ? fn : scanJobs;
}

function serializeAutomation(row) {
  if (!row) return null;
  return {
    mode: row.mode, lastSummary: JSON.parse(row.last_summary || 'null'),
    id: row.id, userId: row.user_id, name: row.name,
    days: JSON.parse(row.days || '[]'), timeOfDay: row.time_of_day, timezone: row.timezone,
    applicationsPerDay: row.applications_per_day, maxCreditsPerDay: row.max_credits_per_day,
    minMatch: row.min_match, savedSearch: JSON.parse(row.saved_search_json || '{}'),
    status: row.status, lastRunAt: row.last_run_at, nextRunAt: row.next_run_at,
    createdAt: row.created_at,
  };
}

const { z } = require('zod');
const settings = z.object({
  days: z.array(z.enum(['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])).min(1).max(7),
  timeOfDay: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  timezone: z.string().refine(tz => { try { new Intl.DateTimeFormat('en', {timeZone:tz}); return true; } catch { return false; } }),
  applicationsPerDay: z.number().int().min(1).max(20),
  maxCreditsPerDay: z.number().int().min(5).max(100),
  minMatch: z.number().int().min(0).max(100),
  savedSearch: z.object({ query: z.string().trim().max(250).optional() }).strict(),
  name: z.string().max(100), mode: z.enum(['review','smart','auto']),
  status: z.enum(['active','paused','cancelled']),
}).partial();
function validate(data) {
  const parsed = settings.safeParse(data);
  if (!parsed.success) throw Object.assign(new Error('Check days, local time, timezone, search and daily limits.'), {status:400});
  return parsed.data;
}

function createAutomation(userId, data) {
  data = validate(data);
  const d = getDb();
  const id = uid('auto_');
  d.prepare(`INSERT INTO automations (id, user_id, name, days, time_of_day, timezone,
    applications_per_day, max_credits_per_day, min_match, saved_search_json, mode)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, userId, data.name || 'Daily applications',
    JSON.stringify(data.days || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']),
    data.timeOfDay || '09:00', data.timezone || 'America/New_York',
    Math.min(20, Math.max(1, data.applicationsPerDay != null ? Number(data.applicationsPerDay) : 3)),
    data.maxCreditsPerDay != null ? Number(data.maxCreditsPerDay) : 15,
    data.minMatch != null ? Number(data.minMatch) : 60,
    JSON.stringify(data.savedSearch || {}), data.mode || 'review');
  return serializeAutomation(d.prepare('SELECT * FROM automations WHERE id=?').get(id));
}

function updateAutomation(userId, id, data) {
  data = validate(data);
  const d = getDb();
  const row = d.prepare('SELECT * FROM automations WHERE id=? AND user_id=?').get(id, userId);
  if (!row) throw Object.assign(new Error('automation not found'), { status: 404 });
  if (row.status === 'cancelled' || data.mode && data.mode !== row.mode) throw Object.assign(new Error('Create a new schedule to change the authorization.'), {status:400});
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

function localTime(timeZone, date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {timeZone, weekday:'short', year:'numeric',
    month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'}).formatToParts(date);
  const t = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return { date: [t.year,t.month,t.day].join('-'), weekday: t.weekday, time: t.hour + ':' + t.minute };
}

async function runAutomation(input) {
  const d = getDb();
  const row = d.prepare('SELECT * FROM automations WHERE id=?').get(input.id);
  const summary = { id: input.id, applied: 0, needsAccount: 0, skipped: 0, failed: 0, prepared: 0, attempts: 0 };
  const stop = skippedReason => ({...summary, skippedReason});
  if (row?.status !== 'active') return stop('Schedule is inactive');
  const a = serializeAutomation(row);
  const user = d.prepare('SELECT * FROM users WHERE id=?').get(a.userId);
  if (user?.status !== 'active' || !user.email_verified_at) return stop('Verify your account first');
  const p = d.prepare('SELECT * FROM profiles WHERE user_id=? ORDER BY updated_at DESC LIMIT 1').get(user.id);
  const query = a.savedSearch.query || p?.role_title;
  if (!query?.trim()) return stop('Set a target job title');
  const smart = a.mode === 'smart';
  const auto = smart || a.mode === 'auto';
  if (smart) summary.forReview = 0;
  if (auto && !require('./ats/submit').autoSubmitEnabled()) return stop('Automatic submission is disabled');
  if (auto && !await require('./ats/submit').autosubmitReady()) return stop('Application browser is not ready');
  if (auto && !require('./ats/submit').stagingVerified()) return stop('Automatic submission is held until the controlled staging test passes');
  if (auto && !d.prepare("SELECT 1 FROM resumes WHERE user_id=? AND length(trim(text_content))>0 ORDER BY created_at DESC LIMIT 1").get(user.id)) return stop('Upload a readable resume');
  const day = localTime(a.timezone).date;
  const claimed = d.prepare('INSERT OR IGNORE INTO schedule_runs VALUES (?,?,?)').run(a.id,day,nowIso());
  if (!claimed.changes) return stop('Already run today');
  const profile = {roleTitle:query, location:p?.location || '', workType:p?.work_type || 'any',
    salaryMin:p?.salary_min, mustHaves:JSON.parse(p?.must_haves || '[]'), dealbreakers:JSON.parse(p?.dealbreakers || '[]')};
  const active = () => localTime(a.timezone).date === day &&
    d.prepare("SELECT 1 FROM automations WHERE id=? AND status='active' AND updated_at=?").get(row.id,row.updated_at);
  const max = Math.min(20, a.applicationsPerDay, Math.floor(a.maxCreditsPerDay / COST_PER_APPLICATION));
  try {
    const jobs = await scanJobsImpl({query, location:profile.location, workType:profile.workType, minMatch:a.minMatch}, profile);
    summary.discovered = jobs.length;
    // Prioritize eligible strong matches while keeping weaker drafts within the daily limit.
    if (smart) jobs.sort((a,b) => b.matchScore - a.matchScore);
    for (const job of jobs) {
      if (!active() || (auto && !smart ? summary.attempts : summary.prepared) >= max || summary.prepared >= 30) break;
      if (auto && d.prepare('SELECT credits FROM users WHERE id=?').get(user.id).credits < COST_PER_APPLICATION) break;
      if (listingConflict(job, profile, true) || !(job.matchScore >= a.minMatch) ||
          d.prepare('SELECT 1 FROM applications WHERE user_id=? AND job_id=?').get(user.id,job.id)) {
        summary.skipped++; continue;
      }
      try {
        const draft = await prepareApplicationAsync(user.id, job.id, 'scheduled');
        summary.prepared++;
        const questions = (draft.unknownQuestions || []).filter(require('./ats/answers').isAnswerableQuestion);
        if (questions.length) require('./agent').setPendingAts(user.id, questions.map(q => ({...q, jobId:job.id})));
        if (!auto) { summary.forReview = (summary.forReview || 0) + 1; continue; }
        if (smart && !(Number.isFinite(job.matchScore) && job.matchScore >= 70 && job.matchScore <= 100)) {
          summary.forReview++;
          continue;
        }
        if (!active()) break;
        if (!draft.packet.resumeTailored?.trim() || draft.unknownQuestions?.length ||
            listingConflict({...job,atsQuestions:draft.packet.atsQuestions},profile,true)) {
          summary.needsAccount++; continue;
        }
        if (!job.canAutoSubmit && job.applyType !== 'email') { summary.needsAccount++; continue; }
        if (!require('./ats/submit').autoSubmitEnabled()) break;
        summary.attempts++;
        const result = await submitApplication(user.id,job.id);
        if (result.application?.status === 'submitted') summary.applied++;
        else {
          summary.needsAccount++;
          if (result.needsLive) require('./email').notify(d,user.id,'automation','Employer verification needed',
            job.title + ' at ' + job.company + ' is waiting in Job History. Complete the live step before it expires.');
        }
      } catch { summary.failed++; }
    }
  } catch { summary.failed++; }
  d.prepare('UPDATE automations SET last_run_at=?, last_summary=? WHERE id=?').run(nowIso(),JSON.stringify(summary),a.id);
  if (summary.prepared || summary.failed) require('./email').notify(d,user.id,'automation','Scheduled search',
    summary.applied + ' submitted, ' + (summary.forReview || 0) + ' awaiting review, ' + summary.needsAccount + ' need attention, ' + summary.failed + ' failed. Review Job History.');
  return summary;
}

async function runDueAutomations() {
  const rows = getDb().prepare("SELECT * FROM automations WHERE status='active'").all();
  const results = [];
  for (const row of rows) {
    try {
      const t = localTime(row.timezone);
      if (JSON.parse(row.days).includes(t.weekday) && t.time >= row.time_of_day &&
          (!row.last_run_at || localTime(row.timezone,new Date(row.last_run_at)).date !== t.date)) {
        results.push(await runAutomation(row));
      }
    } catch { console.error('Unable to check schedule', row.id); }
  }
  return results;
}

module.exports = { localTime, createAutomation, updateAutomation, listAutomations, runAutomation, runDueAutomations, serializeAutomation, setScanJobsForTests };
