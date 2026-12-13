'use strict';
/**
 * Jobfinda AI — job boards + scan/match.
 *
 * Board registry: the 10 boards from the product spec + company career pages.
 * Real board scraping / official APIs are adapters: `BoardAdapter` below is
 * the interface. Production connectors need the applicant's own board
 * accounts and/or official APIs — boards do not allow third-party
 * credential-less submission, which is exactly why board postings return
 * `needs_account` at apply time (see apply.js).
 *
 * Out of the box the server scans the live public boards (LinkedIn guest
 * search, Dice, SimplyHired — see LIVE_PROVIDERS below) with no keys. If
 * every live board fails or returns nothing for a query, it falls back to
 * the deterministic demo/sample provider (DemoBoardProvider), whose jobs
 * are clearly labelled sample data (isSample: true). Swap in real adapters
 * for the blocked boards (Indeed, ZipRecruiter, Glassdoor, Monster,
 * Snagajob, CareerBuilder, USAJOBS) when their API keys are configured —
 * see BOARD_ACCESS for exactly what each one needs.
 */
const { getDb, uid, nowIso } = require('./db');

const BOARDS = [
  { id: 'linkedin', name: 'LinkedIn', applyType: 'board', url: 'https://www.linkedin.com/jobs' },
  { id: 'indeed', name: 'Indeed', applyType: 'board', url: 'https://www.indeed.com' },
  { id: 'ziprecruiter', name: 'ZipRecruiter', applyType: 'board', url: 'https://www.ziprecruiter.com' },
  { id: 'glassdoor', name: 'Glassdoor', applyType: 'board', url: 'https://www.glassdoor.com' },
  { id: 'monster', name: 'Monster', applyType: 'board', url: 'https://www.monster.com' },
  { id: 'simplyhired', name: 'SimplyHired', applyType: 'board', url: 'https://www.simplyhired.com' },
  { id: 'snagajob', name: 'Snagajob', applyType: 'board', url: 'https://www.snagajob.com' },
  { id: 'careerbuilder', name: 'CareerBuilder', applyType: 'board', url: 'https://www.careerbuilder.com' },
  { id: 'dice', name: 'Dice', applyType: 'board', url: 'https://www.dice.com' },
  { id: 'usajobs', name: 'USAJOBS', applyType: 'board', url: 'https://www.usajobs.gov' },
  { id: 'company', name: 'Company career pages', applyType: 'company', url: null },
];

/** Adapter interface: search({query, location, workType, limit}) -> Job[] */
class BoardAdapter {
  constructor(board) { this.board = board; }
  // eslint-disable-next-line no-unused-vars
  async search(_params) { throw new Error('BoardAdapter.search not implemented for ' + this.board.id); }
}

