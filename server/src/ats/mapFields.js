'use strict';
/**
 * Map an ATS question list onto the applicant's profile, resume, and saved
 * application answers. Legal and eligibility questions are never guessed.
 * EEO questions default to a "decline to self-identify" choice when the form
 * offers one and the user has not stored an answer.
 */

function slug(label) {
  return String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, '_').slice(0, 80);
}

function cleanLabel(label) {
  return String(label || '').replace(/\s+/g, ' ').replace(/[✱*]+/g, '').trim();
}

function standardKey(label) {
  const s = cleanLabel(label).toLowerCase();
  if (!s) return null;
  // Acknowledgements often mention a name, mobile phone or confidentiality.
  if (/\b(?:signature|sign here|please sign|i certify|consent|arbitration|acknowledg(?:e|ment)|text messages?|sms|how we interview|i agree)\b/.test(s)) return null;
  // Reuse only a matching profile attribute. Verification belongs to the live employer form.
  if (/\b(?:verification code|security code|one.time code|otp|passcode|password|captcha)\b/i.test(s)) return null;
  if (/^(?:given name|forename|legal first name)$/.test(s)) return 'first_name';
  if (/^(?:surname|family name|legal last name)$/.test(s)) return 'last_name';
  if (/^(?:contact number|telephone|cell number)$/.test(s)) return 'phone';
  if (/^(?:professional profile on linkedin|linked in profile url)$/.test(s)) return 'linkedin';
  if (/preferred/.test(s) && /name/.test(s)) return 'preferred_name';
  if (/first name/.test(s)) return 'first_name';
  if (/last name/.test(s)) return 'last_name';
  if (/full name|^name$/.test(s)) return 'full_name';
  if (/e-?mail/.test(s)) return 'email';
  if (/^(?:(?:your|primary|personal|contact|home|cell|mobile|work) )?(?:phone|mobile|telephone)(?: number)?(?: \(.*\)| with country code)?[:]?$/i.test(s)) return 'phone';
  if (/linkedin/.test(s)) return 'linkedin';
  if (/portfolio|website|github|^other$|other website/.test(s)) return 'website';
  if (/^(?:(?:your|current|home|residential) )?(?:location|city|city of residence)(?: \(city\)|,? (?:and )?(?:state|region|country)(?:,? country)?)?:?$/.test(s)) return 'location';
  // Education / employment history (Greenhouse asks for these; the values
  // come from saved answers — the applicant confirms them once, and the
  // agent never invents a school, degree, employer, or date).
  if (/school|university|college|educational institution|where did you (attend|study)/.test(s)) return 'education_school';
  if (/degree|highest level of education|level of education|qualification/.test(s)) return 'education_degree';
  if (/field of study|major|area of study|discipline/.test(s)) return 'education_field';
  if (/employer|most recent employer|current employer|previous employer|company (you )?(worked|work) (for|at)/.test(s)) return 'employment_employer';
  if (/job title|position (held|title)|most recent (job )?title/.test(s)) return 'employment_title';
  if (/start date (at|with|for) (your )?(previous|current|most recent|last)|employment start|when did you start/.test(s)) return 'employment_start';
  if (/end date|employment end|when did you (leave|finish)/.test(s)) return 'employment_end';
  if (/resume|\bcv\b/.test(s)) return 'resume';
  if (/cover letter/.test(s)) return 'cover_letter';
  if (/sponsor/.test(s)) return 'sponsorship';
  if (/authori[sz]ed to work|legally authorized|eligible to work|work authorization|right to work|eligib/.test(s)) return 'work_authorization';
  if (/previously (been )?employed|prior employment|previously worked|former employee|have you (ever )?(worked|been employed) (at|for|here|with us)/.test(s)) return 'prior_employment';
  if (/relocat|willing to move|open to moving/.test(s)) return 'relocation';
  if (/salary expectations?|compensation expectations?|pay expectations?|expected (annual )?(salary|compensation|pay)|desired (annual )?(salary|compensation|pay)|target (salary|compensation)|salary requirement/.test(s)) return 'salary_expectation';
  // A start date is a date, never a notice period. "When can you start"
  // asks for the date the applicant can start — it must map to the
  // saved start_date answer, not to notice_period (days of notice owed
  // to a current employer). Notice-period questions stay separate below.
  if (/start date|available (to )?start|when (can|will|are) you (start|be available)|how soon can you start|earliest start|availability date|available from/.test(s)) return 'start_date';
  if (/notice period|notice required|weeks of notice|how much notice|how many days of notice/.test(s)) return 'notice_period';
  // Office attendance: how many days a week the applicant is in the
  // office. Only questions asking for the NUMBER of days — a yes/no
  // question like "Are you able to work 3 days per week in the office?"
  // is an eligibility question, not a count, and must stay unmapped.
  if (/how many days (?:a|per) week (?:in|at|would you|do you|are you|will you)[^?]*office|office days per week|number of (?:office )?days (?:a|per) week/.test(s)) return 'office_days_per_week';
  if (/how (did|do) you hear|how you heard|where did you hear|how did you find|how did you learn|who referred you|referral source/.test(s)) return 'how_heard';
  if (/veteran/.test(s)) return 'eeo_veteran';
  if (/disabilit/.test(s)) return 'eeo_disability';
  if (/gender/.test(s)) return 'eeo_gender';
  if (/race|ethnic/.test(s)) return 'eeo_race';
  return null;
}

