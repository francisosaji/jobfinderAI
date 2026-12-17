'use strict';
/**
 * Resume-driven saved searches + daily refresh.
 *
 * The agent reads the applicant's uploaded resume (and their profile) to
 * work out which roles to watch, saves those as resume_searches, and every
 * day re-runs each saved search so new matches land in the Jobs section.
 * A search is derived, never invented: it comes from the profile role, or
 * from a job title that actually appears in the resume text.
 */
const { getDb, uid } = require('./db');
const { scanJobs } = require('./jobs');
const { profileForScoring } = require('./agent');

let scanJobsImpl = scanJobs;
/** Test seam: replace the board scan with a stub. Pass null to restore. */
function setScanJobsForTests(fn) {
  scanJobsImpl = typeof fn === 'function' ? fn : scanJobs;
}

// Role titles the agent recognises in resume text. The match is the exact
// phrase found, title-cased — never a paraphrase.
const ROLE_PATTERNS = [
  /cyber ?security (?:analyst|engineer|architect|consultant|manager|specialist)/i,
  /information security (?:analyst|engineer|architect|manager|officer)/i,
  /security (?:analyst|engineer|architect|consultant|manager)/i,
  /\bSOC analyst\b/i,
  /penetration tester|pentester/i,
  /cloud security (?:analyst|engineer|architect)/i,
  /network (?:security )?engineer/i,
  /systems? administrator/i,
  /software (?:engineer|developer)/i,
  /data (?:analyst|scientist|engineer)/i,
  /registered nurse/i,
  /customer (?:support|service) (?:specialist|representative|agent)/i,
  /project manager/i,
  /product manager/i,
  /business analyst/i,
  /financial analyst/i,
  /accountant/i,
  /marketing manager/i,
  /sales (?:representative|manager)/i,
  /human resources (?:manager|generalist|specialist)/i,
  /operations manager/i,
  /quality assurance (?:engineer|analyst)/i,
  /\bQA (?:engineer|analyst)\b/i,
  /devops engineer/i,
  /IT support (?:specialist|technician|analyst)?/i,
  /help ?desk (?:technician|analyst|support)?/i,
  /graphic designer/i,
  /mechanical engineer/i,
  /electrical engineer/i,
  /civil engineer/i,
  /teacher/i,
  /paralegal/i,
  /legal assistant/i,
  /administrative assistant/i,
  /warehouse (?:associate|worker|manager)/i,
  /truck driver/i,
];

function titleCaseRole(s) {
  return String(s || '').split(/\s+/).filter(Boolean).map((word, i) => {
    if (/^(it|qa|soc)$/i.test(word)) return word.toUpperCase();
    if (i > 0 && /^(and|or|of|the)$/i.test(word)) return word.toLowerCase();
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  }).join(' ');
}

function rolesFromResumeText(text) {
  const lines = String(text || '').split(/\r?\n/);
  const found = [];
  const seen = new Set();
  for (const line of lines) {
    if (found.length >= 3) break;
    for (const re of ROLE_PATTERNS) {
      const m = line.match(re);
      if (!m) continue;
      const role = titleCaseRole(m[0].replace(/\s+/g, ' ').trim());
      const key = role.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(role);
      break;
    }
  }
  return found;
}

function latestResumeText(userId) {
  const row = getDb().prepare('SELECT text_content FROM resumes WHERE user_id=? ORDER BY created_at DESC LIMIT 1').get(userId);
  return row ? String(row.text_content || '') : '';
}

function profileRow(userId) {
  return getDb().prepare('SELECT * FROM profiles WHERE user_id=? ORDER BY updated_at DESC LIMIT 1').get(userId) || null;
}

/**
 * Derive (and store) the saved searches for a user from their profile role
 * first, then from titles found in their resume. Returns the stored rows.
 */
function deriveSearchesFromResume(userId) {
  if (!userId) return [];
  const d = getDb();
  const profile = profileRow(userId);
  const location = profile?.location || null;
  const workType = profile?.work_type || null;
  const queries = [];
  const seen = new Set();
  const add = (query, source) => {
    const q = String(query || '').trim();
    if (!q || seen.has(q.toLowerCase())) return;
    seen.add(q.toLowerCase());
    queries.push({ query: q, source });
  };
  if (profile?.role_title) add(profile.role_title, 'profile');
  for (const role of rolesFromResumeText(latestResumeText(userId))) add(role, 'resume');
  const rows = [];
  for (const { query, source } of queries.slice(0, 3)) {
    d.prepare(`INSERT INTO resume_searches (id, user_id, query, location, work_type, source)
      VALUES (?,?,?,?,?,?) ON CONFLICT(user_id, query) DO NOTHING`)
      .run(uid('rs_'), userId, query, location, workType, source);
    const row = d.prepare('SELECT * FROM resume_searches WHERE user_id=? AND query=?').get(userId, query);
    if (row) rows.push(row);
  }
  return rows;
}

function listResumeSearches(userId) {
  return getDb().prepare('SELECT * FROM resume_searches WHERE user_id=? ORDER BY created_at ASC').all(userId);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Run every saved search for a user (once per day per search unless forced)
 * and add new matches to Jobs via scanJobs, which dedupes by posting URL.
 * Returns { searches, ran, newJobs }.
 */
async function refreshResumeSearches(userId, { scan = null, force = false } = {}) {
  if (!userId) return { searches: 0, ran: 0, newJobs: 0 };
  const d = getDb();
  let searches = listResumeSearches(userId);
  if (!searches.length) searches = deriveSearchesFromResume(userId);
  const profile = profileRow(userId);
  const scoring = profile ? profileForScoring(profile) : {};
  const runScan = scan || scanJobsImpl;
  const before = d.prepare('SELECT COUNT(*) AS c FROM jobs').get().c;
  let ran = 0;
  const now = Date.now();
  for (const search of searches) {
    const last = search.last_run_at ? Date.parse(search.last_run_at) : 0;
    if (!force && last && now - last < DAY_MS) continue;
    try {
      await runScan({
        query: search.query,
        location: search.location || profile?.location || '',
        workType: search.work_type || profile?.work_type || 'any',
        limit: 25,
        relaxWorkType: true,
      }, scoring);
      ran += 1;
    } catch (err) {
      console.error('[resume-search] refresh failed for', search.query, err && err.message ? err.message : err);
    }
    d.prepare('UPDATE resume_searches SET last_run_at=datetime(\'now\') WHERE id=?').run(search.id);
  }
  const after = d.prepare('SELECT COUNT(*) AS c FROM jobs').get().c;
  return { searches: searches.length, ran, newJobs: Math.max(0, after - before) };
}

/** Daily refresh for every user with saved searches (or a resume to derive from). */
async function runDailyJobRefresh({ scan = null } = {}) {
  const d = getDb();
  const users = d.prepare(`SELECT DISTINCT user_id FROM resume_searches
    UNION SELECT DISTINCT user_id FROM resumes WHERE user_id IS NOT NULL`).all();
  const results = [];
  for (const { user_id: userId } of users) {
    try {
      results.push({ userId, ...(await refreshResumeSearches(userId, { scan })) });
    } catch (err) {
      console.error('[resume-search] daily refresh failed for user', userId, err && err.message ? err.message : err);
    }
  }
  return results;
}

module.exports = {
  ROLE_PATTERNS,
  rolesFromResumeText,
  deriveSearchesFromResume,
  listResumeSearches,
  refreshResumeSearches,
  runDailyJobRefresh,
  setScanJobsForTests,
};