// Deterministic sample postings (clearly sample data) across boards.
const SAMPLE_JOBS = [
  { title: 'Customer Support Specialist', company: 'Northwind Retail', location: 'Remote (US)', workType: 'remote', salaryMin: 45000, salaryMax: 55000, source: 'indeed', applyType: 'board', url: 'https://www.indeed.com/viewjob?jk=sample-cs-001', description: 'Help customers by chat and email; CRM experience a plus.' },
  { title: 'Junior Software Engineer', company: 'Acme Labs', location: 'New York, NY', workType: 'hybrid', salaryMin: 75000, salaryMax: 95000, source: 'linkedin', applyType: 'board', url: 'https://www.linkedin.com/jobs/view/sample-swe-002', description: 'Build web features in JavaScript; 1+ years experience.' },
  { title: 'Registered Nurse — Med/Surg', company: 'Harbor General Hospital', location: 'Boston, MA', workType: 'onsite', salaryMin: 78000, salaryMax: 98000, source: 'ziprecruiter', applyType: 'board', url: 'https://www.ziprecruiter.com/jobs/sample-rn-003', description: 'Full-time med/surg nursing; active RN license required.' },
  { title: 'Marketing Coordinator', company: 'Brightline Media', location: 'Austin, TX', workType: 'hybrid', salaryMin: 52000, salaryMax: 64000, source: 'glassdoor', applyType: 'board', url: 'https://www.glassdoor.com/job/sample-mkt-004', description: 'Coordinate campaigns, social posts and email newsletters.' },
  { title: 'Warehouse Associate', company: 'Summit Logistics', location: 'Columbus, OH', workType: 'onsite', salaryMin: 38000, salaryMax: 46000, source: 'snagajob', applyType: 'board', url: 'https://www.snagajob.com/jobs/sample-wh-005', description: 'Pick, pack and ship orders; forklift certification a plus.' },
  { title: 'Data Analyst', company: 'Meridian Analytics', location: 'Remote (US)', workType: 'remote', salaryMin: 68000, salaryMax: 88000, source: 'dice', applyType: 'board', url: 'https://www.dice.com/jobs/sample-da-006', description: 'SQL and dashboards; turn data into decisions.' },
  { title: 'Administrative Assistant', company: 'City of Riverton', location: 'Riverton, NJ', workType: 'onsite', salaryMin: 42000, salaryMax: 52000, source: 'usajobs', applyType: 'board', url: 'https://www.usajobs.gov/job/sample-aa-007', description: 'Front-desk and scheduling support for a public agency.' },
  { title: 'Product Designer', company: 'Lumen Health', location: 'Remote (US)', workType: 'remote', salaryMin: 90000, salaryMax: 120000, source: 'company', applyType: 'company', url: 'https://careers.lumenhealth.example/jobs/sample-pd-008', description: 'Design patient-facing web experiences; portfolio required.' },
  { title: 'Support Engineer', company: 'Beacon Cloud', location: 'Denver, CO', workType: 'hybrid', salaryMin: 70000, salaryMax: 90000, source: 'company', applyType: 'ats', url: 'https://beaconcloud.example/careers/sample-se-009', description: 'Troubleshoot customer cloud deployments; on-call rotation.' },
  { title: 'Executive Assistant', company: 'Foundry Partners', location: 'Chicago, IL', workType: 'onsite', salaryMin: 60000, salaryMax: 75000, source: 'company', applyType: 'email', applyEmail: 'careers@foundrypartners.example', url: 'https://foundrypartners.example/careers/sample-ea-010', description: 'Support two partners; calendar, travel and inbox management.' },
  { title: 'Sales Associate', company: 'Northwind Retail', location: 'Dallas, TX', workType: 'onsite', salaryMin: 36000, salaryMax: 44000, source: 'monster', applyType: 'board', url: 'https://www.monster.com/jobs/sample-sa-011', description: 'In-store sales and customer service.' },
  { title: 'Content Writer', company: 'Brightline Media', location: 'Remote (US)', workType: 'remote', salaryMin: 50000, salaryMax: 65000, source: 'simplyhired', applyType: 'board', url: 'https://www.simplyhired.com/jobs/sample-cw-012', description: 'Write blog posts and guides; SEO basics helpful.' },
];

class DemoBoardProvider extends BoardAdapter {
  async search({ query, location, workType, limit = 20 } = {}) {
    const q = (query || '').toLowerCase();
    const loc = (location || '').toLowerCase();
    return SAMPLE_JOBS.filter((j) => {
      if (q && !(j.title + ' ' + j.company + ' ' + j.description).toLowerCase().includes(q)) return false;
      if (loc && !j.location.toLowerCase().includes(loc) && !j.location.toLowerCase().includes('remote')) return false;
      if (workType && workType !== 'any' && j.workType !== workType) return false;
      return true;
    }).slice(0, limit).map((j) => ({ ...j, isSample: true }));
  }
}

// ---------------------------------------------------------------------------
// LIVE board providers — real public job search pages, no API key needed.
// Verified 2026-12-12 from this server (HTTP 200 + real job listings):
//   LinkedIn — guest search API (jobs-guest/jobs/api/seeMoreJobPostings/search)
//   Dice     — public search page (job-search-job-card-link cards)
//   SimplyHired — public search page (/job/<id> links)
// Boards that CANNOT be scanned without credentials (verified: bot-blocked
// 403 / 401 / connection refused from this server):
//   Indeed, ZipRecruiter, Glassdoor, Monster, Snagajob, CareerBuilder —
//   Cloudflare / bot checks block unauthenticated scraping. They need an
//   official API key or a paid aggregator (see BOARD_ACCESS below).
//   USAJOBS — official API, but requires a free API key
//   (USAJOBS_API_KEY env, from https://developer.usajobs.gov/).
// Company career pages — no single public aggregator; each company ATS
// needs its own connector.
// Nothing here invents jobs: every returned job is parsed from the board's
// own live page and carries its real source + posting URL.
// ---------------------------------------------------------------------------
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const BOARD_ACCESS = {
  linkedin: { live: true, needs: null },
  dice: { live: true, needs: null },
  simplyhired: { live: true, needs: null },
  indeed: { live: false, needs: 'Official Indeed API key (or a paid aggregator such as SerpApi) — public pages return 403 bot-block.' },
  ziprecruiter: { live: false, needs: 'Official ZipRecruiter API key — public pages refuse the connection from this server.' },
  glassdoor: { live: false, needs: 'Official Glassdoor API key — public pages return 403 Cloudflare bot-block.' },
  monster: { live: false, needs: 'Official Monster API key — public pages return 403 bot-block.' },
  snagajob: { live: false, needs: 'Official Snagajob API key — public pages return 403 bot-block.' },
  careerbuilder: { live: false, needs: 'Official CareerBuilder API key — public pages return 403.' },
  usajobs: { live: false, needs: 'Free USAJOBS API key (USAJOBS_API_KEY env) from https://developer.usajobs.gov/ — API returns 401 without one.' },
  company: { live: false, needs: 'Per-company ATS connectors (Greenhouse/Lever/Workday) — no public aggregator.' },
};