function isEeoKey(key) {
  return key === 'eeo_veteran' || key === 'eeo_disability' || key === 'eeo_gender' || key === 'eeo_race';
}

function isLegalKey(key, label) {
  if (key === 'work_authorization' || key === 'sponsorship' || key === 'prior_employment') return true;
  return /felony|criminal|conviction|citizen|permanent resident|visa|immigration|eligib|previously (been )?employed|prior employment|previously worked|former employee/i.test(label || '');
}

function declineOption(options) {
  return (options || []).find((o) => /decline|don'?t wish|do not wish|prefer not|choose not|not to (say|answer|self)|wish not|i don't want|do not want to/i.test(o.label || ''));
}

function matchOption(options, answer) {
  if (answer == null || answer === '' || !options || !options.length) return null;
  const want = String(answer).trim().toLowerCase();
  return options.find((o) => String(o.label || '').trim().toLowerCase() === want
    || String(o.value || '').trim().toLowerCase() === want
    || (/^(yes|no)$/.test(want) && new RegExp('^' + want + '\\b', 'i').test(String(o.label || '').trim()))) || null;
}

function normOption(s) {
  return String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ');
}

/**
 * Closest-but-not-exact option, if one is credible (substring match or
 * at least half the significant words shared). Used only to *ask* the
 * applicant — an inexact match is never recorded as the answer. A PhD in
 * Information Security must never become "Information Systems" silently.
 */
function matchOptionInexact(options, answer) {
  if (answer == null || answer === '' || !options || !options.length) return null;
  const want = normOption(answer);
  if (!want) return null;
  // Degree-level words ("PhD", "Masters") describe the level, not the
  // discipline — they must not dilute the overlap of the subject words.
  const DEGREE_WORDS = new Set(['phd', 'doctorate', 'masters', 'master', 'bachelor', 'bachelors', 'mba', 'ms', 'ma', 'bs', 'ba', 'degree', 'diploma']);
  const significant = (s) => new Set(s.split(' ').filter((t) => t.length > 2 && !DEGREE_WORDS.has(t)));
  const wantTokens = significant(want);
  let best = null;
  let bestScore = 0;
  for (const o of options || []) {
    const label = normOption(o.label || '');
    if (!label || label === want) continue;
    let score = 0;
    if (label.includes(want) || want.includes(label)) score = 0.8;
    else {
      const tokens = significant(label);
      let shared = 0;
      for (const t of wantTokens) if (tokens.has(t)) shared += 1;
      score = shared / Math.max(wantTokens.size, tokens.size, 1);
    }
    if (score > bestScore) { bestScore = score; best = o; }
  }
  return bestScore >= 0.5 ? { option: best, score: bestScore } : null;
}

function inexactPrompt(entry, answer, options) {
  const close = matchOptionInexact(options, answer);
  if (!close) return null;
  return `The form offers “${close.option.label}” for “${entry.label}” — closest to your answer “${String(answer).slice(0, 80)}”. I won’t record a different option without you confirming it, so please pick the right one.`;
}

function splitName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { first: '', last: '' };
  if (parts.length === 1) return { first: parts[0], last: '' };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

