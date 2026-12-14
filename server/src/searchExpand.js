'use strict';
/**
 * Title synonyms and stepwise filter relaxation for job search.
 * Salary is a soft filter: a posting that does not list pay is kept and
 * marked by the caller. Listed pay below the floor is still excluded.
 * When a strict pass is thin, related titles are added, then hybrid.
 */

const FEW_RESULTS = 4;

const FAMILIES = [
  {
    id: 'cybersecurity',
    test: (q) => /\b(cyber\s*security|cybersecurity|information security|infosec|it security|soc|siem|security analyst|security engineer|grc|iam|cloud security|penetration|pen[\s-]?test)\b/i.test(q)
      || (/\bsecurity\b/i.test(q) && !/\b(physical security|security guard)\b/i.test(q)),
    queries: [
      'cybersecurity',
      'IT security',
      'security analyst',
      'information security',
      'SOC analyst',
      'security engineer',
      'GRC',
      'IAM',
      'cloud security',
      'penetration tester',
    ],
  },
  {
    id: 'it',
    test: (q) => !/\bsecurity\b/i.test(q) && (/\b(information technology|system administrator|sysadmin|network administrator|network admin|it support|help desk|helpdesk|technical support)\b/i.test(q) || /\bit\b/i.test(q)),
    queries: [
      'IT',
      'system administrator',
      'network administrator',
      'network admin',
      'IT support',
      'help desk',
    ],
  },
];

function splitRoleQuery(query) {
  const parts = String(query || '')
    .split(/\s+\band\b\s+/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 1);
  if (parts.length) return parts;
  const one = String(query || '').trim();
  return one ? [one] : [];
}