async function fetchText(url, retries = 1) {
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Accept: 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  } catch (e) {
    // One retry on rate-limit / transient errors.
    if (retries > 0 && /429|5\d\d|timeout|timed out|fetch failed/i.test(String(e && e.message))) {
      await new Promise((res) => setTimeout(res, 1500));
      return fetchText(url, retries - 1);
    }
    throw e;
  }
}

function decodeEntities(s) {
  return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();
}

function workTypeFromText(t) {
  const s = (t || '').toLowerCase();
  if (s.includes('remote')) return 'remote';
  if (s.includes('hybrid')) return 'hybrid';
  if (s.includes('on-site') || s.includes('onsite')) return 'onsite';
  return null;
}

class LinkedInProvider extends BoardAdapter {
  async search({ query, location, limit = 20 } = {}) {
    const q = encodeURIComponent(query || '');
    const loc = encodeURIComponent(location && !/remote/i.test(location) ? location : '');
    let html = await fetchText(`https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${q}&location=${loc}&start=0`);
    // LinkedIn sometimes returns the markup with backslash-escaped quotes.
    html = html.replace(/\\"/g, '"');
    const jobs = [];
    for (const chunk of html.split('<li')) {
      const title = chunk.match(/base-search-card__title[^>]*>([^<]+)</);
      const link = chunk.match(/href="(https:\/\/www\.linkedin\.com\/jobs\/view\/[^"]+)"/);
      if (!title || !link) continue;
      const company = chunk.match(/base-search-card__subtitle[\s\S]*?<a[^>]*>([^<]+)</);
      const locM = chunk.match(/job-search-card__location[^>]*>([^<]+)</);
      const locText = locM ? decodeEntities(locM[1]) : '';
      jobs.push({
        title: decodeEntities(title[1]), company: company ? decodeEntities(company[1]) : 'LinkedIn posting',
        location: locText || 'See posting', workType: workTypeFromText(locText),
        salaryMin: null, salaryMax: null, source: 'linkedin', applyType: 'board',
        url: link[1].split('?')[0], description: `${decodeEntities(title[1])} — ${company ? decodeEntities(company[1]) : ''} (${locText})`.trim(), isSample: false,
      });
      if (jobs.length >= limit) break;
    }
    return jobs;
  }
}

class DiceProvider extends BoardAdapter {
  async search({ query, location, limit = 20 } = {}) {
    const q = encodeURIComponent(query || '');
    const loc = encodeURIComponent(location || '');
    const html = await fetchText(`https://www.dice.com/jobs?q=${q}&location=${loc}`);
    const jobs = [];
    for (const chunk of html.split('role="listitem"')) {
      const link = chunk.match(/data-testid="job-search-job-detail-link"[^>]*aria-label="([^"]+)"[^>]*href="(\/job-detail\/[a-f0-9-]+)"/)
        || chunk.match(/href="(\/job-detail\/[a-f0-9-]+)"[^>]*>\s*([^<]{3,90})/);
      if (!link) continue;
      const title = decodeEntities(link[1].startsWith('/') ? link[2] : link[1]);
      const id = link[1].startsWith('/') ? link[1] : link[2];
      const company = chunk.match(/data-testid="job-card-company-name"[^>]*title="([^"]+)"/);
      const locM = chunk.match(/class="mb-0 text-sm font-normal text-foreground-light">([^<]+)<!--/);
      const salM = chunk.match(/salary-label"[^>]*>([^<]+)</);
      let salaryMin = null, salaryMax = null;
      if (salM) {
        const nums = salM[1].replace(/,/g, '').match(/(\d+(?:\.\d+)?)/g);
        if (nums && nums.length >= 2) {
          salaryMin = Math.round(Number(nums[0]));
          salaryMax = Math.round(Number(nums[1]));
          // Dice sometimes lists hourly rates ("$20.00 - $100.00 per hour");
          // convert those to annual so they are not mistaken for $20/year.
          if (/hour/i.test(salM[1])) { salaryMin *= 2080; salaryMax *= 2080; }
        }
      }
      const locText = locM ? decodeEntities(locM[1]) : '';
      jobs.push({
        title, company: company ? decodeEntities(company[1]) : 'Dice posting',
        location: locText || 'See posting', workType: workTypeFromText(locText),
        salaryMin, salaryMax, source: 'dice', applyType: 'board',
        url: `https://www.dice.com${id}`, description: `${title} — ${company ? decodeEntities(company[1]) : ''} (${locText})`.trim(), isSample: false,
      });
      if (jobs.length >= limit) break;
    }
    return jobs;
  }
}