function valueFor(key, ctx) {
  const name = splitName(ctx.name);
  if (key === 'first_name' || key === 'preferred_name') return name.first;
  if (key === 'last_name') return name.last;
  if (key === 'full_name') return String(ctx.name || '').trim();
  if (key === 'email') return ctx.email || '';
  if (key === 'phone') return ctx.phone || '';
  if (key === 'location') return ctx.location || '';
  if (key === 'linkedin') return ctx.linkedin || '';
  if (key === 'website') return ctx.website || '';
  if (key === 'cover_letter') return ctx.coverLetter || '';
  if (key === 'work_authorization') return ctx.workAuthorization || '';
  if (key === 'sponsorship') return ctx.sponsorship || '';
  if (key === 'prior_employment') return ctx.priorEmployment || '';
  if (key === 'start_date') return ctx.startDate || '';
  if (key === 'office_days_per_week') return ctx.officeDays || '';
  if (key.startsWith('education_') || key.startsWith('employment_')) {
    return (ctx.savedAnswers && ctx.savedAnswers[key]) || '';
  }
  if (isEeoKey(key)) return ctx.eeo && ctx.eeo[key] ? ctx.eeo[key] : '';
  return '';
}

// Match the entire prompt. Citizenship, permission to work and sponsorship
// are independent. Combined questions require an application-specific answer.
function preferenceKey(label) {
  const s = cleanLabel(label).toLowerCase().replace(/\./g,'').replace(/[?:]+$/,'').trim();
  if (/^(?:are you willing to relocate|are you open to relocation|willing to relocate)$/.test(s)) return 'reuse_relocate';
  if (/^are you hispanic or latino(?: \(optional\))?$/.test(s)) return 'reuse_ethnicity';
  if (/^(?:desired|expected) annual (?:base )?salary (?:in usd|\(usd\)|usd)$/.test(s)) return 'reuse_salary_usd';
  if (/^(?:total years of (?:professional |work )?experience|how many years of professional experience do you have)$/.test(s)) return 'reuse_years';
  if (/^(?:notice period (?:in days|\(days\))|how many days of notice do you require)$/.test(s)) return 'reuse_notice';
  if (/^(?:highest level of education(?: completed)?|highest degree earned)$/.test(s)) return 'reuse_education';
  if (/^(?:professional certifications|list your professional certifications)$/.test(s)) return 'reuse_certifications';
  if (/^(?:are you (?:a )?us citizen|are you a citizen of (?:the )?united states(?: of america)?|us citizen)$/.test(s)) return 'reuse_us_citizen';
  if (/^are you (?:currently )?(?:legally )?authori[sz]ed to work in (?:the )?(?:us|usa|united states(?: of america)?)$/.test(s)) return 'reuse_us_authorized';
  if (/^(?:will|do) you now or in the future require (?:visa sponsorship|sponsorship for (?:an )?employment visa(?: status)?) (?:to work )?in (?:the )?(?:us|usa|united states)$/.test(s)) return 'reuse_us_sponsor';
  if (/^(?:gender|gender identity|what is your gender(?: identity)?|please select your gender)(?: \(optional\))?$/.test(s)) return 'reuse_gender';
  return null;
}

function questionKey(q) {
  if (preferenceKey(q.label)==='reuse_relocate') return 'relocation';
  if (preferenceKey(q.label)==='reuse_us_authorized') return 'work_authorization';
  if (/citizen/i.test(q.label) || preferenceKey(q.label) || /gender/i.test(q.label)) return 'q:' + slug(q.label);
  return standardKey(q.label) || `q:${slug(q.label) || q.id || q.name || 'question'}`;
}

function answerText(key, ctx) {
  const direct = valueFor(key, ctx);
  if (key === 'phone' || key === 'location') {
    return [direct, ctx.savedAnswers?.[key]].find(v => v && require('./contact').validContact(key, v)) || '';
  }
  if (direct) return direct;
  const bag = (ctx && ctx.savedAnswers) || {};
  const extra = bag[key];
  if (extra == null) return '';
  return String(extra).trim();
}

/**
 * @returns {{ answers: object[], unknownRequired: object[] }}
 */
