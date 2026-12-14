'use strict';
/**
 * Pure parsers for the public Greenhouse, Lever, and Ashby job payloads.
 * Descriptions are kept in full (capped only to protect memory). US-first:
 * a posting that names a non-US country and no US location is dropped.
 */
const DESC_CAP = 50000;

const FOREIGN = /\b(united kingdom|\bu\.k\.\b|\buk\b|london|england|scotland|wales|ireland|dublin|canada|toronto|vancouver|montreal|india|bengaluru|bangalore|hyderabad|pune|germany|berlin|munich|france|paris|netherlands|amsterdam|australia|sydney|melbourne|singapore|japan|tokyo|brazil|s[aã]o paulo|mexico|spain|madrid|poland|warsaw|sweden|stockholm|norway|oslo|denmark|copenhagen|israel|tel aviv|china|beijing|shanghai|hong kong|taiwan|korea|seoul|uae|dubai|south africa|nigeria|kenya|philippines|vietnam|indonesia|thailand|new zealand|portugal|lisbon|italy|rome|milan|switzerland|zurich|austria|vienna|belgium|brussels|czech|prague|romania|ukraine|argentina|chile|colombia|peru|egypt|qatar|saudi|emea|apac|latam)\b/i;
const US = /\b(united states|u\.s\.a\.|u\.s\.|\busa\b|\bus\b|remote\s*[-–]?\s*us)|,\s*(AL|AK|AZ|AR|CA|CO|CT|DC|DE|FL|GA|HI|IA|ID|IL|IN|KS|KY|LA|MA|MD|ME|MI|MN|MO|MS|MT|NC|ND|NE|NH|NJ|NM|NV|NY|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VA|VT|WA|WI|WV|WY)\b/;

function decodeEntities(s) {
  let out = String(s || '');
  for (let i = 0; i < 2; i++) {
    const next = out
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
        const n = parseInt(h, 16);
        return Number.isFinite(n) ? String.fromCodePoint(n) : _;
      })
      .replace(/&#(\d+);/g, (_, n) => {
        const c = Number(n);
        return Number.isFinite(c) ? String.fromCodePoint(c) : _;
      })
      .replace(/&nbsp;/gi, ' ')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&amp;/gi, '&');
    if (next === out) break;
    out = next;
  }
  return out;
}

function htmlToText(html) {
  let s = decodeEntities(html);
  s = s
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  return s
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
    .slice(0, DESC_CAP);
}

function isUsPosting(location) {
  const s = String(location || '').trim();
  if (!s) return true;
  if (US.test(s)) return true;
  if (/remote/i.test(s) && !FOREIGN.test(s)) return true;
  if (FOREIGN.test(s)) return false;
  return true;
}

function workTypeFromText(t) {
  const s = String(t || '').toLowerCase();
  if (s.includes('remote')) return 'remote';
  if (s.includes('hybrid')) return 'hybrid';
  if (s.includes('on-site') || s.includes('onsite') || s.includes('in-office') || s.includes('on site')) return 'onsite';
  return null;
}

function baseJob(partial) {
  return {
    salaryMin: null,
    salaryMax: null,
    workType: null,
    applyType: 'ats',
    applyEmail: null,
    isSample: false,
    submitMode: 'ats',
    canAutoSubmit: true,
    description: '',
    ...partial,
  };
}

function parseGreenhouseBoard(data, board) {
  const token = board.token;
  const jobs = [];
  for (const job of (data && data.jobs) || []) {
    const location = (job.location && job.location.name) || '';
    if (!isUsPosting(location)) continue;
    const url = job.absolute_url || '';
    if (!job.title || !url) continue;
    const description = htmlToText(job.content || '');
    jobs.push(baseJob({
      title: String(job.title).trim(),
      company: job.company_name || board.company || token,
      location,
      workType: workTypeFromText(`${location} ${job.title}`),
      source: 'greenhouse',
      url,
      applyUrl: url,
      description,
      postedAt: job.updated_at || job.first_published || null,
      atsType: 'greenhouse',
      atsJobId: job.id != null ? String(job.id) : null,
      boardToken: token,
    }));
  }
  return jobs;
}

