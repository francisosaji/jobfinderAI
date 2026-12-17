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
const { extraProviders, unavailableSourceStatus } = require('./jobSources');
const { expandTitleQueries, titleMatchesFamily, handsOnAdjustment, isForeignPlace } = require('./searchExpand');
const { annotateJob, findAtsLink, atsInfoFromText } = require('./ats/detect');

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
  { title: 'System Administrator', company: 'Harbor Tech', location: 'Remote (US)', workType: 'remote', salaryMin: null, salaryMax: null, source: 'dice', applyType: 'board', url: 'https://www.dice.com/jobs/sample-sysadmin-013', description: 'Windows and cloud systems administration for a distributed team.' },
  { title: 'IT Support Specialist', company: 'Northline Systems', location: 'Remote (US)', workType: 'remote', salaryMin: 82000, salaryMax: 96000, source: 'linkedin', applyType: 'board', url: 'https://www.linkedin.com/jobs/view/sample-its-014', description: 'IT support for remote staff; ticketing and endpoint troubleshooting.' },
  { title: 'Help Desk Analyst', company: 'Beacon Cloud', location: 'Remote (US)', workType: 'remote', salaryMin: null, salaryMax: null, source: 'simplyhired', applyType: 'board', url: 'https://www.simplyhired.com/jobs/sample-hd-015', description: 'Help desk coverage for internal tools and account access.' },
  { title: 'Security Analyst', company: 'Meridian Analytics', location: 'Remote (US)', workType: 'remote', salaryMin: null, salaryMax: null, source: 'dice', applyType: 'board', url: 'https://www.dice.com/jobs/sample-secan-016', description: 'Monitor alerts and investigate security incidents.' },
  { title: 'SOC Analyst', company: 'Lumen Health', location: 'Remote (US)', workType: 'remote', salaryMin: 95000, salaryMax: 125000, source: 'linkedin', applyType: 'board', url: 'https://www.linkedin.com/jobs/view/sample-soc-017', description: 'SOC monitoring, SIEM, and incident response.' },
  { title: 'Cloud Security Engineer', company: 'Beacon Cloud', location: 'Seattle, WA', workType: 'hybrid', salaryMin: 110000, salaryMax: 140000, source: 'dice', applyType: 'board', url: 'https://www.dice.com/jobs/sample-csec-018', description: 'Cloud security engineering; hybrid schedule in Seattle.' },
  { title: 'Junior Cybersecurity Analyst', company: 'Northwind Retail', location: 'Remote (US)', workType: 'remote', salaryMin: 45000, salaryMax: 55000, source: 'indeed', applyType: 'board', url: 'https://www.indeed.com/viewjob?jk=sample-cyber-019', description: 'Entry-level cybersecurity monitoring. Pay is below a senior floor.' },
];

class DemoBoardProvider extends BoardAdapter {
  async search(params = {}) {
    const { query, location, workType, limit = 20 } = params;
    const q = (query || '').toLowerCase();
    const loc = (location || '').toLowerCase();
    return SAMPLE_JOBS.filter((j) => {
      if (q && !(j.title + ' ' + j.company + ' ' + j.description).toLowerCase().includes(q)) return false;
      if (loc && !j.location.toLowerCase().includes(loc) && !j.location.toLowerCase().includes('remote')) return false;
      const want = params.relaxWorkType ? 'any' : normalizeWorkType(workType);
      if (want !== 'any' && j.workType !== want) return false;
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

function postedFromChunk(chunk) {
  const iso = String(chunk || '').match(/datetime="([^"]+)"/i) || String(chunk || '').match(/(\d{4}-\d{2}-\d{2}(?:T[^"<\s]+)?)/);
  if (!iso) return null;
  const d = new Date(iso[1]);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function normalizeWorkType(w) {
  const v = String(w || '').toLowerCase();
  if (!v || v === 'any') return 'any';
  if (v.includes('remote')) return 'remote';
  if (v.includes('hybrid')) return 'hybrid';
  if (v.includes('site') || v.includes('onsite') || v.includes('office')) return 'onsite';
  return v;
}

