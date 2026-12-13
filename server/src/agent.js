'use strict';
/**
 * Jobfinda AI — chat agent (question prompts).
 * The agent asks, in order: role, industry, experience, location, work type,
 * salary, must-haves, dealbreakers — then scans boards and presents matches.
 * State lives in the profile row (chat_state JSON) so guest progress carries
 * into the account on signup/login.
 */
const { getDb, uid, nowIso } = require('./db');
const { scanJobs } = require('./jobs');

const QUESTIONS = [
  { key: 'roleTitle', prompt: 'What role are you looking for? (e.g. Customer Support Specialist, Software Engineer)' },
  { key: 'industry', prompt: 'Which industry? (e.g. healthcare, technology, retail)' },
  { key: 'experienceYears', prompt: 'How many years of experience do you have?' },
  { key: 'location', prompt: 'Where do you want to work? (city/state, or Remote)' },
  { key: 'workType', prompt: 'What work type do you prefer — onsite, hybrid, or remote?' },
  { key: 'salary', prompt: 'What salary range are you looking for? (e.g. 50000-70000)' },
  { key: 'mustHaves', prompt: 'Any must-haves for the job? (comma-separated, or "none")' },
  { key: 'dealbreakers', prompt: 'Any dealbreakers I should never match you with? (comma-separated, or "none")' },
];

function getProfileFor(userId, guestId) {
  const d = getDb();
  if (userId) {
    let p = d.prepare('SELECT * FROM profiles WHERE user_id=? ORDER BY updated_at DESC LIMIT 1').get(userId);
    if (!p) {
      const id = uid('prof_');
      d.prepare('INSERT INTO profiles (id, user_id) VALUES (?,?)').run(id, userId);
      p = d.prepare('SELECT * FROM profiles WHERE id=?').get(id);
    }
    return p;
  }
  let p = d.prepare('SELECT * FROM profiles WHERE guest_id=? ORDER BY updated_at DESC LIMIT 1').get(guestId);
  if (!p) {
    const id = uid('prof_');
    d.prepare('INSERT INTO profiles (id, guest_id) VALUES (?,?)').run(id, guestId);
    p = d.prepare('SELECT * FROM profiles WHERE id=?').get(id);
  }
  return p;
}

function parseAnswer(key, text) {
  const t = (text || '').trim();
  if (key === 'experienceYears') { const n = parseInt(t, 10); return Number.isNaN(n) ? null : n; }
  if (key === 'salary') {
    const m = t.replace(/[$,k]/g, '').match(/(\d+)\s*[-–to]+\s*(\d+)/);
    if (m) return { min: Number(m[1]) * (t.toLowerCase().includes('k') ? 1000 : 1), max: Number(m[2]) * (t.toLowerCase().includes('k') ? 1000 : 1) };
    const n = parseInt(t.replace(/\D/g, ''), 10);
    return Number.isNaN(n) ? null : { min: n, max: null };
  }
  if (key === 'mustHaves' || key === 'dealbreakers') {
    if (/^none$/i.test(t)) return [];
    return t.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (key === 'workType') {
    const v = t.toLowerCase();
    if (v.includes('remote')) return 'remote';
    if (v.includes('hybrid')) return 'hybrid';
    if (v.includes('onsite') || v.includes('on-site') || v.includes('office')) return 'onsite';
    return t;
  }
  return t;
}

const COLUMN = {
  roleTitle: 'role_title', industry: 'industry', experienceYears: 'experience_years',
  location: 'location', workType: 'work_type',
};

/** One chat turn. Returns { reply, done, profile, jobs? }. */
async function chatTurn({ userId = null, guestId = null, message }) {
  const d = getDb();
  const profile = getProfileFor(userId, guestId);
  const state = JSON.parse(profile.chat_state || '{}');
  const step = state.step || 0;

  if (step >= QUESTIONS.length) {
    // Already profiled: treat the message as a new search / command.
    if (/apply all/i.test(message || '')) return { reply: 'To bulk-apply, pick up to 10 jobs from your matches and confirm — I will never apply to the same job twice, and each application uses 5 credits.', done: true, profile: publicProfile(profile) };
    const jobs = await scanJobs({ query: message || profile.role_title || '', location: profile.location || '', workType: profile.work_type || 'any' }, profileForScoring(profile));
    return { reply: `I found ${jobs.length} matching job${jobs.length === 1 ? '' : 's'}.`, done: true, jobs, profile: publicProfile(profile) };
  }

  const q = QUESTIONS[step];
  const answer = parseAnswer(q.key, message || '');
  const updates = [];
  const args = [];
  if (q.key === 'salary' && answer && typeof answer === 'object') {
    updates.push('salary_min=?', 'salary_max=?'); args.push(answer.min ?? null, answer.max ?? null);
  } else if (q.key === 'mustHaves' || q.key === 'dealbreakers') {
    const col = q.key === 'mustHaves' ? 'must_haves' : 'dealbreakers';
    updates.push(`${col}=?`); args.push(JSON.stringify(answer || []));
  } else if (COLUMN[q.key]) {
    updates.push(`${COLUMN[q.key]}=?`); args.push(answer);
  }
  state.step = step + 1;
  updates.push('chat_state=?', 'updated_at=?'); args.push(JSON.stringify(state), nowIso());
  d.prepare(`UPDATE profiles SET ${updates.join(', ')} WHERE id=?`).run(...args, profile.id);
  const updated = d.prepare('SELECT * FROM profiles WHERE id=?').get(profile.id);

  if (state.step >= QUESTIONS.length) {
    const jobs = await scanJobs(
      { query: updated.role_title || '', location: updated.location || '', workType: updated.work_type || 'any' },
      profileForScoring(updated));
    return {
      reply: `Thanks — that's everything I need. I found ${jobs.length} matching job${jobs.length === 1 ? '' : 's'} for you. Review them, then I can apply live while you watch.`,
      done: true, jobs, profile: publicProfile(updated),
    };
  }
  return { reply: QUESTIONS[state.step].prompt, done: false, profile: publicProfile(updated) };
}

function profileForScoring(p) {
  return {
    roleTitle: p.role_title, location: p.location, workType: p.work_type,
    dealbreakers: JSON.parse(p.dealbreakers || '[]'),
    mustHaves: JSON.parse(p.must_haves || '[]'),
    salaryMin: p.salary_min, salaryMax: p.salary_max,
  };
}

function publicProfile(p) {
  return {
    id: p.id, roleTitle: p.role_title, industry: p.industry, experienceYears: p.experience_years,
    location: p.location, workType: p.work_type, salaryMin: p.salary_min, salaryMax: p.salary_max,
    mustHaves: JSON.parse(p.must_haves || '[]'), dealbreakers: JSON.parse(p.dealbreakers || '[]'),
    step: JSON.parse(p.chat_state || '{}').step || 0, totalSteps: QUESTIONS.length,
  };
}

function startChat({ userId = null, guestId = null }) {
  const profile = getProfileFor(userId, guestId);
  const state = JSON.parse(profile.chat_state || '{}');
  const step = state.step || 0;
  return {
    reply: step >= QUESTIONS.length
      ? 'Welcome back — your profile is complete. Ask me to search for jobs, or tell me a new role to look for.'
      : `Hi, I'm your Jobfinda AI agent. I'll ask a few quick questions so I can find the right jobs for you.\n\n${QUESTIONS[step].prompt}`,
    done: step >= QUESTIONS.length, profile: publicProfile(profile),
  };
}

module.exports = { QUESTIONS, chatTurn, startChat, getProfileFor, publicProfile, profileForScoring };
