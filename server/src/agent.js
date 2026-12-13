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

/** A "role" that is not a real job title — the agent must ask once for the
 * actual title instead of scanning with it (which returns 0 jobs). */
function isVagueRole(text) {
  const t = String(text || '').toLowerCase().replace(/[.!?]+/g, '').trim();
  if (!t) return true;
  const vague = [
    'find me a job', 'find me jobs', 'find a job', 'find me a job for me',
    'get me a job', 'i need a job', 'i want a job', 'looking for a job',
    'looking for work', 'find me work', 'any job', 'a job', 'job', 'work',
    'anything', 'something', 'help me find a job', 'job search', 'find job',
    'find me something', 'i need work', 'i want work', 'any work',
  ];
  if (vague.includes(t)) return true;
  if (/find me (a )?jobs?/.test(t) || /get me (a )?job/.test(t) || /need (a )?job/.test(t)) return true;
  return false;
}

/** Best search query when the role title is missing/vague: use the industry. */
function queryFromIndustry(industry) {
  const t = String(industry || '').replace(/jobs?/gi, '').split(/\s+and\s+/i)[0].trim();
  return t;
}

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

/** One chat turn. Returns { reply, done, profile, jobs? }.
 * Never repeats a question: before answering, the current step is advanced
 * past any question already answered (tracked in state.answered), inferred
 * answers are filled in (remote location => remote work type, and vice
 * versa), and a vague role ("find me a job") is clarified once instead of
 * being accepted as a job title. */
async function chatTurn({ userId = null, guestId = null, message }) {
  const d = getDb();
  const profile = getProfileFor(userId, guestId);
  const state = JSON.parse(profile.chat_state || '{}');
  state.answered = state.answered || {};
  let step = state.step || 0;

  const fieldAnswered = (key, p) => {
    if (state.answered[key]) return true;
    const v = {
      roleTitle: p.role_title, industry: p.industry, experienceYears: p.experience_years,
      location: p.location, workType: p.work_type, salary: p.salary_min,
      mustHaves: JSON.parse(p.must_haves || '[]'), dealbreakers: JSON.parse(p.dealbreakers || '[]'),
    }[key];
    if (key === 'mustHaves' || key === 'dealbreakers') return Array.isArray(v) && v.length > 0;
    return v !== null && v !== undefined && String(v).trim() !== '';
  };

  // Skip questions already answered — never ask the same thing twice, even
  // if the user returns mid-intake or re-sends an answer.
  const skipAnswered = (p, fromStep) => {
    let s = fromStep;
    while (s < QUESTIONS.length && fieldAnswered(QUESTIONS[s].key, p)) s++;
    return s;
  };
  step = skipAnswered(profile, step);
  state.step = step;

  if (step >= QUESTIONS.length) {
    // Already profiled: treat the message as a new search / command.
    if (/apply all/i.test(message || '')) return { reply: 'To bulk-apply, pick up to 10 jobs from your matches and confirm — I will never apply to the same job twice, and each application uses 5 credits.', done: true, profile: publicProfile(profile) };
    const query = (message || '').trim() || profile.role_title || queryFromIndustry(profile.industry) || '';
    const jobs = await scanJobs({ query, location: profile.location || '', workType: profile.work_type || 'any' }, profileForScoring(profile));
    return { reply: jobs.length ? `I found ${jobs.length} matching job${jobs.length === 1 ? '' : 's'}.` : `I couldn't find matching jobs for "${query}" right now — try a different title or location, or check the Jobs tab.`, done: true, jobs, profile: publicProfile(profile) };
  }

  const q = QUESTIONS[step];

  // Vague role: ask ONCE for the real title; never scan with "find me a job".
  if (q.key === 'roleTitle' && isVagueRole(message)) {
    if (!state.roleClarified) {
      state.roleClarified = true;
      d.prepare('UPDATE profiles SET chat_state=?, updated_at=? WHERE id=?').run(JSON.stringify(state), nowIso(), profile.id);
      return {
        reply: 'Got it — which job title should I look for? For example: Cybersecurity Analyst, Registered Nurse, or Data Analyst. Just the title is enough.',
        done: false, profile: publicProfile(profile),
      };
    }
    // Still vague after one clarification: move on and use the industry
    // (asked next) as the search query instead of the nonsense title.
    state.answered.roleTitle = true;
  }

  const answer = parseAnswer(q.key, message || '');
  const updates = [];
  const args = [];
  if (q.key === 'salary' && answer && typeof answer === 'object') {
    updates.push('salary_min=?', 'salary_max=?'); args.push(answer.min ?? null, answer.max ?? null);
  } else if (q.key === 'mustHaves' || q.key === 'dealbreakers') {
    const col = q.key === 'mustHaves' ? 'must_haves' : 'dealbreakers';
    updates.push(`${col}=?`); args.push(JSON.stringify(answer || []));
  } else if (COLUMN[q.key]) {
    // Never store a vague role as the job title — keep it empty so the
    // industry is used as the search query instead.
    updates.push(`${COLUMN[q.key]}=?`); args.push(q.key === 'roleTitle' && isVagueRole(message) ? null : answer);
  }
  state.answered[q.key] = true;
  state.step = step + 1;
  updates.push('chat_state=?', 'updated_at=?'); args.push(JSON.stringify(state), nowIso());
  d.prepare(`UPDATE profiles SET ${updates.join(', ')} WHERE id=?`).run(...args, profile.id);
  let updated = d.prepare('SELECT * FROM profiles WHERE id=?').get(profile.id);

  // Infer what can be inferred instead of asking a near-identical question:
  // "remote" as the location means remote work type, and vice versa.
  const inferred = [];
  const iargs = [];
  if (!updated.work_type && /remote/i.test(updated.location || '')) { inferred.push('work_type=?'); iargs.push('remote'); state.answered.workType = true; }
  if (!updated.location && updated.work_type === 'remote') { inferred.push('location=?'); iargs.push('Remote'); state.answered.location = true; }
  if (inferred.length) {
    inferred.push('chat_state=?', 'updated_at=?'); iargs.push(JSON.stringify(state), nowIso());
    d.prepare(`UPDATE profiles SET ${inferred.join(', ')} WHERE id=?`).run(...iargs, profile.id);
    updated = d.prepare('SELECT * FROM profiles WHERE id=?').get(profile.id);
  }

  // Advance past anything now answered or inferable, then ask the next
  // genuinely unanswered question.
  state.step = skipAnswered(updated, state.step);
  d.prepare('UPDATE profiles SET chat_state=?, updated_at=? WHERE id=?').run(JSON.stringify(state), nowIso(), profile.id);
  updated = d.prepare('SELECT * FROM profiles WHERE id=?').get(profile.id);

  if (state.step >= QUESTIONS.length) {
    const query = updated.role_title || queryFromIndustry(updated.industry) || '';
    const jobs = await scanJobs(
      { query, location: updated.location || '', workType: updated.work_type || 'any' },
      profileForScoring(updated));
    return {
      reply: jobs.length
        ? `Thanks — that's everything I need. I found ${jobs.length} matching job${jobs.length === 1 ? '' : 's'} for you. Review them, then I can apply live while you watch.`
        : `Thanks — that's everything I need. I couldn't find matching jobs for "${query || 'that search'}" right now — try a different title or location, or check the Jobs tab.`,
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

module.exports = { QUESTIONS, chatTurn, startChat, getProfileFor, publicProfile, profileForScoring, isVagueRole };