/** Annualize hourly/monthly figures and drop bands that mix units. */
function cleanSalary(min, max) {
  const annual = (n) => {
    const v = Number(n);
    if (!Number.isFinite(v) || v <= 0) return null;
    if (v < 400) return Math.round(v * 2080);
    if (v < 8000) return Math.round(v * 12);
    return Math.round(v);
  };
  let a = annual(min);
  let b = annual(max);
  if (a != null && b != null && a > b) { const swap = a; a = b; b = swap; }
  // $28,560–$178,500 is an hourly figure annualized next to a yearly max.
  if (a != null && b != null && (b > a * 3 || (a < 30000 && b > 140000))) {
    return { salaryMin: null, salaryMax: null };
  }
  return { salaryMin: a, salaryMax: b };
}

/** Drop cards with an empty title, a punctuation-only company, or no location. */
function isJunkJob(j) {
  const company = String(j.company || '').trim();
  const title = String(j.title || '').trim();
  const location = String(j.location || '').trim();
  if (title.length < 2) return true;
  if (!company || /^[\s()[\]{}\-–—.,/|]+$/.test(company)) return true;
  if (!location || /^[\s()[\]{}\-–—.,/|]+$/.test(location)) return true;
  if (/^see posting$/i.test(location) && /(posting|unknown|n\/a)$/i.test(company)) return true;
  return false;
}

