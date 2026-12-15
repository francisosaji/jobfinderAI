'use strict';
/**
 * Structured applicant profile (Phase 1).
 *
 * Education / employment / consents are typed rows with dates — the
 * flat application_answers store could never hold them, which is why
 * Greenhouse education/employment questions always paused a submit,
 * and why consent text ended up stored as a phone number.
 *
 * Dates are "YYYY" or "YYYY-MM". An end date must be >= the start date
 * unless the entry is current. Consents are boolean flags in their own
 * table, never free text in a contact field.
 */
const { getDb, uid, nowIso, withTransaction } = require('./db');
const { quarantinedAnswers } = require('./ats/answers');

const CONSENT_KEYS = new Set([
  'text_messages', 'email_marketing', 'ai_transcription', 'demographic_survey',
]);

function validDate(value) {
  if (value == null || value === '') return null;
  const s = String(value).trim();
  if (!/^\d{4}(-\d{2})?$/.test(s)) return null;
  if (/-\d{2}$/.test(s)) {
    const month = Number(s.slice(5));
    if (month < 1 || month > 12) return null;
  }
  return s;
}

function cleanEntry(row, fields) {
  const out = {};
  for (const f of fields) {
    const v = row[f];
    out[f] = typeof v === 'string' ? v.trim() : v;
  }
  return out;
}

function validateEntries(entries, kind) {
  if (!Array.isArray(entries)) throw Object.assign(new Error(`${kind} must be a list`), { status: 400 });
  if (entries.length > 20) throw Object.assign(new Error(`at most 20 ${kind} entries`), { status: 400 });
  return entries.map((row, i) => {
    if (!row || typeof row !== 'object') throw Object.assign(new Error(`${kind}[${i}] is not valid`), { status: 400 });
    const startDate = validDate(row.startDate);
    const endDate = validDate(row.endDate);
    if (row.startDate && !startDate) throw Object.assign(new Error(`${kind}[${i}] start date must be YYYY or YYYY-MM`), { status: 400 });
    if (row.endDate && !endDate) throw Object.assign(new Error(`${kind}[${i}] end date must be YYYY or YYYY-MM`), { status: 400 });
    const current = row.current === true || row.current === 1;
    if (startDate && endDate && !current && endDate < startDate) {
      throw Object.assign(new Error(`${kind}[${i}] end date is before the start date`), { status: 400 });
    }
    if (kind === 'education') {
      const entry = cleanEntry(row, ['school', 'degree', 'field']);
      if (!entry.school) throw Object.assign(new Error(`education[${i}] needs a school`), { status: 400 });
      return { ...entry, startDate, endDate, current };
    }
    const entry = cleanEntry(row, ['employer', 'title', 'location']);
    if (!entry.employer) throw Object.assign(new Error(`employment[${i}] needs an employer`), { status: 400 });
    return { ...entry, startDate, endDate, current };
  });
}

function listStructuredProfile(userId) {
  const d = getDb();
  const education = d.prepare('SELECT * FROM education WHERE user_id=? ORDER BY COALESCE(start_date, \'\') DESC, created_at DESC').all(userId)
    .map((r) => ({ id: r.id, school: r.school, degree: r.degree, field: r.field, startDate: r.start_date, endDate: r.end_date, current: !!r.current }));
  const employment = d.prepare('SELECT * FROM employment WHERE user_id=? ORDER BY COALESCE(start_date, \'\') DESC, created_at DESC').all(userId)
    .map((r) => ({ id: r.id, employer: r.employer, title: r.title, location: r.location, startDate: r.start_date, endDate: r.end_date, current: !!r.current }));
  const consents = {};
  for (const r of d.prepare('SELECT * FROM applicant_consents WHERE user_id=?').all(userId)) consents[r.consent_key] = !!r.granted;
  const profile = d.prepare('SELECT preferred_name, relocation_willing, work_authorization, sponsorship FROM profiles WHERE user_id=? ORDER BY updated_at DESC LIMIT 1').get(userId) || {};
  return {
    education, employment, consents,
    preferredName: profile.preferred_name || null,
    relocationWilling: profile.relocation_willing || null,
    workAuthorization: profile.work_authorization || null,
    sponsorship: profile.sponsorship || null,
    needsCorrection: quarantinedAnswers(userId),
  };
}