function mapFields(questions, ctx) {
  const answers = [];
  const unknownRequired = [];
  const seenUnknown = new Set();
  for (const raw of questions || []) {
    const label = cleanLabel(raw.label);
    if (!label) continue;
    const type = raw.type || 'text';
    if (type === 'hidden') continue;
    const key = questionKey(raw);
    // Options arrive as plain strings from the Greenhouse boards API and
    // from preset questions, and as {label, value} objects from the live
    // DOM. Normalise once so every matcher below sees objects.
    const options = (raw.options || []).map((o) => (typeof o === 'string' ? { label: o, value: o } : o));
    const required = !!raw.required;
    const entry = {
      id: raw.id || raw.name || key,
      key,
      label,
      name: raw.name || raw.id || key,
      type,
      required,
      options,
    };
    const pref = preferenceKey(label);
    if (pref) {
      const saved = ctx.savedAnswers || {};
      const specific = key === 'work_authorization' ? saved['q:us_authorization_reply'] : saved[key];
      const answer = specific || saved[pref] || (key==='work_authorization' && !ctx.savedAnswers ? ctx.workAuthorization : '');
      const exact = options.find(o => answer && String(o.label).trim().toLowerCase() === String(answer).toLowerCase());
      const demographic = pref === 'reuse_gender' || pref === 'reuse_ethnicity';
      const declines = demographic && answer === 'Prefer not to answer';
      const choice = exact || (declines || (pref === 'reuse_gender' && !answer) ? declineOption(options) : null);
      if (choice) answers.push({...entry,key:pref==="reuse_gender" ? "eeo_gender" : key,value:choice.label,optionValue:choice.value});
      else if (!options.length && answer && (specific || !demographic) && (['text','textarea'].includes(type) || (type === 'number' && ['reuse_salary_usd','reuse_years','reuse_notice'].includes(pref))))
        answers.push({...entry,value:answer});
      else if (required) pushUnknown(unknownRequired,seenUnknown,{...entry, prompt: inexactPrompt(entry, answer, options) || undefined});
      continue;
    }
    if (key === 'resume') {
      if (ctx.resumePath) {
        answers.push({ ...entry, value: ctx.resumeName || 'resume', filePath: ctx.resumePath });
      } else if (required) {
        pushUnknown(unknownRequired, seenUnknown, { ...entry, prompt: 'Upload your resume (PDF or Word) so I can attach it. I won’t invent one.' });
      }
      continue;
    }
    if (isEeoKey(key)) {
      const chosen = matchOption(options, valueFor(key, ctx)) || (!valueFor(key, ctx) ? declineOption(options) : null);
      if (chosen) {
        answers.push({ ...entry, value: chosen.label, optionValue: chosen.value });
      } else if (required) {
        pushUnknown(unknownRequired, seenUnknown, entry);
      }
      continue;
    }
    if (isLegalKey(key, label)) {
      const saved = answerText(key, ctx);
      const chosen = options.length ? matchOption(options, saved) : null;
      if (options.length && chosen) {
        answers.push({ ...entry, value: chosen.label, optionValue: chosen.value });
      } else if (!options.length && saved) {
        answers.push({ ...entry, value: saved });
      } else if (required) {
        pushUnknown(unknownRequired, seenUnknown, {
          ...entry,
          prompt: `I need your answer to “${label}”. I won’t guess on work authorization, sponsorship, eligibility, or prior-employment questions.`,
        });
      }
      continue;
    }
    const direct = answerText(key, ctx);
    if (direct) {
      if (options.length) {
        const chosen = matchOption(options, direct);
        if (chosen) answers.push({ ...entry, value: chosen.label, optionValue: chosen.value });
        else if (required) pushUnknown(unknownRequired, seenUnknown, { ...entry, prompt: inexactPrompt(entry, direct, options) || undefined });
        else answers.push({ ...entry, value: direct });
      } else {
        answers.push({ ...entry, value: direct });
      }
      continue;
    }
    if (required) pushUnknown(unknownRequired, seenUnknown, entry);
  }
  return { answers, unknownRequired };
}

function pushUnknown(list, seen, entry) {
  const id = entry.key || entry.id;
  if (seen.has(id)) return;
  seen.add(id);
  list.push({
    id: entry.id,
    key: entry.key,
    label: entry.label,
    name: entry.name,
    type: entry.type,
    options: entry.options || [],
    prompt: entry.prompt || `I need your answer to “${entry.label}”.`,
  });
}

module.exports = { preferenceKey, mapFields, standardKey, questionKey, slug, declineOption, splitName, isLegalKey, matchOption, matchOptionInexact };