function normalizeIncoming(j) {
  const tagged = annotateJob(j);
  const salary = cleanSalary(tagged.salaryMin, tagged.salaryMax);
  const title = String(tagged.title || '').trim();
  let description = String(tagged.description || '').trim();
  // Providers used to synthesize "Title — Company (Location)", which the
  // card then rendered again under the title. Keep only a real description.
  if (description && title && description.toLowerCase().startsWith(title.toLowerCase()) && description.length < title.length + 90 && !description.includes('\n')) {
    description = '';
  }
  let postedAt = tagged.postedAt || null;
  if (postedAt) {
    const d = new Date(postedAt);
    postedAt = Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return {
    ...tagged,
    title,
    company: String(tagged.company || '').trim(),
    location: String(tagged.location || '').trim(),
    description,
    postedAt,
    salaryMin: salary.salaryMin,
    salaryMax: salary.salaryMax,
    workType: tagged.workType || workTypeFromText(`${tagged.location || ''} ${tagged.title || ''}`),
  };
}

function dedupeKey(j) {
  const n = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `${n(j.title)}|${n(j.company)}|${n(j.location)}`;
}

function richness(row) {
  return Math.min(row.description ? row.description.length : 0, 4000)
    + (row.postedAt ? 80 : 0)
    + (row.salaryMax ? 10 : 0)
    + (row.canAutoSubmit ? 5000 : 0)
    + (row.atsType ? 1000 : 0);
}

function absorbAts(winner, other) {
  if (!winner || !other) return winner;
  if (other.atsType && (!winner.atsType || (other.canAutoSubmit && !winner.canAutoSubmit))) {
    // Keep the board posting URL so the card can show both links: the
    // board posting ("View posting") and the ATS form ("Open application
    // form"). Without this the board URL is lost when the ATS copy wins.
    if (!winner.listingUrl && winner.url && winner.url !== other.applyUrl) winner.listingUrl = winner.url;
    if (other.listingUrl && !winner.listingUrl) winner.listingUrl = other.listingUrl;
    winner.atsType = other.atsType;
    winner.applyUrl = other.applyUrl || winner.applyUrl;
    winner.canAutoSubmit = !!other.canAutoSubmit;
    winner.atsJobId = other.atsJobId || winner.atsJobId;
    winner.boardToken = other.boardToken || winner.boardToken;
    winner.applyType = 'ats';
    winner.submitMode = other.canAutoSubmit ? 'ats' : (other.submitMode || 'user');
    if (other.applyUrl) winner.url = other.applyUrl;
    if (other.canAutoSubmit && other.source) winner.source = other.source;
  }
  if ((other.description || '').length > (winner.description || '').length) winner.description = other.description;
  return winner;
}

function dedupeJobs(jobs) {
  const byKey = new Map();
  for (const j of jobs) {
    const key = dedupeKey(j);
    const prev = byKey.get(key);
    if (!prev || richness(j) > richness(prev)) {
      absorbAts(j, prev);
      byKey.set(key, j);
    } else {
      absorbAts(prev, j);
    }
  }
  return [...byKey.values()];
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
        url: link[1].split('?')[0], description: '', postedAt: postedFromChunk(chunk), isSample: false,
        applyUrl: findAtsLink(chunk) || undefined,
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
        url: `https://www.dice.com${id}`, description: '', postedAt: postedFromChunk(chunk), isSample: false,
        applyUrl: findAtsLink(chunk) || undefined,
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
        url: `https://www.simplyhired.com${id}`, description: '', postedAt: postedFromChunk(tail), isSample: false,
        applyUrl: findAtsLink(tail) || undefined,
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

function allProviders() {
  return [...LIVE_PROVIDERS, ...extraProviders()];
}

function getProvider() {
  // Default is live scanning (see LIVE_PROVIDERS); JOB_PROVIDER=demo forces
  // the deterministic sample provider (used by the smoke test).
  if (process.env.JOB_PROVIDER === 'demo') return new DemoBoardProvider({ id: 'demo', name: 'Demo provider' });
  return { search: async (params) => scanLive(params) };
}

const BOARD_LABELS = {
  linkedin: 'LinkedIn', dice: 'Dice', simplyhired: 'SimplyHired', indeed: 'Indeed',
  greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', jsearch: 'JSearch', theirstack: 'TheirStack',
};

function boardErrorMessage(boardId, err) {
  const name = BOARD_LABELS[boardId] || boardId;
  const msg = String((err && err.message) || err || '');
  if (/didn't respond/i.test(msg)) return msg;
  if (/timeout|aborted|timed out|fetch failed|ECONN|ENOTFOUND|EAI_|network|HTTP 5|429|HTTP 403|HTTP 401/i.test(msg)) {
    return `${name} didn't respond this time; try again in a moment`;
  }
  return msg || `${name} didn't respond this time; try again in a moment`;
}

/** Run live board providers in parallel. params.board limits the scan to one source. */
async function scanLive(params = {}) {
  const only = params.board ? String(params.board).toLowerCase() : '';
  const providers = allProviders().filter((p) => !only || p.board.id === only);
  const settled = await Promise.allSettled(
    providers.map(async (p) => {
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
      status.push({ board, status: 'error', count: 0, error: boardErrorMessage(board, r.reason) });
    }
  }
  if (!only) {
    for (const [id, info] of Object.entries(BOARD_ACCESS)) {
      if (!info.live && !status.some((s) => s.board === id)) {
        status.push({ board: id, status: 'unavailable', count: 0, needs: info.needs });
      }
    }
    for (const extra of unavailableSourceStatus()) {
      if (!status.some((s) => s.board === extra.board)) status.push(extra);
    }
  }
  return { jobs, status };
}

const ROLE_STOP = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'for', 'to', 'in', 'on', 'at', 'with', 'job', 'jobs', 'role', 'roles', 'position', 'positions']);
const ROLE_SYNONYMS = {
  nurse: ['rn', 'nursing'],
  rn: ['nurse', 'nursing'],
  nursing: ['nurse', 'rn'],
  developer: ['engineer'],
  engineer: ['developer'],
  support: ['helpdesk', 'help'],
  it: ['technical'],
};

function roleTokens(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9+#]+/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !ROLE_STOP.has(w));
}

function tokenHits(token, hayTokens, hay) {
  if (hayTokens.has(token) || hay.includes(token)) return true;
  return (ROLE_SYNONYMS[token] || []).some((s) => hayTokens.has(s) || hay.includes(s));
}

/** Match score 0-100. Role and location dominate. Any dealbreaker hit => excluded. */
function listingConflict(job, profile = {}, automatic = false) {
  if (job.isSample && process.env.JOB_PROVIDER !== 'demo') return 'sample';
  const posted = Date.parse(job.postedAt || '');
  if (automatic && (!Number.isFinite(posted) || job.isSample)) return 'unverified listing';
  if (posted < Date.now() - 30 * 86400000 || posted > Date.now() + 86400000) return 'outside posting window';
  const remote = profile.workType === 'remote' || /^remote\b/i.test(profile.location || '');
  const text = [job.title, job.description, ...(job.atsQuestions || []).map(q => q.label)].join(' ');
  if (/applications? (?:are )?closed|no longer accepting applications|position has been filled/i.test(text)) return 'closed';
  if (remote && (/\bhybrid\b|(?:office|on.site).{0,55}(?:days? (?:a|per) week|required|requirement)|(?:days? (?:a|per) week|required).{0,55}(?:office|on.site)/i.test(text) ||
    ['hybrid','onsite'].includes(job.workType) || (automatic && job.workType !== 'remote'))) return 'office attendance';
  if (automatic && profile.workType && profile.workType !== 'any' && job.workType !== profile.workType) return 'work arrangement';
  if (automatic && !remote && profile.location && !(job.location || '').toLowerCase().includes(profile.location.split(',')[0].toLowerCase())) return 'location';
  if (profile.salaryMin && ((job.salaryMax && job.salaryMax < profile.salaryMin) || (automatic && !(job.salaryMin >= profile.salaryMin)))) return 'salary';
  if (automatic && (profile.mustHaves || []).some(term => !text.toLowerCase().includes(String(term).toLowerCase()))) return 'missing requirement';
  return null;
}

function scoreJob(job, profile = {}) {
  const conflict = listingConflict(job, profile);
  if (conflict) return { score: 0, excluded: true, reason: conflict, reasons: [] };
  const dealbreakers = profile.dealbreakers || [];
  const text = `${job.title} ${job.company} ${job.location} ${job.description || ''}`.toLowerCase();
  for (const d of dealbreakers) {
    if (d && text.includes(String(d).toLowerCase())) return { score: 0, excluded: true, reason: `dealbreaker: ${d}`, reasons: [] };
  }
  let score = 15;
  // Why this score: short, human-readable reasons shown under the match
  // pill on the Jobs card, so a percentage is never unexplained.
  const reasons = [];
  const wanted = roleTokens(profile.roleTitle || profile.query || '');
  const titleHay = String(job.title || '').toLowerCase();
  const titleTokens = new Set(roleTokens(job.title));
  if (wanted.length) {
    const hits = wanted.filter((t) => tokenHits(t, titleTokens, titleHay));
    const ratio = hits.length / wanted.length;
    const queryText = profile.roleTitle || profile.query || '';
    const related = titleMatchesFamily(job.title, queryText);
    if (ratio === 1) { score += 50; reasons.push(`Title matches “${queryText.trim()}”`); }
    else if (ratio >= 0.5 || related) { score += 32; reasons.push(`Title is closely related to “${queryText.trim()}”`); }
    else if (hits.length > 0) { score += 12; reasons.push(`Title shares “${hits.join('", "')}” with your search`); }
    else { score -= 35; reasons.push('Title does not match your search'); }
  }
  const wantLoc = String(profile.location || '').trim();
  const jobLoc = String(job.location || '');
  const wantRemote = profile.workType === 'remote' || /^remote\b/i.test(wantLoc);
  const jobRemote = job.workType === 'remote' || /remote/i.test(jobLoc);
  if (wantLoc && !/^remote\b/i.test(wantLoc)) {
    const city = wantLoc.split(',')[0].trim().toLowerCase();
    if (city && jobLoc.toLowerCase().includes(city)) { score += 28; reasons.push(`In ${wantLoc.split(',')[0].trim()}`); }
    else if (jobRemote && !wantRemote) { score -= 22; reasons.push('Remote, but you searched a place'); }
    else { score -= 16; reasons.push(`Not in ${wantLoc.split(',')[0].trim()}`); }
  } else if (wantRemote && jobRemote) { score += 12; reasons.push('Remote, as you wanted'); }
  const wantType = normalizeWorkType(profile.workType);
  const gotType = normalizeWorkType(job.workType);
  if (wantType !== 'any') {
    if (gotType === wantType) { score += 8; reasons.push(`${gotType === 'remote' ? 'Remote' : gotType === 'hybrid' ? 'Hybrid' : 'On-site'} work type`); }
    else if (gotType !== 'any') { score -= 8; reasons.push(`Work type is ${gotType}, not ${wantType}`); }
  }
  const mustHaves = profile.mustHaves || profile.must_haves || [];
  for (const m of mustHaves) if (m && text.includes(String(m).toLowerCase())) { score += 4; reasons.push(`Mentions “${m}”`); }
  if (profile.salaryMin && job.salaryMax && job.salaryMax >= profile.salaryMin) { score += 3; reasons.push('Pay meets your minimum'); }
  const queryText = profile.roleTitle || profile.query || '';
  score += handsOnAdjustment(job.title, queryText);
  if ((profile.workType === 'remote' || /^remote\b/i.test(String(profile.location || ''))) && isForeignPlace(job.location)) {
    score -= 24;
    reasons.push('Outside the US');
  }
  return { score: Math.max(0, Math.min(100, Math.round(score))), excluded: false, reason: null, reasons };
}

function scoringProfile(params, profile) {
  const query = String(params.query || '').trim();
  const location = String(params.location || '').trim();
  const workType = normalizeWorkType(params.workType && params.workType !== 'any' ? params.workType : (profile.workType || 'any'));
  return {
    ...profile,
    roleTitle: query || profile.roleTitle || '',
    location: location || profile.location || '',
    workType,
  };
}

function findExistingJob(d, job) {
  if (job.url) {
    const byUrl = d.prepare('SELECT * FROM jobs WHERE url=?').get(job.url);
    if (byUrl) return byUrl;
  }
  const key = dedupeKey(job);
  try {
    return d.prepare('SELECT * FROM jobs WHERE dedupe_key=?').get(key) || null;
  } catch {
    return null;
  }
}

function rankAndFilter(jobs, scoring, minMatch) {
  const ranked = [];
  for (const job of jobs) {
    const { score, excluded, reasons } = scoreJob(job, scoring);
    if (excluded) continue;
    if (score < minMatch) continue;
    // A real role query should not keep cards that share no title terms.
    if (scoring.roleTitle && roleTokens(scoring.roleTitle).length && score < 25) continue;
    ranked.push({ ...job, matchScore: score, matchReasons: reasons || [] });
  }
  ranked.sort((a, b) => b.matchScore - a.matchScore
    || (b.canAutoSubmit === true) - (a.canAutoSubmit === true)
    || String(a.title).localeCompare(String(b.title)));
  return ranked;
}

function mergeScanStatus(batches) {
  const map = new Map();
  for (const batch of batches) {
    for (const row of batch.status || []) {
      const prev = map.get(row.board);
      if (!prev) {
        map.set(row.board, { ...row });
        continue;
      }
      if (row.status === 'live') {
        prev.status = 'live';
        prev.count = (prev.count || 0) + (row.count || 0);
        delete prev.error;
      } else if ((row.status === 'sample' || row.status === 'sample-fallback') && prev.status !== 'live') {
        prev.status = row.status;
        prev.count = (prev.count || 0) + (row.count || 0);
      }
    }
  }
  return [...map.values()];
}

async function mapPool(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) || 0 }, async () => {
    while (cursor < items.length) {
      const i = cursor;
      cursor += 1;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

async function fetchOneQuery(params) {
  const demo = new DemoBoardProvider({ id: 'demo', name: 'Demo provider' });
  if (process.env.JOB_PROVIDER === 'demo') {
    const raw = await demo.search(params);
    return { raw, usedSample: true, status: [{ board: 'demo', status: 'sample', count: raw.length }] };
  }
  const live = await scanLive(params);
  return { raw: live.jobs, usedSample: false, status: live.status };
}

/** Scan boards, drop junk, dedupe by company+title+location, rank, persist.
 * Related titles are queried too (cybersecurity -> security analyst, and so on)
 * and scored against the original phrase. */
async function scanJobs(params = {}, profile = {}) {
  const originalQuery = String(params.query || '');
  const expanded = (!params.singleQuery && !params.board) ? expandTitleQueries(originalQuery) : [];
  const queries = expanded.length ? expanded : [originalQuery];
  let raw = [];
  if (queries.length <= 1) {
    const one = await fetchOneQuery({ ...params, query: queries[0] });
    raw = one.raw;
    lastScanStatus = one.status;

  } else {
    const batches = await mapPool(queries, 4, (query) => fetchOneQuery({ ...params, query, singleQuery: true }));
    raw = batches.flatMap((batch) => batch.raw);
    lastScanStatus = mergeScanStatus(batches);

  }
  const scoring = scoringProfile({ ...params, query: originalQuery }, profile);
  const minMatch = params.minMatch != null ? params.minMatch : 0;
  let prepared = dedupeJobs(raw.map(normalizeIncoming).filter((j) => !isJunkJob(j) && j.url));
  let ranked = rankAndFilter(prepared, scoring, minMatch);

  const d = getDb();
  const seen = new Set();
  const out = [];
  for (const j of ranked) {
    const key = dedupeKey(j);
    if (seen.has(key) || seen.has(j.url)) continue;
    seen.add(key);
    seen.add(j.url);
    const score = j.matchScore;
    const existing = findExistingJob(d, j);
    let row;
    if (existing) {
      let prev = {};
      try { prev = JSON.parse(existing.raw_json || '{}'); } catch { prev = {}; }
      const adopt = !!(j.atsType && (!prev.atsType || (j.canAutoSubmit && !prev.canAutoSubmit)));
      const description = (j.description || '').length >= String(existing.description || '').length ? (j.description || null) : existing.description;
      const raw = { ...prev, ...j, description: description || j.description || '' };
      d.prepare(`UPDATE jobs SET match_score=?, description=?, posted_at=COALESCE(?, posted_at), dedupe_key=?, company=?, location=?, salary_min=?, salary_max=?,
        source=?, url=?, apply_type=?, external_id=?, raw_json=? WHERE id=?`)
        .run(
          score, description, j.postedAt || null, key, j.company, j.location || null, j.salaryMin, j.salaryMax,
          adopt ? j.source : existing.source,
          adopt ? j.url : existing.url,
          adopt ? (j.applyType || existing.apply_type) : existing.apply_type,
          adopt ? j.url : existing.external_id,
          JSON.stringify(raw),
          existing.id,
        );
      row = d.prepare('SELECT * FROM jobs WHERE id=?').get(existing.id);
    } else {
      const id = uid('job_');
      d.prepare(`INSERT INTO jobs (id, external_id, source, title, company, location, work_type,
        salary_min, salary_max, description, url, apply_type, apply_email, posted_at, match_score, raw_json, dedupe_key)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        id, j.url, j.source, j.title, j.company, j.location || null, j.workType || null,
        j.salaryMin, j.salaryMax, j.description || null, j.url,
        j.applyType || 'company', j.applyEmail || null, j.postedAt || null, score, JSON.stringify(j), key);
      row = d.prepare('SELECT * FROM jobs WHERE id=?').get(id);
    }
    const serialized = serializeJob(row);
    serialized.matchScore = score;
    out.push(serialized);
  }
  return out;
}

function serializeJob(row) {
  if (!row) return null;
  let raw = {};
  try { raw = JSON.parse(row.raw_json || '{}'); } catch { /* ignore */ }
  const salary = cleanSalary(row.salary_min, row.salary_max);
  // Dead-posting flag: the listing text itself says applications are
  // closed / the role is filled. This is a text signal, not a live fetch
  // of the employer link — the card says "may be closed" for that reason.
  const listingText = `${row.title || ''} ${row.description || ''}`;
  const closed = /applications? (?:are )?closed|no longer accepting applications|position has been filled|this (?:job|position) (?:is|has been) closed/i.test(listingText);
  // Two links, never one pretending to be the other: when a board posting
  // was routed to an ATS form, `url` is the board posting ("View
  // posting") and `applyUrl` is the ATS form ("Open application form").
  // ATS-sourced jobs have no separate board URL, so both are the form.
  const listingUrl = raw.listingUrl || null;
  return {
    id: row.id, externalId: row.external_id, source: row.source, title: row.title,
    company: row.company, location: row.location, workType: row.work_type,
    salaryMin: salary.salaryMin, salaryMax: salary.salaryMax, description: row.description,
    url: listingUrl || row.url, listingUrl, applyType: row.apply_type, applyEmail: row.apply_email,
    matchScore: row.match_score, matchReasons: Array.isArray(raw.matchReasons) ? raw.matchReasons : [],
    closed,
    postedAt: row.posted_at, createdAt: row.created_at,
    isSample: !!raw.isSample, submitMode: raw.submitMode || null,
    atsType: raw.atsType || (['greenhouse', 'lever', 'ashby'].includes(row.source) ? row.source : null),
    applyUrl: raw.applyUrl || null,
    atsJobId: raw.atsJobId || null,
    boardToken: raw.boardToken || null,
    autoSubmitEnabled: require('./ats/submit').autoSubmitEnabled(),
    canAutoSubmit: raw.canAutoSubmit === true || (
      ['greenhouse', 'lever', 'ashby'].includes(raw.atsType || row.source) && raw.canAutoSubmit !== false && raw.atsType !== 'workday'
    ),
  };
}

const BOARD_SOURCES = new Set(['linkedin', 'indeed', 'ziprecruiter', 'glassdoor', 'monster', 'simplyhired', 'snagajob', 'careerbuilder', 'dice', 'usajobs']);

/**
 * A board-sourced job (LinkedIn / Indeed / Dice / …) whose posting page
 * links out to a live ATS form (Greenhouse / Lever / Ashby / Workday)
 * should be routed through the ATS adapter, not left on the board path
 * saying "Auto-apply unavailable". Fetch the board posting page once,
 * look for an ATS link, and persist the routing when one is found.
 * Returns the updated serialized job, or null when nothing changed:
 * already routed, a sample job, not a board posting, the page did not
 * answer, or the page has no ATS link — in all of those cases the job
 * honestly stays on the board path ("needs your board account / finish
 * on the employer site"). Never throws: a failed lookup must not break
 * preparing or submitting an application.
 */
async function resolveJobAts(jobRow, { fetchFn = null } = {}) {
  if (!jobRow || !jobRow.id) return null;
  let raw = {};
  try { raw = JSON.parse(jobRow.raw_json || '{}'); } catch { raw = {}; }
  if (raw.atsType || raw.isSample) return null;
  if (jobRow.apply_type !== 'board' && !BOARD_SOURCES.has(String(jobRow.source || '').toLowerCase())) return null;
  const postingUrl = jobRow.url;
  if (!postingUrl || !/^https?:\/\//i.test(postingUrl)) return null;
  let html;
  try {
    html = fetchFn ? await fetchFn(postingUrl) : await fetchText(postingUrl);
  } catch { return null; }
  const info = atsInfoFromText(html);
  if (!info) return null;
  const merged = {
    ...raw,
    atsType: info.atsType,
    boardToken: info.token,
    atsJobId: info.jobId || raw.atsJobId || null,
    applyUrl: info.applyUrl,
    canAutoSubmit: info.canAutoSubmit,
    applyType: 'ats',
    submitMode: info.canAutoSubmit ? 'ats' : 'user',
    listingUrl: postingUrl,
  };
  const d = getDb();
  d.prepare('UPDATE jobs SET raw_json=? WHERE id=?').run(JSON.stringify(merged), jobRow.id);
  const updated = d.prepare('SELECT * FROM jobs WHERE id=?').get(jobRow.id);
  return serializeJob(updated);
}

function listJobs({ limit = 50, offset = 0, source, minMatch } = {}) {
  const d = getDb();
  const where = [];
  const args = [];
  if (source) { where.push('source=?'); args.push(source); }
  if (minMatch != null) { where.push('match_score>=?'); args.push(minMatch); }
  const clause = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const rows = d.prepare(`SELECT * FROM jobs ${clause} ORDER BY match_score DESC, created_at DESC LIMIT ? OFFSET ?`).all(...args, Math.min(limit, 200), offset);
  const jobs = [];
  const seen = new Set();
  for (const row of rows) {
    const job = serializeJob(row);
    if (!job || isJunkJob(job)) continue;
    const key = dedupeKey(job);
    if (seen.has(key)) continue;
    seen.add(key);
    jobs.push(job);
  }
  return jobs;
}

function rankStoredJobs(jobs, profile = {}) {
  return rankAndFilter(jobs, {
    roleTitle: profile.roleTitle || '',
    location: profile.location || '',
    workType: normalizeWorkType(profile.workType || 'any'),
    dealbreakers: profile.dealbreakers || [],
    mustHaves: profile.mustHaves || [],
    salaryMin: profile.salaryMin,
  }, 0);
}

module.exports = {
  listingConflict, BOARDS, BoardAdapter, DemoBoardProvider, getProvider, scoreJob, scanJobs, listJobs,
  serializeJob, SAMPLE_JOBS, getLastScanStatus, BOARD_ACCESS, isJunkJob, dedupeJobs, resolveJobAts,
  dedupeKey, rankStoredJobs, normalizeWorkType, cleanSalary,
};
