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
const { completeJson, llmEnabled } = require('./llm');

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

function titleCaseRole(s) {
  return String(s || '').split(/\s+/).filter(Boolean).map((w) => {
    if (/^(it|rn|sql|hr|qa|ui|ux)$/i.test(w)) return w.toUpperCase();
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  }).join(' ');
}

function looksLikeQuestion(text) {
  return /\?\s*$/.test(text) || /^(what|how|why|when|who|can you|could you|should i|what's|whats)\b/i.test(text);
}

/** Pull role / location / work type out of a free-text message. */
function extractSlots(message) {
  const raw = String(message || '').trim();
  const slots = {};
  const lower = raw.toLowerCase();
  if (/\bremote\b/.test(lower)) slots.workType = 'remote';
  else if (/\bhybrid\b/.test(lower)) slots.workType = 'hybrid';
  else if (/\bon-?site\b|\bin[- ]office\b|\bin the office\b/.test(lower)) slots.workType = 'onsite';

  const loc = raw.match(/\b(?:in|near|around|at)\s+([A-Za-z][A-Za-z.\-]*(?:\s+[A-Za-z][A-Za-z.\-]*){0,3}(?:,\s*[A-Za-z]{2,})?)/);
  if (loc) {
    const place = loc[1].replace(/\b(jobs?|roles?|positions?|please|for|with)\b/ig, '').replace(/\s+/g, ' ').trim();
    if (place && !/^(remote|hybrid|onsite|on-site)$/i.test(place)) slots.location = place.replace(/\s+,/g, ',');
  } else if (slots.workType === 'remote') {
    slots.location = 'Remote';
  }

  const years = lower.match(/(\d{1,2})\s*\+?\s*years?/);
  if (years) slots.experienceYears = Number(years[1]);

  const salary = raw.match(/\$?\s*(\d{2,3})\s*k?\s*[-–to]+\s*\$?\s*(\d{2,3})\s*k?/i);
  if (salary) {
    const k = /k/i.test(raw);
    slots.salaryMin = Number(salary[1]) * (k ? 1000 : 1);
    slots.salaryMax = Number(salary[2]) * (k ? 1000 : 1);
  }

  let role = raw.replace(/^(please\s+)?(find|search(?: for)?|look(?:ing)? for|show me|get me|scout|i (?:want|need)|i'm looking for|im looking for)\s+(me\s+)?(some\s+|a\s+|an\s+|fresh\s+|new\s+|the\s+)?/i, '');
  role = role.replace(/\b(remote|hybrid|on-?site|in[- ]office)\b/ig, ' ');
  role = role.replace(/\b(?:in|near|around|at)\s+[A-Za-z][\w.\-]*(?:\s+[A-Za-z][\w.\-]*){0,3}(?:,\s*[A-Za-z]{2,})?/g, ' ');
  role = role.replace(/\b(jobs?|positions?|roles?|openings?|vacancies)\b/ig, ' ');
  role = role.replace(/[?.!]+/g, ' ').replace(/\s+/g, ' ').trim();
  role = role.replace(/^(a|an|the|some)\s+/i, '');
  if (role && !isVagueRole(role) && !looksLikeQuestion(raw) && role.length >= 2 && role.length < 80) {
    slots.roleTitle = titleCaseRole(role);
  }
  return slots;
}

const COMMANDS = [
  { intent: 'next_steps', test: /what should i do next|what(?:'s| is) next|what now|where do i start|how do i (?:start|use this)|help me get started/i },
  { intent: 'applications', test: /how are my applications|application status|job history|did i get (an )?interview/i },
  { intent: 'upload_resume', test: /upload (my )?resume|attach (my )?resume/i },
  { intent: 'tailor', test: /tailor (my )?resume/i },
  { intent: 'apply_all', test: /apply all/i },
];

/** Deterministic reading of a message. Used on its own, and as the fallback when no LLM key is set. */
function interpretLocally(message) {
  const raw = String(message || '').trim();
  for (const cmd of COMMANDS) {
    if (cmd.test.test(raw)) return { intent: cmd.intent, slots: cmd.intent === 'tailor' ? extractSlots(raw) : {} };
  }
  const slots = extractSlots(raw);
  const searchy = /\b(find|search|look(?:ing)? for|show me|scout|jobs?)\b/i.test(raw);
  if (searchy && (slots.roleTitle || slots.workType || slots.location)) return { intent: 'search', slots };
  if (searchy && isVagueRole(raw)) return { intent: 'answer', slots, vagueRole: true };
  if (looksLikeQuestion(raw)) return { intent: 'next_steps', slots: {} };
  return { intent: 'answer', slots };
}

function slotsFromLlm(data) {
  if (!data || typeof data !== 'object') return null;
  const intent = ['search', 'next_steps', 'applications', 'tailor', 'apply_all', 'upload_resume', 'answer'].includes(data.intent)
    ? data.intent : null;
  if (!intent) return null;
  const slots = {};
  if (data.roleTitle && !isVagueRole(data.roleTitle)) slots.roleTitle = titleCaseRole(String(data.roleTitle));
  if (data.location) slots.location = String(data.location).trim();
  if (data.workType) {
    const w = String(data.workType).toLowerCase();
    if (w.includes('remote')) slots.workType = 'remote';
    else if (w.includes('hybrid')) slots.workType = 'hybrid';
    else if (w.includes('site') || w.includes('office')) slots.workType = 'onsite';
  }
  if (data.industry) slots.industry = String(data.industry).trim();
  if (data.experienceYears != null && !Number.isNaN(Number(data.experienceYears))) slots.experienceYears = Number(data.experienceYears);
  if (data.salaryMin != null) slots.salaryMin = Number(data.salaryMin);
  if (data.salaryMax != null) slots.salaryMax = Number(data.salaryMax);
  if (Array.isArray(data.mustHaves)) slots.mustHaves = data.mustHaves.map(String);
  if (Array.isArray(data.dealbreakers)) slots.dealbreakers = data.dealbreakers.map(String);
  return { intent, slots, reply: typeof data.reply === 'string' ? data.reply : '' };
}

async function interpretMessage(message, profile) {
  const local = interpretLocally(message);
  // Commands we can see directly stay put, so a model outage cannot turn
  // "What should I do next?" back into a job search.
  if (['next_steps', 'applications', 'apply_all', 'upload_resume'].includes(local.intent)) return local;
  if (!llmEnabled()) return local;
  const data = await completeJson(
    `You classify one message to a US job-search assistant. Reply with JSON only:
{"intent":"search|next_steps|applications|tailor|apply_all|upload_resume|answer","roleTitle":null,"location":null,"workType":null,"industry":null,"experienceYears":null,"salaryMin":null,"salaryMax":null,"mustHaves":null,"dealbreakers":null,"reply":null}
intent "search" when they ask to find jobs. "next_steps" for advice like what to do next. "answer" when they are answering a profile question.
Extract only facts they actually stated. roleTitle is a job title, not the whole sentence. workType is remote, hybrid, or onsite.`,
    `Profile so far: ${JSON.stringify(publicProfile(profile))}\nMessage: ${message}`,
  );
  const parsed = slotsFromLlm(data);
  if (!parsed) return local;
  if (local.intent === 'tailor' && parsed.intent !== 'tailor') parsed.intent = 'tailor';
  if (!parsed.slots.roleTitle && local.slots.roleTitle) parsed.slots.roleTitle = local.slots.roleTitle;
  if (!parsed.slots.workType && local.slots.workType) parsed.slots.workType = local.slots.workType;
  if (!parsed.slots.location && local.slots.location) parsed.slots.location = local.slots.location;
  return parsed;
}

function applySlots(profileId, state, slots) {
  const d = getDb();
  const sets = [];
  const args = [];
  if (slots.roleTitle) { sets.push('role_title=?'); args.push(slots.roleTitle); state.answered.roleTitle = true; }
  if (slots.industry) { sets.push('industry=?'); args.push(slots.industry); state.answered.industry = true; }
  if (slots.experienceYears != null) { sets.push('experience_years=?'); args.push(slots.experienceYears); state.answered.experienceYears = true; }
  if (slots.location) { sets.push('location=?'); args.push(slots.location); state.answered.location = true; }
  if (slots.workType) { sets.push('work_type=?'); args.push(slots.workType); state.answered.workType = true; }
  if (slots.salaryMin != null || slots.salaryMax != null) {
    sets.push('salary_min=?', 'salary_max=?');
    args.push(slots.salaryMin ?? null, slots.salaryMax ?? null);
    state.answered.salary = true;
  }
  if (Array.isArray(slots.mustHaves)) { sets.push('must_haves=?'); args.push(JSON.stringify(slots.mustHaves)); state.answered.mustHaves = true; }
  if (Array.isArray(slots.dealbreakers)) { sets.push('dealbreakers=?'); args.push(JSON.stringify(slots.dealbreakers)); state.answered.dealbreakers = true; }
  if (!sets.length) return d.prepare('SELECT * FROM profiles WHERE id=?').get(profileId);
  sets.push('chat_state=?', 'updated_at=?');
  args.push(JSON.stringify(state), nowIso());
  d.prepare(`UPDATE profiles SET ${sets.join(', ')} WHERE id=?`).run(...args, profileId);
  return d.prepare('SELECT * FROM profiles WHERE id=?').get(profileId);
}

function nextStepsReply(profile) {
  const state = JSON.parse(profile.chat_state || '{}');
  const step = state.step || 0;
  const lines = [];
  if (profile.role_title) {
    lines.push(`I have you down for ${profile.role_title}${profile.work_type ? ` (${profile.work_type})` : ''}${profile.location ? ` — ${profile.location}` : ''}.`);
  } else {
    lines.push('Tell me the job in your own words, for example “find remote IT support jobs”.');
  }
  lines.push('Upload your resume in this chat or open Resume studio, then review matches on the Jobs tab.');
  lines.push('When you apply, I prepare the packet and wait for your approval before anything is submitted. Each submission uses 5 credits.');
  if (step < QUESTIONS.length) lines.push(QUESTIONS[Math.min(step, QUESTIONS.length - 1)].prompt);
  return lines.join(' ');
}

/** One chat turn. Returns { reply, done, profile, jobs? }.
 * Free text is interpreted (LLM when a key is configured, otherwise a
 * local reader). A question such as "What should I do next?" is not stored
 * as a profile answer and does not run a job search. A search phrase updates
 * the role, location and work type it actually states. */
async function chatTurn({ userId = null, guestId = null, message }) {
  const d = getDb();
  let profile = getProfileFor(userId, guestId);
  const state = JSON.parse(profile.chat_state || '{}');
  state.answered = state.answered || {};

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
  const skipAnswered = (p, fromStep) => {
    let s = fromStep;
    while (s < QUESTIONS.length && fieldAnswered(QUESTIONS[s].key, p)) s++;
    return s;
  };

  const interpreted = await interpretMessage(message, profile);
  const slots = interpreted.slots || {};

  if (interpreted.intent === 'apply_all') {
    return { reply: 'To bulk-apply, pick up to 10 jobs from your matches and confirm. I prepare each packet and wait for your approval before anything is submitted. I will never apply to the same job twice, and each submission uses 5 credits.', done: true, profile: publicProfile(profile), intent: 'apply_all' };
  }
  if (interpreted.intent === 'upload_resume') {
    return { reply: 'Drop your resume in the upload box here (PDF or Word), or open Resume studio. I will use it when you tailor or apply.', done: false, profile: publicProfile(profile), intent: 'upload_resume' };
  }
  if (interpreted.intent === 'tailor') {
    const role = slots.roleTitle || profile.role_title;
    return { reply: role ? `Open Resume studio and tailor for ${role}. I will name that version for the role you type, and show you a preview before anything is saved over your original.` : 'Open Resume studio, upload your resume, and type the role you want it tailored for.', done: false, profile: publicProfile(profile), intent: 'tailor' };
  }
  if (interpreted.intent === 'applications') {
    let reply = 'Open Job History to see Submitted and Tracking separately. Submitted is only what was actually sent.';
    if (userId) {
      const rows = d.prepare('SELECT status FROM applications WHERE user_id=?').all(userId);
      const submitted = rows.filter((r) => r.status === 'submitted').length;
      const tracking = rows.length - submitted;
      reply = `You have ${submitted} submitted application${submitted === 1 ? '' : 's'} and ${tracking} in tracking. Job History lists those separately so the counts match.`;
    }
    return { reply, done: true, profile: publicProfile(profile), intent: 'applications' };
  }
  if (interpreted.intent === 'next_steps') {
    return { reply: interpreted.reply && interpreted.reply.length > 40 ? interpreted.reply : nextStepsReply(profile), done: skipAnswered(profile, state.step || 0) >= QUESTIONS.length, profile: publicProfile(profile), intent: 'next_steps' };
  }

  if (Object.keys(slots).length) profile = applySlots(profile.id, state, slots);

  if (interpreted.intent === 'search' || (slots.roleTitle && /\bjobs?\b/i.test(message || ''))) {
    const updated = d.prepare('SELECT * FROM profiles WHERE id=?').get(profile.id);
    state.step = skipAnswered(updated, state.step || 0);
    d.prepare('UPDATE profiles SET chat_state=?, updated_at=? WHERE id=?').run(JSON.stringify(state), nowIso(), profile.id);
    const fresh = d.prepare('SELECT * FROM profiles WHERE id=?').get(profile.id);
    const query = slots.roleTitle || fresh.role_title || queryFromIndustry(fresh.industry) || '';
    const location = slots.location || fresh.location || '';
    const workType = slots.workType || fresh.work_type || 'any';
    const jobs = await scanJobs({ query, location, workType }, profileForScoring(fresh));
    const where = workType === 'remote' ? 'remote ' : '';
    const place = location && !/^remote$/i.test(location) ? ` in ${location}` : '';
    const reply = jobs.length
      ? `Looking for ${where}${query || 'jobs'}${place}. I found ${jobs.length} matching job${jobs.length === 1 ? '' : 's'}.`
      : `Looking for ${where}${query || 'jobs'}${place}. I couldn't find matching jobs right now — try a different title or location, or check the Jobs tab.`;
    return { reply, done: true, jobs, profile: publicProfile(fresh), intent: 'search' };
  }

  let step = skipAnswered(profile, state.step || 0);
  state.step = step;
  if (step >= QUESTIONS.length) {
    const query = profile.role_title || queryFromIndustry(profile.industry) || String(message || '').trim();
    const jobs = await scanJobs({ query, location: profile.location || '', workType: profile.work_type || 'any' }, profileForScoring(profile));
    const reply = jobs.length
      ? `I searched for ${query}. I found ${jobs.length} matching job${jobs.length === 1 ? '' : 's'}.`
      : `I couldn't find matching jobs for "${query}" right now — try a different title or location, or check the Jobs tab.`;
    return { reply, done: true, jobs, profile: publicProfile(profile), intent: 'search' };
  }

  const q = QUESTIONS[step];
  if (q.key === 'roleTitle' && isVagueRole(message) && !slots.roleTitle) {
    if (!state.roleClarified) {
      state.roleClarified = true;
      d.prepare('UPDATE profiles SET chat_state=?, updated_at=? WHERE id=?').run(JSON.stringify(state), nowIso(), profile.id);
      return { reply: 'Got it — which job title should I look for? For example: Cybersecurity Analyst, Registered Nurse, or Data Analyst. Just the title is enough.', done: false, profile: publicProfile(profile) };
    }
    state.answered.roleTitle = true;
  }

  // Only the current unanswered question consumes a plain answer. A
  // question, or a sentence we already turned into slots, is not stored raw.
  if (!slots[q.key] && !looksLikeQuestion(message)) {
    const answer = parseAnswer(q.key, message || '');
    const updates = [];
    const args = [];
    if (q.key === 'salary' && answer && typeof answer === 'object') {
      updates.push('salary_min=?', 'salary_max=?'); args.push(answer.min ?? null, answer.max ?? null);
    } else if (q.key === 'mustHaves' || q.key === 'dealbreakers') {
      const col = q.key === 'mustHaves' ? 'must_haves' : 'dealbreakers';
      updates.push(`${col}=?`); args.push(JSON.stringify(answer || []));
    } else if (COLUMN[q.key]) {
      updates.push(`${COLUMN[q.key]}=?`); args.push(q.key === 'roleTitle' && isVagueRole(message) ? null : answer);
    }
    state.answered[q.key] = true;
    if (updates.length) {
      updates.push('updated_at=?'); args.push(nowIso());
      d.prepare(`UPDATE profiles SET ${updates.join(', ')} WHERE id=?`).run(...args, profile.id);
    }
  }
  profile = d.prepare('SELECT * FROM profiles WHERE id=?').get(profile.id);
  const inferred = [];
  const iargs = [];
  if (!profile.work_type && /remote/i.test(profile.location || '')) { inferred.push('work_type=?'); iargs.push('remote'); state.answered.workType = true; }
  if (!profile.location && profile.work_type === 'remote') { inferred.push('location=?'); iargs.push('Remote'); state.answered.location = true; }
  state.step = skipAnswered(profile, step + (state.answered[q.key] ? 1 : 0));
  inferred.push('chat_state=?', 'updated_at=?');
  iargs.push(JSON.stringify(state), nowIso());
  d.prepare(`UPDATE profiles SET ${inferred.join(', ')} WHERE id=?`).run(...iargs, profile.id);
  profile = d.prepare('SELECT * FROM profiles WHERE id=?').get(profile.id);

  if (state.step >= QUESTIONS.length) {
    const query = profile.role_title || queryFromIndustry(profile.industry) || '';
    const jobs = await scanJobs({ query, location: profile.location || '', workType: profile.work_type || 'any' }, profileForScoring(profile));
    return {
      reply: jobs.length
        ? `Thanks — that's everything I need. I found ${jobs.length} matching job${jobs.length === 1 ? '' : 's'} for ${query || 'you'}. Review them, then I can prepare applications for your approval.`
        : `Thanks — that's everything I need. I couldn't find matching jobs for "${query || 'that search'}" right now — try a different title or location, or check the Jobs tab.`,
      done: true, jobs, profile: publicProfile(profile),
    };
  }
  return { reply: QUESTIONS[state.step].prompt, done: false, profile: publicProfile(profile) };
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

module.exports = { QUESTIONS, chatTurn, startChat, getProfileFor, publicProfile, profileForScoring, isVagueRole, interpretLocally, extractSlots };
