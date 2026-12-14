'use strict';
/**
 * Read an application form's questions.
 * Greenhouse: public jobs/{id}?questions=true.
 * Lever and Ashby: fields from the hosted application page (HTML).
 * Ashby's /api/ path is disallowed by robots.txt and is not requested.
 */
const { urlAllowed } = require('./robots');

const UA = 'JobfindaAI/1.0 (+https://jobfinda.app; job application assistant)';

function clean(s) {
  return String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

function optionList(values) {
  return (values || []).map((v) => ({
    label: String(v.label != null ? v.label : v),
    value: v.value != null ? String(v.value) : String(v.label != null ? v.label : v),
  })).filter((o) => o.label);
}

function fromGreenhouseField(question) {
  const fields = (question && question.fields) || [];
  const visible = fields.filter((f) => f && f.type !== 'input_hidden');
  if (!visible.length) return null;
  const primary = visible.find((f) => f.type !== 'textarea') || visible[0];
  const type = primary.type === 'input_file' ? 'file'
    : primary.type === 'textarea' ? 'textarea'
      : /multi_value/.test(primary.type || '') ? 'select' : 'text';
  return {
    id: primary.name,
    name: primary.name,
    label: clean(question.label),
    required: !!question.required,
    type,
    options: optionList(primary.values),
  };
}

function parseGreenhouseQuestions(data) {
  const out = [];
  const buckets = []
    .concat((data && data.questions) || [])
    .concat((data && data.location_questions) || [])
    .concat(((data && data.compliance) || []).flatMap((c) => c.questions || []))
    .concat((data && data.demographic_questions && data.demographic_questions.questions) || []);
  for (const q of buckets) {
    const parsed = fromGreenhouseField(q);
    if (parsed && parsed.label) out.push(parsed);
  }
  return out;
}

function parseLeverForm(html) {
  const src = String(html || '');
  const chunks = src.split(/class="application-question/i).slice(1);
  const questions = [];
  for (const chunk of chunks) {
    const labelMatch = chunk.match(/application-label[^>]*>([\s\S]*?)<\/label>/i)
      || chunk.match(/<label[^>]*>([\s\S]*?)<\/label>/i);
    const label = clean(labelMatch ? labelMatch[1] : '');
    if (!label || /attach resume\/cv|couldn't auto-read|analyzing resume/i.test(label)) {
      if (!/resume|cv/i.test(label)) continue;
    }
    const required = /✱|\*/.test(labelMatch ? labelMatch[1] : '') || /required/i.test(chunk.slice(0, 400));
    const nameMatch = chunk.match(/name="([^"]+)"/i);
    const name = nameMatch ? nameMatch[1] : '';
    if (!name || name === 'viewport') continue;
    const options = [];
    for (const opt of chunk.matchAll(/<option[^>]*value="([^"]*)"[^>]*>([^<]*)</gi)) {
      if (opt[2].trim()) options.push({ value: opt[1], label: clean(opt[2]) });
    }
    for (const radio of chunk.matchAll(/<input[^>]*type="radio"[^>]*>/gi)) {
      const tag = radio[0];
      const value = (tag.match(/value="([^"]*)"/i) || [])[1] || '';
      const id = (tag.match(/id="([^"]*)"/i) || [])[1] || '';
      let text = value;
      if (id) {
        const lab = chunk.match(new RegExp(`<label[^>]*for="${id}"[^>]*>([\\s\\S]*?)<\\/label>`, 'i'));
        if (lab) text = clean(lab[1]);
      }
      if (text) options.push({ value, label: text });
    }
    const file = /type="file"/i.test(chunk) || /resume/i.test(name);
    const textarea = /<textarea/i.test(chunk);
    questions.push({
      id: name,
      name,
      label: label.replace(/[✱*]/g, '').trim(),
      required,
      type: file ? 'file' : textarea ? 'textarea' : options.length ? 'select' : 'text',
      options,
    });
  }
  return questions.filter((q) => q.label && q.name && q.name !== 'linkedInData' && q.name !== 'origin' && q.name !== 'accountId');
}

function parseAshbyFormHtml(html) {
  const src = String(html || '');
  const questions = [];
  const re = /"title":"([^"\\]{2,180})","isNullable":(true|false)[\s\S]{0,240}?"type":"([A-Za-z]+)"/g;
  let m;
  const seen = new Set();
  while ((m = re.exec(src))) {
    const label = m[1];
    if (seen.has(label)) continue;
    seen.add(label);
    const typeName = m[3];
    questions.push({
      id: label,
      name: label,
      label,
      required: m[2] === 'false',
      type: typeName === 'File' ? 'file' : typeName === 'LongText' ? 'textarea' : typeName === 'ValueSelect' || typeName === 'Boolean' ? 'select' : 'text',
      options: typeName === 'Boolean' ? [{ label: 'Yes', value: 'true' }, { label: 'No', value: 'false' }] : [],
    });
  }
  return questions;
}

async function fetchText(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html,application/json' },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function loadQuestions(ats) {
  if (!ats || !ats.atsType) return { questions: [], unreadable: true };
  try {
    if (ats.atsType === 'greenhouse' && ats.boardToken && ats.atsJobId) {
      const data = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(ats.boardToken)}/jobs/${encodeURIComponent(ats.atsJobId)}?questions=true`);
      return { questions: parseGreenhouseQuestions(data), unreadable: false };
    }
    if ((ats.atsType === 'lever' || ats.atsType === 'ashby') && ats.applyUrl) {
      const allowed = await urlAllowed(ats.applyUrl);
      if (!allowed) return { questions: [], unreadable: true, reason: 'robots' };
      const html = await fetchText(ats.applyUrl);
      const questions = ats.atsType === 'lever' ? parseLeverForm(html) : parseAshbyFormHtml(html);
      if (!questions.length) return { questions: [], unreadable: true };
      return { questions, unreadable: false };
    }
  } catch (err) {
    return { questions: [], unreadable: true, reason: err && err.message ? err.message : 'form unavailable' };
  }
  return { questions: [], unreadable: true };
}

module.exports = {
  parseGreenhouseQuestions, parseLeverForm, parseAshbyFormHtml, loadQuestions,
};
