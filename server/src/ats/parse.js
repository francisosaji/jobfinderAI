'use strict';
/**
 * Pure parsers for the public Greenhouse, Lever, and Ashby job payloads.
 * Descriptions are kept in full (capped only to protect memory). US-first:
 * a posting that names a non-US country and no US location is dropped.
 */
const DESC_CAP = 50000;

const FOREIGN = /\b(united kingdom|\bu\.k\.\b|\buk\b|london|england|scotland|wales|ireland|dublin|canada|toronto|vancouver|montreal|india|noida|gurgaon|gurugram|mumbai|chennai|kolkata|bengaluru|bangalore|hyderabad|pune|germany|berlin|munich|france|paris|netherlands|amsterdam|australia|sydney|melbourne|singapore|japan|tokyo|brazil|s[aã]o paulo|mexico|spain|madrid|poland|warsaw|sweden|stockholm|norway|oslo|denmark|copenhagen|israel|tel aviv|china|beijing|shanghai|hong kong|taiwan|korea|seoul|uae|dubai|south africa|nigeria|kenya|philippines|vietnam|indonesia|thailand|new zealand|portugal|lisbon|italy|rome|milan|switzerland|zurich|austria|vienna|belgium|brussels|czech|prague|romania|ukraine|argentina|chile|colombia|peru|egypt|qatar|saudi|emea|apac|latam)\b/i;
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
  // A foreign city wins even when the line also says Remote ("Remote - Noida").
  if (FOREIGN.test(s) && !/\b(united states|u\.s\.a?\.?|\busa\b)\b/i.test(s)) return false;
  if (US.test(s)) return true;
  if (/remote/i.test(s)) return true;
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

function toAnnual(value, interval) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  const iv = String(interval || '').toLowerCase();
  if (/hour/.test(iv)) return n < 1000 ? Math.round(n * 2080) : Math.round(n);
  if (/month/.test(iv)) return n < 20000 ? Math.round(n * 12) : Math.round(n);
  if (/week/.test(iv)) return n < 5000 ? Math.round(n * 52) : Math.round(n);
  if (/day/.test(iv)) return n < 1500 ? Math.round(n * 260) : Math.round(n);
  if (n < 400) return Math.round(n * 2080);
  return Math.round(n);
}

function compensationRange(comp) {
  if (!comp || typeof comp !== 'object') return { salaryMin: null, salaryMax: null };
  const bands = [];
  const tiers = comp.compensationTiers || [];
  for (const tier of tiers) {
    for (const component of tier.components || tier.tierComponents || []) {
      const type = String(component.compensationType || component.type || '').toLowerCase();
      if (type && !/salary|base|wage/.test(type)) continue;
      const interval = component.interval || component.compensationInterval || '';
      const lo = toAnnual(component.minValue, interval);
      const hi = toAnnual(component.maxValue != null ? component.maxValue : component.minValue, interval);
      if (lo == null && hi == null) continue;
      const min = lo == null ? hi : (hi == null ? lo : Math.min(lo, hi));
      const max = lo == null ? hi : (hi == null ? lo : Math.max(lo, hi));
      if (max > min * 3) continue;
      bands.push([min, max]);
    }
  }
  const annual = bands.filter(([lo, hi]) => hi >= 30000 && hi <= 500000 && lo >= 15000);
  const pick = (annual.length ? annual : bands).sort((a, b) => b[0] - a[0])[0];
  if (!pick) return { salaryMin: null, salaryMax: null };
  return { salaryMin: pick[0], salaryMax: pick[1] };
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