function saveStructuredProfile(userId, body) {
  const education = validateEntries(body.education || [], 'education');
  const employment = validateEntries(body.employment || [], 'employment');
  const consents = body.consents && typeof body.consents === 'object' ? body.consents : {};
  for (const key of Object.keys(consents)) {
    if (!CONSENT_KEYS.has(key)) throw Object.assign(new Error(`unknown consent “${key}”`), { status: 400 });
    if (typeof consents[key] !== 'boolean') throw Object.assign(new Error(`consent “${key}” must be true or false`), { status: 400 });
  }
  const preferredName = typeof body.preferredName === 'string' ? body.preferredName.trim().slice(0, 120) || null : undefined;
  const relocationWilling = ['yes', 'no', null].includes(body.relocationWilling) ? body.relocationWilling : undefined;
  const workAuthorization = ['yes', 'no', null].includes(body.workAuthorization) ? body.workAuthorization : undefined;
  const sponsorship = ['yes', 'no', null].includes(body.sponsorship) ? body.sponsorship : undefined;
  if (body.relocationWilling !== undefined && relocationWilling === undefined) throw Object.assign(new Error('relocationWilling must be "yes", "no", or null'), { status: 400 });
  if (body.workAuthorization !== undefined && workAuthorization === undefined) throw Object.assign(new Error('workAuthorization must be "yes", "no", or null'), { status: 400 });
  if (body.sponsorship !== undefined && sponsorship === undefined) throw Object.assign(new Error('sponsorship must be "yes", "no", or null'), { status: 400 });

  const d = getDb();
  withTransaction(d, () => {
    d.prepare('DELETE FROM education WHERE user_id=?').run(userId);
    for (const e of education) {
      d.prepare('INSERT INTO education (id, user_id, school, degree, field, start_date, end_date, current) VALUES (?,?,?,?,?,?,?,?)')
        .run(uid('edu_'), userId, e.school, e.degree || null, e.field || null, e.startDate, e.endDate, e.current ? 1 : 0);
    }
    d.prepare('DELETE FROM employment WHERE user_id=?').run(userId);
    for (const e of employment) {
      d.prepare('INSERT INTO employment (id, user_id, employer, title, location, start_date, end_date, current) VALUES (?,?,?,?,?,?,?,?)')
        .run(uid('emp_'), userId, e.employer, e.title || null, e.location || null, e.startDate, e.endDate, e.current ? 1 : 0);
    }
    for (const [key, granted] of Object.entries(consents)) {
      d.prepare(`INSERT INTO applicant_consents (user_id, consent_key, granted, granted_at, updated_at) VALUES (?,?,?,?,?)
        ON CONFLICT(user_id, consent_key) DO UPDATE SET granted=excluded.granted, granted_at=excluded.granted_at, updated_at=excluded.updated_at`)
        .run(userId, key, granted ? 1 : 0, granted ? nowIso() : null, nowIso());
    }
    const sets = [];
    const vals = [];
    if (preferredName !== undefined) { sets.push('preferred_name=?'); vals.push(preferredName); }
    if (relocationWilling !== undefined) { sets.push('relocation_willing=?'); vals.push(relocationWilling); }
    if (workAuthorization !== undefined) { sets.push('work_authorization=?'); vals.push(workAuthorization); }
    if (sponsorship !== undefined) { sets.push('sponsorship=?'); vals.push(sponsorship); }
    if (sets.length) {
      // A fresh signup may not have a profiles row yet (it is created
      // lazily by the agent) — create it so these fields are not lost.
      let profile = d.prepare('SELECT id FROM profiles WHERE user_id=? ORDER BY updated_at DESC LIMIT 1').get(userId);
      if (!profile) {
        const id = uid('prof_');
        d.prepare('INSERT INTO profiles (id, user_id) VALUES (?,?)').run(id, userId);
        profile = { id };
      }
      sets.push('updated_at=?'); vals.push(nowIso());
      d.prepare(`UPDATE profiles SET ${sets.join(', ')} WHERE id=?`).run(...vals, profile.id);
    }
  });
  return listStructuredProfile(userId);
}

module.exports = { listStructuredProfile, saveStructuredProfile, validDate, CONSENT_KEYS };