class SimplyHiredProvider extends BoardAdapter {
  async search({ query, location, limit = 20 } = {}) {
    const q = encodeURIComponent(query || '');
    const loc = encodeURIComponent(location || '');
    const html = await fetchText(`https://www.simplyhired.com/search?q=${q}&l=${loc}`);
    const jobs = [];
    const seen = new Set();
    for (const m of html.matchAll(/href="(\/job\/[A-Za-z0-9_-]+)"[^>]*>([^<]{3,90})/g)) {
      const id = m[1];
      if (seen.has(id)) continue;
      seen.add(id);
      const title = decodeEntities(m[2]);
      const tail = html.slice(m.index, m.index + 5000);
      const company = tail.match(/searchSerpJobCompany[^>]*>([^<]+)</);
      const locM = tail.match(/SerpJobLocation[^>]*>([^<]+)</);
      const locText = locM ? decodeEntities(locM[1]) : '';
      jobs.push({
        title, company: company ? decodeEntities(company[1]) : 'SimplyHired posting',
        location: locText || 'See posting', workType: workTypeFromText(locText),
        salaryMin: null, salaryMax: null, source: 'simplyhired', applyType: 'board',
        url: `https://www.simplyhired.com${id}`, description: `${title} — ${company ? decodeEntities(company[1]) : ''} (${locText})`.trim(), isSample: false,
      });
      if (jobs.length >= limit) break;
    }
    return jobs;
  }
}

const LIVE_PROVIDERS = [
  new LinkedInProvider({ id: 'linkedin', name: 'LinkedIn' }),
  new DiceProvider({ id: 'dice', name: 'Dice' }),
  new SimplyHiredProvider({ id: 'simplyhired', name: 'SimplyHired' }),
];

let lastScanStatus = [];
function getLastScanStatus() { return lastScanStatus; }

function getProvider() {
  // Default is live scanning (see LIVE_PROVIDERS); JOB_PROVIDER=demo forces
  // the deterministic sample provider (used by the smoke test).
  if (process.env.JOB_PROVIDER === 'demo') return new DemoBoardProvider({ id: 'demo', name: 'Demo provider' });
  return { search: async (params) => scanLive(params) };
}

/** Run every live board provider in parallel; returns { jobs, status }. */
async function scanLive(params = {}) {
  const settled = await Promise.allSettled(
    LIVE_PROVIDERS.map(async (p) => {
      try {
        return { board: p.board.id, jobs: await p.search(params) };
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        err.board = p.board.id;
        throw err;
      }
    }),
  );
  const jobs = [];
  const status = [];
  for (const r of settled) {
    if (r.status === 'fulfilled') {
      jobs.push(...r.value.jobs);
      status.push({ board: r.value.board, status: 'live', count: r.value.jobs.length });
    } else {
      const board = (r.reason && r.reason.board) || 'unknown';
      status.push({ board, status: 'error', count: 0, error: String((r.reason && r.reason.message) || r.reason) });
    }
  }
  // Boards that cannot be scanned without credentials are reported, not
  // silently skipped, so the caller can see what is missing.
  for (const [id, info] of Object.entries(BOARD_ACCESS)) {
    if (!info.live && !status.some((s) => s.board === id)) {
      status.push({ board: id, status: 'unavailable', count: 0, needs: info.needs });
    }
  }
  return { jobs, status };
}

