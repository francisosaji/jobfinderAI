'use strict';
/**
 * Structured resume parsing (Phase 1).
 *
 * The old pipeline returned one flat text string: no sections, no
 * entities, no dates. Greenhouse education/employment questions could
 * therefore never be filled, and the Dec 15, 2026 resume's dates came
 * out as garbled glyphs with nothing flagging it.
 *
 * This module extracts education[] / employment[] / certifications[] /
 * skills[] with start/end dates, a 0–1 confidence, and warnings
 * (notably `dates_unreadable` when dates are present in the source
 * file but did not survive text extraction). When confidence is low
 * or dates are unreadable and an LLM is configured, it falls back to
 * the LLM with a strict JSON schema — and still never invents dates:
 * if neither path finds a date, the warning stands and Settings asks
 * the user to confirm the dates once.
 */
const { getDb, nowIso } = require('./db');

const MONTHS = {
  jan: '01', january: '01', feb: '02', february: '02', mar: '03', march: '03',
  apr: '04', april: '04', may: '05', jun: '06', june: '06', jul: '07', july: '07',
  aug: '08', august: '08', sep: '09', sept: '09', september: '09', oct: '10',
  october: '10', nov: '11', november: '11', dec: '12', december: '12',
};

const MONTH_RE = Object.keys(MONTHS).join('|');
// Garbled font-encoding artefacts, e.g. the Dec 15 resume's `•&W6Vç@`
// where a date should have been: pdftotext renders the unreadable
// date glyphs as clusters of `#`/`&`/latin-1 mojibake characters.
// Ordinary resume punctuation (bullets, en-dashes) does not match.
const GARBLED_RE = /[#&]{2,}|[�\u00c0-\u00ff\u20ac]/g;

function cleanLine(line) {
  return String(line || '').replace(/\s+/g, ' ').trim();
}

/** "Jan 2020" | "January 2020" | "01/2020" | "2020" -> "YYYY-MM" | "YYYY" | null. */
function parseDate(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  let m = s.match(new RegExp(`^(${MONTH_RE})\\s+(\\d{4})$`, 'i'));
  if (m) return `${m[2]}-${MONTHS[m[1].toLowerCase()]}`;
  m = s.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[2]}-${String(m[1]).padStart(2, '0')}`;
  m = s.match(/^(\d{4})$/);
  if (m) return m[1];
  return null;
}

const DATE_TOKEN = `(?:(?:${MONTH_RE})\\s+\\d{4}|\\d{1,2}\\/\\d{4}|\\d{4})`;
const RANGE_RE = new RegExp(
  `(${DATE_TOKEN})\\s*(?:–|—|-|to)\\s*(Present|present|${DATE_TOKEN})`, 'i');

/** "Jan 2020 – Present" / "2020-2023" / "01/2020 - 12/2022" -> {startDate,endDate,current}. */
function parseDateRange(text) {
  if (!text) return null;
  const m = String(text).match(RANGE_RE);
  if (!m) return null;
  const startDate = parseDate(m[1]);
  const endRaw = m[2];
  const current = /^present$/i.test(endRaw);
  return { startDate, endDate: current ? null : parseDate(endRaw), current };
}

function countGarbled(text) {
  return (String(text || '').match(GARBLED_RE) || []).length;
}

const SECTION_HEADINGS = [
  [/^education\b/i, 'education'],
  [/^(professional\s+)?experience\b/i, 'employment'],
  [/^employment(\s+history)?\b/i, 'employment'],
  [/^work\s+history\b/i, 'employment'],
  [/^certifications?(\s+(&|and)\s+credentials)?\b/i, 'certifications'],
  [/^(technical\s+)?skills(\s+(&|and)\s+tools)?\b/i, 'skills'],
  [/^professional\s+summary\b/i, 'summary'],
  [/^publications?\b/i, 'publications'],
];

function splitSections(text) {
  const sections = { education: [], employment: [], certifications: [], skills: [], summary: [], publications: [], other: [] };
  let current = 'other';
  for (const raw of String(text || '').split('\n')) {
    const line = cleanLine(raw);
    if (!line) continue;
    const heading = SECTION_HEADINGS.find(([re]) => re.test(line) || re.test(line.replace(/[:.]+$/, '')));
    if (heading) {
      current = heading[1];
      // A heading line may carry content after a colon, e.g. "Education: PhD …".
      const after = line.split(':').slice(1).join(':').trim();
      if (after && current !== 'summary') sections[current].push(after);
      continue;
    }
    sections[current].push(line);
  }
  return sections;
}

const DEGREE_RE = /\b(Ph\.?D\.?|Doctor of Philosophy|M\.?B\.?A\.?|M\.?S\.?|M\.?A\.?|B\.?S\.?|B\.?A\.?|B\.?Tech\.?|Diploma|Associate(?:'s)?|Master(?:'s)?(?: of [A-Za-z ]+)?|Bachelor(?:'s)?(?: of [A-Za-z ]+)?)\b/i;

function parseEducation(lines) {
  const entries = [];
  // Entries are usually one line each ("PhD, Information Security — University of …")
  // or a degree line followed by a school line. Group by blank-line blocks
  // is unavailable after splitting, so treat degree-bearing lines as starts.
  let current = null;
  const flush = () => { if (current) entries.push(current); current = null; };
  for (const line of lines) {
    const range = parseDateRange(line);
    const degreeMatch = line.match(DEGREE_RE);
    if (degreeMatch) {
      flush();
      const rest = line.replace(DEGREE_RE, ' ').replace(/^[,;:\-–—\s]+/, '').trim();
      // "PhD, Information Security — University of the Cumberlands"
      const parts = rest.split(/\s*[—–-]\s*|\s*,\s*at\s+|\s+at\s+/).map((p) => p.trim()).filter(Boolean);
      let school = '';
      let field = '';
      let degree = degreeMatch[0].replace(/\./g, '').trim();
      if (/^phd$/i.test(degree)) degree = 'PhD';
      if (/^mba$/i.test(degree)) degree = 'MBA';
      if (/^ms$/i.test(degree)) degree = 'MS';
      if (/^btech$/i.test(degree)) degree = 'B.Tech';
      if (parts.length >= 2) { field = parts[0]; school = parts.slice(1).join(' '); }
      else if (parts.length === 1) { school = parts[0]; }
      current = { school, degree, field, startDate: range ? range.startDate : null, endDate: range ? range.endDate : null, current: range ? !!range.current : false };
      if (range) {
        const stripped = line.replace(RANGE_RE, '').trim();
        if (stripped && !current.school) current.school = stripped;
      }
      continue;
    }
    if (current && !current.school && line.length > 2 && !/^\W+$/.test(line)) {
      current.school = line.replace(RANGE_RE, '').trim();
      if (range) { current.startDate = range.startDate; current.endDate = range.endDate; current.current = !!range.current; }
      continue;
    }
    if (range && current && !current.startDate) {
      current.startDate = range.startDate; current.endDate = range.endDate; current.current = !!range.current;
    }
  }
  flush();
  return entries.filter((e) => e.school || e.degree);
}

function parseEmployment(lines) {
  const entries = [];
  let current = null;
  const flush = () => { if (current) entries.push(current); current = null; };
  for (const line of lines) {
    // Skip bullets and description lines once an entry is open.
    const isBullet = /^[-*•]\s/.test(line);
    const range = parseDateRange(line);
    // A bare date line ("Jan 2022 - Present") belongs to the entry
    // above it — it is not a new job.
    if (range && !current?.startDate && line.replace(RANGE_RE, '').replace(/^[,\s:;|—–-]+/, '').trim() === '') {
      if (current) { current.startDate = range.startDate; current.endDate = range.endDate; current.current = !!range.current; }
      continue;
    }
    const header = line.match(/^(.+?)\s*[|—–-]\s*(.+)$/);
    if (!isBullet && (range || header) && (!current || !/^\s*[-*•]/.test(line))) {
      // A new entry starts at a "Title | Employer" line or a line with a date range.
      const titleEmployer = header ? header.slice(1, 3).map((p) => p.replace(RANGE_RE, '').trim()) : [null, null];
      const [first, second] = titleEmployer;
      const employer = second || first || '';
      const title = second ? first : '';
      // Only start a new entry when the line looks like a header, not a
      // description sentence that happens to contain a year.
      const looksLikeHeader = !!header || (range && line.length < 120 && !/\.\s/.test(line));
      if (looksLikeHeader) {
        flush();
        current = {
          employer: employer.replace(/^(at|@)\s+/i, ''),
          title: title || '',
          location: '',
          startDate: range ? range.startDate : null,
          endDate: range ? range.endDate : null,
          current: range ? !!range.current : false,
        };
        continue;
      }
    }
    if (range && current && !current.startDate) {
      current.startDate = range.startDate; current.endDate = range.endDate; current.current = !!range.current;
    }
  }
  flush();
  return entries.filter((e) => e.employer || e.title);
}

function parseList(lines) {
  return lines
    .map((line) => line.replace(/^[-*•\s]+/, '').trim())
    .filter((line) => line.length > 1 && line.length < 200);
}

/** Pure structured parse of resume text. Never invents a date. */
function parseResumeText(text) {
  const source = String(text || '');
  const sections = splitSections(source);
  const education = parseEducation(sections.education);
  const employment = parseEmployment(sections.employment);
  const certifications = parseList(sections.certifications);
  const skills = parseList(sections.skills);

  const warnings = [];
  const entries = [...education, ...employment];
  const dated = entries.filter((e) => e.startDate || e.endDate).length;
  if (entries.length && dated === 0) {
    warnings.push(countGarbled(source) > 0 ? 'dates_unreadable' : 'dates_missing');
  }
  let confidence = 0.9;
  if (warnings.includes('dates_unreadable')) confidence -= 0.25;
  if (warnings.includes('dates_missing')) confidence -= 0.15;
  if (entries.length && entries.some((e) => !(e.school || e.employer))) confidence -= 0.1;
  if (!entries.length) confidence -= 0.3;
  confidence = Math.max(0.1, Math.min(0.95, Math.round(confidence * 100) / 100));

  return {
    education, employment, certifications, skills,
    confidence, warnings,
  };
}

const LLM_SCHEMA_HINT = `Return only JSON with this exact shape:
{"education":[{"school":"","degree":"","field":"","startDate":"YYYY-MM or YYYY or null","endDate":"YYYY-MM or YYYY or null","current":false}],
"employment":[{"employer":"","title":"","location":"","startDate":"YYYY-MM or YYYY or null","endDate":"YYYY-MM or YYYY or null","current":false}],
"certifications":[""],"skills":[""]}.
Use null for any date you cannot read in the text. Never invent a date, employer, school, or degree.`;

function validParsedShape(obj) {
  if (!obj || typeof obj !== 'object') return false;
  for (const key of ['education', 'employment']) {
    if (!Array.isArray(obj[key])) return false;
    for (const row of obj[key]) {
      if (!row || typeof row !== 'object') return false;
    }
  }
  return true;
}

/** LLM fallback when the regex parse is low-confidence or dates are unreadable. */
async function parseResumeWithLlm(text) {
  let llm = null;
  try { llm = require('./llm'); } catch { return null; }
  if (!llm.llmEnabled()) return null;
  const result = await llm.completeJson(
    'Extract the education and employment history from this resume text. ' + LLM_SCHEMA_HINT,
    String(text || '').slice(0, 12000),
  ).catch(() => null);
  if (!validParsedShape(result)) return null;
  const clean = (rows, fields) => rows.map((row) => {
    const out = {};
    for (const f of fields) out[f] = typeof row[f] === 'string' ? row[f].trim() || null : (typeof row[f] === 'boolean' ? row[f] : null);
    return out;
  });
  return {
    education: clean(result.education, ['school', 'degree', 'field', 'startDate', 'endDate', 'current']),
    employment: clean(result.employment, ['employer', 'title', 'location', 'startDate', 'endDate', 'current']),
    certifications: (result.certifications || []).filter((c) => typeof c === 'string'),
    skills: (result.skills || []).filter((s) => typeof s === 'string'),
  };
}

/** Full parse: regex first, LLM fallback only when it would help. */
async function parseResume(text) {
  const parsed = parseResumeText(text);
  const needsHelp = parsed.confidence < 0.6 || parsed.warnings.includes('dates_unreadable');
  if (!needsHelp) return parsed;
  const llmParsed = await parseResumeWithLlm(text);
  if (!llmParsed) return parsed;
  const merged = {
    education: llmParsed.education.length ? llmParsed.education : parsed.education,
    employment: llmParsed.employment.length ? llmParsed.employment : parsed.employment,
    certifications: llmParsed.certifications.length ? llmParsed.certifications : parsed.certifications,
    skills: llmParsed.skills.length ? llmParsed.skills : parsed.skills,
    confidence: 0.7,
    warnings: [],
  };
  const entries = [...merged.education, ...merged.employment];
  if (entries.length && !entries.some((e) => e.startDate || e.endDate)) merged.warnings.push('dates_unreadable');
  return merged;
}

/** Parse a stored resume row and persist parsed_json/confidence/warnings. */
async function parseResumeRow(resumeId) {
  const d = getDb();
  const row = d.prepare('SELECT * FROM resumes WHERE id=?').get(resumeId);
  if (!row) throw Object.assign(new Error('resume not found'), { status: 404 });
  const parsed = await parseResume(row.text_content || '');
  d.prepare('UPDATE resumes SET parsed_json=?, parse_confidence=?, parse_warnings=? WHERE id=?')
    .run(JSON.stringify(parsed), parsed.confidence, JSON.stringify(parsed.warnings), resumeId);
  return { id: row.id, parsed, parseConfidence: parsed.confidence, parseWarnings: parsed.warnings };
}

function publicParsedResume(row) {
  if (!row) return null;
  let parsed = null;
  try { parsed = row.parsed_json ? JSON.parse(row.parsed_json) : null; } catch { parsed = null; }
  return {
    id: row.id,
    originalName: row.original_name,
    parsed,
    parseConfidence: row.parse_confidence ?? null,
    parseWarnings: (() => { try { return JSON.parse(row.parse_warnings || '[]'); } catch { return []; } })(),
  };
}

module.exports = {
  parseResumeText, parseResume, parseResumeRow, publicParsedResume,
  parseDate, parseDateRange, splitSections, countGarbled,
};
