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
 * Out of the box the server ships a deterministic demo/sample provider
 * (DemoBoardProvider) so the app works end-to-end with no keys. It is
 * clearly labelled sample data; swap `getProvider()` to a real adapter
 * implementation when board access is configured.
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

function getProvider() {
  // Swap this factory for real adapters when board access is configured.
  return new DemoBoardProvider({ id: 'demo', name: 'Demo provider' });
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
  const provider = getProvider();
  const found = await provider.search(params);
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
  return {
    id: row.id, externalId: row.external_id, source: row.source, title: row.title,
    company: row.company, location: row.location, workType: row.work_type,
    salaryMin: row.salary_min, salaryMax: row.salary_max, description: row.description,
    url: row.url, applyType: row.apply_type, applyEmail: row.apply_email,
    matchScore: row.match_score, postedAt: row.posted_at, createdAt: row.created_at,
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

module.exports = { BOARDS, BoardAdapter, DemoBoardProvider, getProvider, scoreJob, scanJobs, listJobs, serializeJob, SAMPLE_JOBS };