function expandTitleQueries(query) {
  const roles = splitRoleQuery(query);
  const out = [];
  const push = (q) => {
    const t = String(q || '').trim();
    if (!t) return;
    if (out.some((x) => x.toLowerCase() === t.toLowerCase())) return;
    out.push(t);
  };
  for (const role of roles) push(role);
  for (const role of roles) {
    for (const family of FAMILIES) {
      if (!family.test(role)) continue;
      for (const q of family.queries) push(q);
    }
  }
  return out.slice(0, 16);
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compact(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** True when the title contains the phrase as words, not as a substring of another word. */
function phraseInTitle(title, phrase) {
  const p = String(phrase || '').trim().toLowerCase();
  if (!p) return false;
  if (p.length <= 3) {
    return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(p)}(?:[^a-z0-9]|$)`, 'i').test(title);
  }
  const spaced = escapeRegExp(p).replace(/\s+/g, '\\s+');
  if (new RegExp(spaced, 'i').test(title)) return true;
  const c = compact(p);
  return c.length >= 5 && compact(title).includes(c);
}

function phrasesForQuery(query) {
  const phrases = [];
  const push = (p) => {
    const t = String(p || '').trim();
    if (!t) return;
    if (phrases.some((x) => x.toLowerCase() === t.toLowerCase())) return;
    phrases.push(t);
  };
  for (const role of splitRoleQuery(query)) {
    push(role);
    for (const family of FAMILIES) {
      if (!family.test(role)) continue;
      for (const q of family.queries) push(q);
    }
  }
  return phrases;
}

function titleMatchesFamily(title, query) {
  if (!String(query || '').trim()) return false;
  return phrasesForQuery(query).some((phrase) => phraseInTitle(title, phrase));
}

function isDirectTitle(title, query) {
  return splitRoleQuery(query).some((role) => phraseInTitle(title, role));
}

function salaryTop(job) {
  if (!job) return null;
  const max = job.salaryMax ?? job.salary_max;
  const min = job.salaryMin ?? job.salary_min;
  if (max != null && Number(max) > 0) return Number(max);
  if (min != null && Number(min) > 0) return Number(min);
  return null;
}

function isRemoteJob(job) {
  const kind = String(job.workType || job.work_type || '').toLowerCase();
  const loc = String(job.location || '');
  return kind === 'remote' || /remote/i.test(loc);
}

function isHybridJob(job) {
  const kind = String(job.workType || job.work_type || '').toLowerCase();
  const loc = String(job.location || '');
  return kind === 'hybrid' || /hybrid/i.test(loc);
}

const OFF_ROLE = /\b(product manager|program manager|project manager|success manager|customer success|sales|account executive|recruiter|recruiting|marketing)\b/i;
const LEADERSHIP = /\b(manager|director|vice president|\bvp\b|head of|chief)\b/i;
const HANDS_ON = /\b(analyst|engineer|architect|specialist|consultant|administrator|soc|grc|iam|pentester|penetration|incident|detection)\b/i;
const FOREIGN_PLACE = /\b(india|noida|gurgaon|gurugram|mumbai|chennai|bengaluru|bangalore|hyderabad|pune|united kingdom|\buk\b|london|canada|toronto|germany|berlin|france|paris|australia|sydney|singapore|ireland|dublin|poland|brazil|mexico|philippines|nigeria|netherlands|israel|china|japan|korea|spain|sweden|uae|dubai|remote\s*[-–]\s*(india|uk|emea|apac))\b/i;

/** Security searches should surface hands-on roles, not product, sales, or success titles. */
function handsOnAdjustment(title, query) {
  const t = String(title || '');
  const q = String(query || '');
  if (!/\b(security|cyber|infosec|soc|grc|iam)\b/i.test(q)) return 0;
  let delta = 0;
  if (HANDS_ON.test(t)) delta += 18;
  if (OFF_ROLE.test(t) && !OFF_ROLE.test(q)) delta -= 45;
  if (/\bproduct\b/i.test(t) && !/\bproduct\b/i.test(q)) delta -= 20;
  if (LEADERSHIP.test(t) && !LEADERSHIP.test(q)) delta -= 18;
  return delta;
}

function isForeignPlace(location) {
  return FOREIGN_PLACE.test(String(location || ''));
}

function dedupeLoose(jobs) {
  const seen = new Set();
  const out = [];
  for (const job of jobs || []) {
    if (!job) continue;
    const key = String(job.url || `${job.title}|${job.company}|${job.location}`).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(job);
  }
  return out;
}

function workOk(job, workType, allowHybrid) {
  const want = String(workType || 'any').toLowerCase();
  if (!want || want === 'any') return true;
  if (want === 'remote') {
    if (isRemoteJob(job)) return true;
    if (allowHybrid && isHybridJob(job)) return true;
    return false;
  }
  if (want === 'hybrid') return isHybridJob(job);
  if (want === 'onsite' || want === 'on-site') return !isRemoteJob(job) && !isHybridJob(job);
  return true;
}

function salaryOk(job, salaryMin, strict) {
  if (salaryMin == null || Number(salaryMin) <= 0) return true;
  const top = salaryTop(job);
  if (top == null) return !strict;
  return top >= Number(salaryMin);
}

function filterJobs(jobs, opts) {
  return dedupeLoose(jobs).filter((job) => workOk(job, opts.workType, opts.allowHybrid) && salaryOk(job, opts.salaryMin, opts.strictSalary));
}

/**
 * Widen a ranked set until there are enough postings, and say what changed.
 * Order: drop unknown-salary exclusion, then related titles, then hybrid.
 */
function selectWithRelaxation(jobs, opts = {}) {
  const query = opts.query || '';
  const salaryMin = opts.salaryMin != null && Number(opts.salaryMin) > 0 ? Number(opts.salaryMin) : null;
  const workType = opts.workType || 'any';
  const few = opts.few != null ? opts.few : FEW_RESULTS;
  const relevant = dedupeLoose(jobs).filter((job) => {
    if (!query) return true;
    return isDirectTitle(job.title, query) || titleMatchesFamily(job.title, query);
  });
  const exact = query ? relevant.filter((job) => isDirectTitle(job.title, query)) : relevant;
  const relaxed = [];
  const noteSalary = (view) => {
    if (!salaryMin || relaxed.includes('kept jobs that don’t list a salary')) return;
    if (view.some((job) => salaryTop(job) == null)) relaxed.push('kept jobs that don’t list a salary');
  };
  const noteRelated = (view) => {
    if (!query || relaxed.includes('included related titles')) return;
    if (view.some((job) => !isDirectTitle(job.title, query))) relaxed.push('included related titles');
  };

  let view = filterJobs(exact, { salaryMin, workType, strictSalary: true, allowHybrid: false });
  if (view.length < few && salaryMin) {
    const soft = filterJobs(exact, { salaryMin, workType, strictSalary: false, allowHybrid: false });
    if (soft.length > view.length) {
      view = soft;
      noteSalary(view);
    }
  }
  if (view.length < few && relevant.length > exact.length) {
    const soft = filterJobs(relevant, { salaryMin, workType, strictSalary: false, allowHybrid: false });
    if (soft.length > view.length) {
      view = soft;
      noteSalary(view);
      noteRelated(view);
    }
  }
  const hybridFlag = opts.allowHybrid;
  if (workType === 'remote' && hybridFlag !== false && (view.length < few || hybridFlag === true)) {
    const soft = filterJobs(relevant, { salaryMin, workType, strictSalary: false, allowHybrid: true });
    if (soft.length > view.length) {
      view = soft;
      noteSalary(view);
      noteRelated(view);
      if (view.some((job) => isHybridJob(job))) relaxed.push('included hybrid roles');
    }
  }
  return {
    jobs: view,
    relaxed,
    includeHybrid: relaxed.includes('included hybrid roles'),
  };
}

module.exports = {
  FEW_RESULTS,
  FAMILIES,
  splitRoleQuery,
  expandTitleQueries,
  phraseInTitle,
  titleMatchesFamily,
  isDirectTitle,
  salaryTop,
  selectWithRelaxation,
  dedupeLoose,
  handsOnAdjustment,
  isForeignPlace,
};