/** Match score 0-100. Any dealbreaker hit => score 0 and excluded. */
function scoreJob(job, profile = {}) {
  const dealbreakers = profile.dealbreakers || [];
  const text = `${job.title} ${job.company} ${job.location} ${job.description || ''}`.toLowerCase();
  for (const d of dealbreakers) {
    if (d && text.includes(String(d).toLowerCase())) return { score: 0, excluded: true, reason: `dealbreaker: ${d}` };
  }
  let score = 50;
  const mustHaves = profile.mustHaves || profile.must_haves || [];
  for (const m of mustHaves) if (m && text.includes(String(m).toLowerCase())) score += 8;
  if (profile.roleTitle && job.title.toLowerCase().includes(profile.roleTitle.toLowerCase())) score += 15;
  if (profile.location && job.location && job.location.toLowerCase().includes(profile.location.toLowerCase())) score += 10;
  if (profile.workType && profile.workType !== 'any' && job.workType === profile.workType) score += 8;
  if (profile.salaryMin && job.salaryMax && job.salaryMax >= profile.salaryMin) score += 5;
  if (profile.salaryMax && job.salaryMin && job.salaryMin <= profile.salaryMax) score += 2;
  return { score: Math.max(0, Math.min(100, score)), excluded: false, reason: null };
}

/** Scan boards, dedupe by posting URL / external job ID, persist, return jobs. */
async function scanJobs(params = {}, profile = {}) {
  let found;
  if (process.env.JOB_PROVIDER === 'demo') {
    found = await new DemoBoardProvider({ id: 'demo', name: 'Demo provider' }).search(params);
    lastScanStatus = [{ board: 'demo', status: 'sample', count: found.length }];
  } else {
    const live = await scanLive(params);
    found = live.jobs;
    lastScanStatus = live.status;
    if (found.length === 0) {
      // Every live board failed or returned nothing for this query — fall
      // back to the clearly-labelled sample provider so the app still
      // works offline instead of showing a dead end.
      found = await new DemoBoardProvider({ id: 'demo', name: 'Demo provider' }).search(params);
      lastScanStatus = [...live.status, { board: 'demo', status: 'sample-fallback', count: found.length }];
    }
  }
  const d = getDb();
  const seen = new Set();
  const out = [];
  for (const j of found) {
    const key = j.url;
    if (seen.has(key)) continue;
    seen.add(key);
    const { score, excluded } = scoreJob(j, profile);
    if (excluded) continue;
    const minMatch = params.minMatch != null ? params.minMatch : 0;
    if (score < minMatch) continue;
    const existing = d.prepare('SELECT * FROM jobs WHERE url=?').get(j.url);
    let row;
    if (existing) {
      d.prepare('UPDATE jobs SET match_score=? WHERE id=?').run(score, existing.id);
      row = { ...existing, match_score: score };
    } else {
      const id = uid('job_');
      d.prepare(`INSERT INTO jobs (id, external_id, source, title, company, location, work_type,
        salary_min, salary_max, description, url, apply_type, apply_email, match_score, raw_json)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        id, j.url, j.source, j.title, j.company, j.location || null, j.workType || null,
        j.salaryMin || null, j.salaryMax || null, j.description || null, j.url,
        j.applyType || 'company', j.applyEmail || null, score, JSON.stringify(j));
      row = d.prepare('SELECT * FROM jobs WHERE id=?').get(id);
    }
    out.push(serializeJob(row));
  }
  return out;
}

function serializeJob(row) {
  if (!row) return null;
  let isSample = false;
  try { isSample = !!JSON.parse(row.raw_json || '{}').isSample; } catch { /* ignore */ }
  return {
    id: row.id, externalId: row.external_id, source: row.source, title: row.title,
    company: row.company, location: row.location, workType: row.work_type,
    salaryMin: row.salary_min, salaryMax: row.salary_max, description: row.description,
    url: row.url, applyType: row.apply_type, applyEmail: row.apply_email,
    matchScore: row.match_score, postedAt: row.posted_at, createdAt: row.created_at, isSample,
  };
}

function listJobs({ limit = 50, offset = 0, source, minMatch } = {}) {
  const d = getDb();
  const where = [];
  const args = [];
  if (source) { where.push('source=?'); args.push(source); }
  if (minMatch != null) { where.push('match_score>=?'); args.push(minMatch); }
  const clause = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const rows = d.prepare(`SELECT * FROM jobs ${clause} ORDER BY match_score DESC, created_at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
  return rows.map(serializeJob);
}

module.exports = { BOARDS, BoardAdapter, DemoBoardProvider, getProvider, scoreJob, scanJobs, listJobs, serializeJob, SAMPLE_JOBS, getLastScanStatus, BOARD_ACCESS };