function parseLeverPostings(data, board) {
  const token = board.token;
  const rows = Array.isArray(data) ? data : [];
  const jobs = [];
  for (const job of rows) {
    const location = (job.categories && (job.categories.location || (job.categories.allLocations || [])[0])) || '';
    const allLoc = [location].concat((job.categories && job.categories.allLocations) || []).join(' ');
    if (!isUsPosting(allLoc)) continue;
    const hosted = job.hostedUrl || '';
    const applyUrl = job.applyUrl || (hosted ? `${hosted.replace(/\/$/, '')}/apply` : '');
    if (!job.text || !applyUrl) continue;
    const description = htmlToText(job.descriptionPlain || job.description || '');
    const extra = htmlToText(job.additionalPlain || '');
    const full = [description, extra].filter(Boolean).join('\n\n').slice(0, DESC_CAP);
    jobs.push(baseJob({
      title: String(job.text).trim(),
      company: board.company || token,
      location: location || allLoc,
      workType: workTypeFromText(`${job.workplaceType || ''} ${job.categories && job.categories.commitment || ''} ${allLoc} ${job.text}`),
      source: 'lever',
      url: applyUrl,
      applyUrl,
      description: full,
      postedAt: job.createdAt ? new Date(job.createdAt).toISOString() : null,
      atsType: 'lever',
      atsJobId: job.id ? String(job.id) : null,
      boardToken: token,
    }));
  }
  return jobs;
}

function compensationRange(comp) {
  if (!comp || typeof comp !== 'object') return { salaryMin: null, salaryMax: null };
  const mins = [];
  const maxs = [];
  const tiers = comp.compensationTiers || [];
  for (const tier of tiers) {
    for (const component of tier.components || tier.tierComponents || []) {
      if (component.minValue != null) mins.push(Number(component.minValue));
      if (component.maxValue != null) maxs.push(Number(component.maxValue));
    }
  }
  const salaryMin = mins.length ? Math.round(Math.min(...mins.filter((n) => n > 0))) : null;
  const salaryMax = maxs.length ? Math.round(Math.max(...maxs.filter((n) => n > 0))) : null;
  return {
    salaryMin: salaryMin && salaryMin < 10000000 ? salaryMin : null,
    salaryMax: salaryMax && salaryMax < 10000000 ? salaryMax : null,
  };
}

function parseAshbyBoard(data, board) {
  const token = board.token;
  const company = (data && (data.name || data.organizationName)) || board.company || token;
  const jobs = [];
  for (const job of (data && data.jobs) || []) {
    const places = [job.location, job.address && job.address.postalAddress && job.address.postalAddress.addressLocality, ...(job.secondaryLocations || []).map((l) => (typeof l === 'string' ? l : l.location || ''))].filter(Boolean);
    const location = places[0] || '';
    if (places.length && !places.some((p) => isUsPosting(p))) continue;
    const applyUrl = job.applyUrl || job.jobUrl || '';
    if (!job.title || !applyUrl) continue;
    const description = htmlToText(job.descriptionPlain || job.descriptionHtml || '');
    const pay = compensationRange(job.compensation);
    jobs.push(baseJob({
      title: String(job.title).trim(),
      company,
      location,
      workType: job.isRemote ? 'remote' : workTypeFromText(`${job.workplaceType || ''} ${location} ${job.employmentType || ''}`),
      source: 'ashby',
      url: applyUrl,
      applyUrl,
      description,
      postedAt: job.publishedAt || job.publishedDate || null,
      salaryMin: pay.salaryMin,
      salaryMax: pay.salaryMax,
      atsType: 'ashby',
      atsJobId: job.id ? String(job.id) : null,
      boardToken: token,
    }));
  }
  return jobs;
}

module.exports = {
  htmlToText, decodeEntities, isUsPosting, parseGreenhouseBoard, parseLeverPostings, parseAshbyBoard, DESC_CAP,
};
