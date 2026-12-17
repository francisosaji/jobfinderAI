'use strict';
/**
 * Deterministic reading of a chat message.
 * Used when no LLM key is set, and as the fallback when a model call fails.
 * Numbers alone are never a search query. Seniority words become a filter,
 * not part of the keyword string.
 */

const SENIORITY_PATTERNS = [
  { re: /\b(?:mid[\s-]?level|middle[\s-]?level|intermediate)\b/i, value: 'mid' },
  { re: /\b(?:entry[\s-]?level|junior|jr\.?)\b/i, value: 'entry' },
  { re: /\b(?:senior|sr\.?)\b/i, value: 'senior' },
  { re: /\b(?:lead|principal)\b/i, value: 'lead' },
  { re: /\bmiddle\b/i, value: 'mid' },
  { re: /\bmid\b/i, value: 'mid' },
  { re: /\bentry\b/i, value: 'entry' },
];

const FILLER = /^(please|find|me|fresh|jobs?|show|search|searching|looking|look|get|scout|a|an|the|some|new|want|need|i|im|i'm|help|positions?|roles?|openings?|vacancies|vacancy|of|my|any|just|can|you|to|for|with|level|levels|hiring|open|all|only|now|today|apply|applied|applying)$/i;

const ACRONYM = /^(it|rn|sql|hr|qa|ui|ux|aws|oh|ny|ca|tx|fl|ma|wa|nj|il|co|az|ga|nc|va|pa|md|dc|us)$/i;

const VAGUE = new Set([
  'find me a job', 'find me jobs', 'find a job', 'find me a job for me',
  'get me a job', 'i need a job', 'i want a job', 'looking for a job',
  'looking for work', 'find me work', 'any job', 'a job', 'job', 'work',
  'anything', 'something', 'help me find a job', 'job search', 'find job',
  'find me something', 'i need work', 'i want work', 'any work', 'jobs',
]);

const ORDINAL = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5,
  sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

function isVagueRole(text) {
  const t = String(text || '').toLowerCase().replace(/[.!?]+/g, '').trim();
  if (!t) return true;
  if (VAGUE.has(t)) return true;
  if (/^(find|get|need)\s+(me\s+)?(a\s+)?jobs?$/.test(t)) return true;
  return false;
}

function titleCaseRole(s) {
  return String(s || '').split(/\s+/).filter(Boolean).map((word, i) => {
    const comma = word.endsWith(',');
    const core = comma ? word.slice(0, -1) : word;
    let cased;
    if (ACRONYM.test(core)) cased = core.toUpperCase();
    else if (i > 0 && /^(and|or|of|the)$/i.test(core)) cased = core.toLowerCase();
    else cased = core.charAt(0).toUpperCase() + core.slice(1).toLowerCase();
    return cased + (comma ? ',' : '');
  }).join(' ');
}

function normalizeSeniority(value) {
  const s = String(value || '').toLowerCase().trim();
  if (!s) return null;
  if (s === 'any' || s === 'any level' || s === 'all') return 'any';
  if (/mid|middle|intermediate/.test(s)) return 'mid';
  if (/entry|junior|\bjr\b/.test(s)) return 'entry';
  if (/senior|\bsr\b/.test(s)) return 'senior';
  if (/lead|principal/.test(s)) return 'lead';
  return null;
}

function seniorityLabel(value) {
  return { entry: 'entry-level', mid: 'mid-level', senior: 'senior', lead: 'lead' }[value] || '';
}

function parseMoneyToken(num, k) {
  const n = Number(num);
  if (!Number.isFinite(n)) return null;
  if (k) return n * 1000;
  if (n < 1000) return n * 1000;
  return n;
}

/** Pull a salary range or a single floor out of free text. */
function parseSalary(text) {
  const raw = String(text || '');
  const range = raw.match(/\$?\s*(\d{2,6})\s*(k)?\s*(?:-|–|to)\s*\$?\s*(\d{2,6})\s*(k)?/i);
  if (range) {
    const min = parseMoneyToken(range[1], range[2]);
    const max = parseMoneyToken(range[3], range[4]);
    if (min && max) return { salaryMin: Math.min(min, max), salaryMax: Math.max(min, max) };
  }
  const floor = raw.match(/\b(?:at least|minimum|min|over|above|higher than)\s+\$?\s*(\d{2,6})\s*(k)?\b/i)
    || raw.match(/\$\s*(\d{2,3})\s*(k)\b/i)
    || raw.match(/\$\s*(\d{4,6})\b/)
    || raw.match(/\b(\d{2,3})\s*(k)\b/i);
  if (floor) {
    const min = parseMoneyToken(floor[1], floor[2]);
    if (min) return { salaryMin: min, salaryMax: null };
  }
  return {};
}

/**
 * Keyword extraction. Filler (find, me, fresh, apply for, jobs, show, please,
 * remote, …) is removed. Seniority is returned separately. A leftover that
 * is only a number becomes no query.
 */
function extractSearch(message) {
  let text = String(message || '').replace(/[?.!]+/g, ' ').replace(/\s+/g, ' ').trim();
  const slots = {
    query: null, seniority: null, workType: null, location: null,
    salaryMin: null, salaryMax: null, experienceYears: null,
  };
  const salary = parseSalary(text);
  if (salary.salaryMin != null) slots.salaryMin = salary.salaryMin;
  if (salary.salaryMax != null) slots.salaryMax = salary.salaryMax;

  text = text.replace(/\bapply\s+for\b/ig, ' ');

  if (/\bremote\b/i.test(text)) slots.workType = 'remote';
  else if (/\bhybrid\b/i.test(text)) slots.workType = 'hybrid';
  else if (/\bon-?site\b|\bin[- ]office\b/i.test(text)) slots.workType = 'onsite';

  const loc = text.match(/\b(?:in|near|around)\s+([A-Za-z][A-Za-z.\-]+(?:\s+[A-Za-z][A-Za-z.\-]+){0,2}(?:,\s*[A-Za-z]{2})?)/);
  if (loc) {
    const place = loc[1].trim();
    const first = place.split(/[\s,]+/)[0];
    const stop = /^(charge|office|general|mind|order|person|addition|fact|remote|hybrid|the|this|that|your|my|our|demand|house|progress|general)$/i;
    if (place && !stop.test(first) && !/^(remote|hybrid|onsite|on-site)$/i.test(place)) {
      slots.location = titleCaseRole(place);
      text = text.replace(loc[0], ' ');
    }
  }

  for (const { re, value } of SENIORITY_PATTERNS) {
    if (re.test(text)) {
      if (!slots.seniority) slots.seniority = value;
      text = text.replace(new RegExp(re.source, 'ig'), ' ');
    }
  }

  text = text.replace(/\b(remote|hybrid|on-?site|in[- ]office)\b/ig, ' ');
  text = text.replace(/\$?\s*\d{2,6}\s*k?\s*(?:-|–|to)\s*\$?\s*\d{2,6}\s*k?/ig, ' ');
  text = text.replace(/\b(?:at least|minimum|min|over|above|higher than)\s+\$?\s*\d{2,6}\s*k?\b/ig, ' ');
  text = text.replace(/\$\s*\d{2,6}\s*k?\b/ig, ' ');

  const years = text.match(/\b(\d{1,2})\s*\+?\s*years?\b/i);
  if (years) {
    slots.experienceYears = Number(years[1]);
    text = text.replace(years[0], ' ');
  }

  const tokens = text.split(/\s+/).filter(Boolean).filter((w) => !FILLER.test(w) && !/^\d+$/.test(w));
  if (slots.workType === 'remote' && !slots.location) slots.location = 'Remote';
  if (!tokens.length) return slots;
  const query = titleCaseRole(tokens.join(' '));
  if (!query || isVagueRole(query) || /^\d+$/.test(query)) return slots;
  slots.query = query;
  return slots;
}

function workTypeFromWord(word) {
  const w = String(word || '').toLowerCase();
  if (w.includes('remote')) return 'remote';
  if (w.includes('hybrid')) return 'hybrid';
  if (w.includes('site') || w.includes('office')) return 'onsite';
  return null;
}

function ordinalIndex(word) {
  if (!word) return null;
  if (/^\d+$/.test(word)) return Number(word);
  return ORDINAL[word.toLowerCase()] || null;
}

function normalizeUtterance(message) {
  let t = String(message || '').toLowerCase().replace(/[?.!,]+/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/^(please\s+)?(can you\s+|could you\s+|would you\s+|will you\s+)?/, '');
  return t.trim();
}

function classifyFollowup(t) {
  if (/^(show|list)\s+(me\s+)?(them|those|these)$/.test(t)) return { intent: 'show_results', slots: {} };
  if (/^(show|list)\s+(me\s+)?(the\s+)?(results|matches|listings)$/.test(t)) return { intent: 'show_results', slots: {} };
  if (/^(show|list)\s+(me\s+)?(the\s+)?(\d+\s+)?jobs?$/.test(t)) return { intent: 'show_results', slots: {} };
  if (/^(show|list)\s+(me\s+)?(the\s+)?\d+$/.test(t)) return { intent: 'show_results', slots: {} };
  if (/^(show more|more|more jobs|next|next page|next ones)$/.test(t)) return { intent: 'show_results', slots: { page: 'more' } };

  let m = t.match(/^(?:tell me about|details on|details for|what about|about)\s+(?:the\s+)?(?:job\s+)?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d+)$/);
  if (m) return { intent: 'job_details', slots: { index: ordinalIndex(m[1]) } };
  m = t.match(/^(?:the\s+)?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+(?:one|job)$/);
  if (m) return { intent: 'job_details', slots: { index: ordinalIndex(m[1]) } };
  m = t.match(/^(?:job|number|#)\s*(\d+)$/);
  if (m) return { intent: 'job_details', slots: { index: Number(m[1]) } };
  if (/^\d+$/.test(t)) return { intent: 'job_details', slots: { index: Number(t), numberOnly: true } };

  if (/^(any level|all levels|any seniority)$/.test(t)) return { intent: 'refine', slots: { seniority: 'any' } };
  m = t.match(/^(?:only\s+)?(remote|hybrid|on-?site|onsite)(?:\s+only)?$/);
  if (m) return { intent: 'refine', slots: { workType: workTypeFromWord(m[1]) } };
  m = t.match(/^(?:make|keep|filter)(?: them| it| these)?\s+(remote|hybrid|on-?site|onsite)$/);
  if (m) return { intent: 'refine', slots: { workType: workTypeFromWord(m[1]) } };
  if (/^(?:higher|better|bigger)\s+(?:salary|pay|paying|compensation)$/.test(t)
    || /^more\s+(?:money|pay)$/.test(t)
    || /^(?:raise|increase)\s+(?:the\s+)?(?:salary|pay)$/.test(t)) {
    return { intent: 'refine', slots: { salaryDirection: 'higher' } };
  }
  if (/^(?:at least|minimum|over|above)\s+\$?\d/.test(t)) {
    const salary = parseSalary(t);
    if (salary.salaryMin) return { intent: 'refine', slots: { salaryMin: salary.salaryMin } };
  }

  m = t.match(/^apply(?:\s+to)?\s+(?:the\s+)?first\s+(one|two|three|four|five|six|seven|eight|nine|ten|\d+)(?:\s+jobs?)?$/);
  if (m) return { intent: 'prepare_applications', slots: { count: ordinalIndex(m[1]) } };
  m = t.match(/^apply(?:\s+to)?\s+(?:the\s+)?(first|second|third|fourth|fifth)\s+(?:one|job)$/);
  if (m) return { intent: 'prepare_applications', slots: { indexes: [ordinalIndex(m[1])] } };
  m = t.match(/^(?:apply(?:\s+to)?|prepare(?:\s+an)?\s+application\s+for)\s+job\s+(\d+)$/);
  if (m) return { intent: 'prepare_applications', slots: { indexes: [Number(m[1])] } };
  return null;
}

function looksLikeQuestion(text) {
  return /\?\s*$/.test(String(text || '')) || /^(what|how|why|when|who|should i|what's|whats)\b/i.test(String(text || '').trim());
}

/** Classify one message. `slots.roleTitle` is the cleaned keyword query. */
function interpretLocally(message) {
  const raw = String(message || '').trim();
  const t = normalizeUtterance(raw);
  if (!t) return { intent: 'clarify', slots: {} };

  if (/^(hi|hello|hey|howdy|good morning|good afternoon|good evening)$/.test(t)) {
    return { intent: 'greeting', slots: {} };
  }
  if (/^(thanks|thank you|thx|ty|appreciate it|cheers)$/.test(t)) {
    return { intent: 'thanks', slots: {} };
  }
  if (/^(how are you|how('s| is) it going|how('s| is) your day|how do you feel)\??$/.test(t)
    || /^(who are you|what are you|what can you do|what do you do|how (?:do you|does this) work)\??$/.test(t)) {
    return { intent: 'smalltalk', slots: {} };
  }

  const follow = classifyFollowup(t);
  if (follow) return follow;

  // Explicit submit wording: "submit job 1", "submit the first 2",
  // "send my application", "submit my application for job 3". The agent
  // still enforces the auto-submit + staging gates before sending.
  let m = t.match(/^submit(?:\s+(?:my|the|this))?\s*(?:applications?)?(?:\s+for)?\s*job\s+(\d+)$/);
  if (m) return { intent: 'submit_applications', slots: { indexes: [Number(m[1])] } };
  m = t.match(/^submit(?:\s+(?:my|the|this))?\s*(?:applications?)?(?:\s+for)?\s*(?:the\s+)?first\s+(one|two|three|four|five|six|seven|eight|nine|ten|\d+)(?:\s+jobs?)?$/);
  if (m) return { intent: 'submit_applications', slots: { count: ordinalIndex(m[1]) } };
  m = t.match(/^(?:submit|send)(?:\s+my)?\s+applications?$/);
  if (m) return { intent: 'submit_applications', slots: { count: 1 } };
  if (t === 'submit') return { intent: 'submit_applications', slots: { count: 1 } };

  if (/what should i do next|what(?:'s| is) next|what now|where do i start|how do i (?:start|use this)|help me get started/.test(t)) {
    return { intent: 'next_steps', slots: {} };
  }
  if (/how are my applications|application status|status of my applications|job history|did i get (an )?interview|have i applied/.test(t)) {
    return { intent: 'applications', slots: {} };
  }
  if (/\b(credits?|pricing|prices|subscription)\b/.test(t) || /how much (?:does|do) (?:it|this|applications?|applying) cost|what does it cost/.test(t)) {
    return { intent: 'credits', slots: {} };
  }
  if (/\b(upload|attach)\b/.test(t) && /\bresume\b/.test(t)) return { intent: 'upload_resume', slots: {} };
  if (/\btailor\b/.test(t) && /\bresume\b/.test(t)) {
    const extracted = extractSearch(raw);
    const slots = {};
    if (extracted.query) slots.roleTitle = extracted.query;
    const idx = t.match(/\bjob\s+(\d+)\b/);
    if (idx) slots.index = Number(idx[1]);
    return { intent: 'tailor', slots };
  }
  if (/\bresume\b/.test(t) && /\b(my resume|where|have my|on file|do you have|using)\b/.test(t)) {
    return { intent: 'resume', slots: {} };
  }
  if (/\bapply all\b/.test(t)) return { intent: 'apply_all', slots: {} };

  if (/\b(interview tip|interview tips|prepare for (an )?interview|how (?:do i|to) interview|negotiate|salary negotiation|cover letter|career advice|career change)\b/.test(t)) {
    return { intent: 'career', slots: {} };
  }

  const extracted = extractSearch(raw);
  const slots = {};
  if (extracted.query) slots.roleTitle = extracted.query;
  if (extracted.seniority) slots.seniority = extracted.seniority;
  if (extracted.workType) slots.workType = extracted.workType;
  if (extracted.location) slots.location = extracted.location;
  if (extracted.salaryMin != null) slots.salaryMin = extracted.salaryMin;
  if (extracted.salaryMax != null) slots.salaryMax = extracted.salaryMax;
  if (extracted.experienceYears != null) slots.experienceYears = extracted.experienceYears;

  const searchy = /\b(find|search|look(?:ing)?(?:\s+for)?|scout|jobs?|positions?|roles?|hiring|openings?|show me)\b/i.test(raw);
  if (searchy && extracted.query) return { intent: 'search', slots };
  if (searchy && !extracted.query) return { intent: 'clarify', slots, vagueRole: true };
  if (looksLikeQuestion(raw)) return { intent: 'career', slots };
  return { intent: 'answer', slots };
}

function seniorityConflict(title, seniority) {
  const t = String(title || '');
  const senior = /\b(senior|sr\.?|principal|director|staff)\b/i;
  const lead = /\blead\b/i;
  const junior = /\b(junior|jr\.?|entry(?:[\s-]?level)?|intern)\b/i;
  if (seniority === 'mid') return senior.test(t) || lead.test(t) || junior.test(t);
  if (seniority === 'entry') return senior.test(t) || lead.test(t);
  if (seniority === 'senior') return junior.test(t) || lead.test(t);
  if (seniority === 'lead') return junior.test(t);
  return false;
}

function jobMatchesFilters(job, filters = {}) {
  if (!job) return false;
  const seniority = filters.seniority && filters.seniority !== 'any' ? filters.seniority : null;
  if (seniority && seniorityConflict(job.title, seniority)) return false;
  const workType = filters.workType && filters.workType !== 'any' ? filters.workType : null;
  if (workType) {
    const loc = String(job.location || '');
    const kind = String(job.workType || job.work_type || '');
    const remote = kind === 'remote' || /remote/i.test(loc);
    const hybrid = kind === 'hybrid' || /hybrid/i.test(loc);
    if (workType === 'remote' && !remote) {
      if (!(filters.allowHybrid && hybrid)) return false;
    }
    if (workType === 'hybrid' && !hybrid) return false;
    if (workType === 'onsite' && (remote || hybrid)) return false;
  }
  if (filters.salaryMin) {
    const max = job.salaryMax ?? job.salary_max;
    const min = job.salaryMin ?? job.salary_min;
    const top = max != null && Number(max) > 0 ? Number(max) : (min != null && Number(min) > 0 ? Number(min) : null);
    // Unknown pay is kept unless a caller asks for a strict salary pass.
    if (top == null) {
      if (filters.strictSalary) return false;
    } else if (top < Number(filters.salaryMin)) return false;
  }
  return true;
}

module.exports = {
  interpretLocally,
  extractSearch,
  isVagueRole,
  titleCaseRole,
  normalizeSeniority,
  seniorityLabel,
  jobMatchesFilters,
  seniorityConflict,
  looksLikeQuestion,
  parseSalary,
};
