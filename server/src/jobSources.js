'use strict';
/**
 * Optional legal job sources.
 *
 * Public ATS board feeds (no scraping of LinkedIn/Indeed):
 *   GREENHOUSE_BOARDS  comma-separated Greenhouse board tokens
 *   LEVER_BOARDS       comma-separated Lever site names
 *   ASHBY_BOARDS       comma-separated Ashby job-board names
 * Optional aggregators (US results only):
 *   JSEARCH_API_KEY    RapidAPI key for JSearch
 *   JSEARCH_API_HOST   default jsearch.p.rapidapi.com
 *   THEIRSTACK_API_KEY TheirStack API key
 *
 * Nothing here runs unless the matching env is set. Descriptions and
 * posting dates are stored on the job object (description, postedAt).
 * These postings are flagged submitMode:'user' — the agent prepares a
 * packet and the person submits on the employer site.
 */
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map();

function listEnv(name) {
  return (process.env[name] || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 12);
}

function stripHtml(s) {
  return String(s || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function workTypeFromText(t) {
  const s = (t || '').toLowerCase();
  if (s.includes('remote')) return 'remote';
  if (s.includes('hybrid')) return 'hybrid';
  if (s.includes('on-site') || s.includes('onsite') || s.includes('in-office')) return 'onsite';
  return null;
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { Accept: 'application/json', ...(options.headers || {}) },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function cached(key, loader) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await loader();
  cache.set(key, { at: Date.now(), value });
  return value;
}

function queryTokens(query) {
  return String(query || '').toLowerCase().split(/[^a-z0-9+#]+/).filter((w) => w.length > 2);
}

function matchesQuery(job, tokens) {
  if (!tokens.length) return true;
  const hay = `${job.title} ${job.company} ${job.description || ''} ${job.location || ''}`.toLowerCase();
  const hits = tokens.filter((t) => hay.includes(t));
  return hits.length >= Math.min(tokens.length, 1) && hits.length / tokens.length >= 0.5;
}

function asJob(partial) {
  return {
    salaryMin: null,
    salaryMax: null,
    workType: null,
    applyType: 'ats',
    applyEmail: null,
    isSample: false,
    submitMode: 'user',
    ...partial,
    description: stripHtml(partial.description || '').slice(0, 8000),
  };
}

class GreenhouseProvider {
  constructor() { this.board = { id: 'greenhouse', name: 'Greenhouse' }; }
  async search({ query, location, limit = 20 } = {}) {
    const boards = listEnv('GREENHOUSE_BOARDS');
    return searchBoards(this.board.name, boards, (token) => cached(`gh:${token}`, async () => {
      const data = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs?content=true`);
      return (data.jobs || []).map((job) => asJob({
        title: job.title,
        company: (job.company_name || token),
        location: (job.location && job.location.name) || '',
        workType: workTypeFromText(`${job.location && job.location.name} ${job.title}`),
        source: 'greenhouse',
        url: job.absolute_url,
        description: job.content || '',
        postedAt: job.updated_at || job.first_published || null,
      }));
    }), { query, location, limit });
  }
}

class LeverProvider {
  constructor() { this.board = { id: 'lever', name: 'Lever' }; }
  async search({ query, location, limit = 20 } = {}) {
    const sites = listEnv('LEVER_BOARDS');
    return searchBoards(this.board.name, sites, (site) => cached(`lever:${site}`, async () => {
      const data = await fetchJson(`https://api.lever.co/v0/postings/${encodeURIComponent(site)}?mode=json`);
      const rows = Array.isArray(data) ? data : [];
      return rows.map((job) => asJob({
        title: job.text,
        company: site,
        location: (job.categories && job.categories.location) || '',
        workType: workTypeFromText(`${job.categories && job.categories.commitment} ${job.categories && job.categories.location} ${job.text}`),
        source: 'lever',
        url: job.hostedUrl || job.applyUrl,
        description: job.descriptionPlain || job.description || '',
        postedAt: job.createdAt ? new Date(job.createdAt).toISOString() : null,
      }));
    }), { query, location, limit });
  }
}

class AshbyProvider {
  constructor() { this.board = { id: 'ashby', name: 'Ashby' }; }
  async search({ query, location, limit = 20 } = {}) {
    const names = listEnv('ASHBY_BOARDS');
    return searchBoards(this.board.name, names, (name) => cached(`ashby:${name}`, async () => {
      const data = await fetchJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(name)}?includeCompensation=true`);
      return (data.jobs || []).map((job) => asJob({
        title: job.title,
        company: data.name || name,
        location: job.location || job.address || '',
        workType: job.isRemote ? 'remote' : workTypeFromText(`${job.location || ''} ${job.employmentType || ''}`),
        source: 'ashby',
        url: job.jobUrl || job.applyUrl,
        description: job.descriptionPlain || job.descriptionHtml || '',
        postedAt: job.publishedDate || job.publishedAt || null,
        salaryMin: job.compensation && job.compensation.min ? Number(job.compensation.min) : null,
        salaryMax: job.compensation && job.compensation.max ? Number(job.compensation.max) : null,
      }));
    }), { query, location, limit });
  }
}

async function searchBoards(label, names, loader, { query, location, limit }) {
  if (!names.length) return [];
  const tokens = queryTokens(query);
  const loc = String(location || '').toLowerCase();
  const settled = await Promise.allSettled(names.map((name) => loader(name)));
  const jobs = [];
  let errors = 0;
  for (const result of settled) {
    if (result.status !== 'fulfilled') { errors += 1; continue; }
    for (const job of result.value) {
      if (!job.title || !job.url) continue;
      if (!matchesQuery(job, tokens)) continue;
      if (loc && !/remote/.test(loc)) {
        const where = `${job.location || ''} ${job.workType || ''}`.toLowerCase();
        const city = loc.split(',')[0].trim();
        if (city && !where.includes(city) && job.workType !== 'remote') continue;
      }
      jobs.push(job);
      if (jobs.length >= limit) break;
    }
  }
  if (!jobs.length && errors === names.length) {
    throw new Error(`${label} didn't respond this time; try again in a moment`);
  }
  return jobs.slice(0, limit);
}

class JSearchProvider {
  constructor() { this.board = { id: 'jsearch', name: 'JSearch' }; }
  async search({ query, location, limit = 20 } = {}) {
    const key = (process.env.JSEARCH_API_KEY || '').trim();
    if (!key) return [];
    const host = process.env.JSEARCH_API_HOST || 'jsearch.p.rapidapi.com';
    const q = [query, location].filter(Boolean).join(' in ') || 'jobs';
    const url = `https://${host}/search?query=${encodeURIComponent(q)}&page=1&num_pages=1&country=us&date_posted=all`;
    const data = await fetchJson(url, {
      headers: { 'X-RapidAPI-Key': key, 'X-RapidAPI-Host': host },
    });
    return (data.data || []).slice(0, limit).map((job) => asJob({
      title: job.job_title,
      company: job.employer_name,
      location: [job.job_city, job.job_state].filter(Boolean).join(', ') || job.job_country || '',
      workType: job.job_is_remote ? 'remote' : null,
      salaryMin: job.job_min_salary || null,
      salaryMax: job.job_max_salary || null,
      source: 'jsearch',
      url: job.job_apply_link || job.job_google_link,
      description: job.job_description || '',
      postedAt: job.job_posted_at_datetime_utc || null,
    })).filter((job) => job.title && job.url);
  }
}

class TheirStackProvider {
  constructor() { this.board = { id: 'theirstack', name: 'TheirStack' }; }
  async search({ query, location, limit = 20 } = {}) {
    const key = (process.env.THEIRSTACK_API_KEY || '').trim();
    if (!key) return [];
    const data = await fetchJson('https://api.theirstack.com/v1/jobs/search', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        page: 0,
        limit: Math.min(limit, 25),
        job_title_or: query ? [query] : undefined,
        job_country_code_or: ['US'],
        posted_at_max_age_days: 30,
      }),
    });
    const rows = data.data || data.results || [];
    return rows.slice(0, limit).map((job) => {
      const company = job.company_object && job.company_object.name ? job.company_object.name : (job.company || job.company_name || '');
      const loc = job.location || [job.city, job.state].filter(Boolean).join(', ') || '';
      return asJob({
        title: job.job_title || job.title,
        company,
        location: loc,
        workType: job.remote ? 'remote' : workTypeFromText(loc),
        salaryMin: job.min_annual_salary || null,
        salaryMax: job.max_annual_salary || null,
        source: 'theirstack',
        url: job.url || job.final_url || job.source_url,
        description: job.description || job.job_description || '',
        postedAt: job.date_posted || job.posted_at || null,
      });
    }).filter((job) => job.title && job.company && job.url);
  }
}

function extraProviders() {
  const providers = [];
  if (listEnv('GREENHOUSE_BOARDS').length) providers.push(new GreenhouseProvider());
  if (listEnv('LEVER_BOARDS').length) providers.push(new LeverProvider());
  if (listEnv('ASHBY_BOARDS').length) providers.push(new AshbyProvider());
  if ((process.env.JSEARCH_API_KEY || '').trim()) providers.push(new JSearchProvider());
  if ((process.env.THEIRSTACK_API_KEY || '').trim()) providers.push(new TheirStackProvider());
  return providers;
}

function unavailableSourceStatus() {
  const status = [];
  if (!listEnv('GREENHOUSE_BOARDS').length) {
    status.push({ board: 'greenhouse', status: 'unavailable', count: 0, needs: 'Set GREENHOUSE_BOARDS to comma-separated public Greenhouse board tokens (no API key).' });
  }
  if (!listEnv('LEVER_BOARDS').length) {
    status.push({ board: 'lever', status: 'unavailable', count: 0, needs: 'Set LEVER_BOARDS to comma-separated public Lever site names (no API key).' });
  }
  if (!listEnv('ASHBY_BOARDS').length) {
    status.push({ board: 'ashby', status: 'unavailable', count: 0, needs: 'Set ASHBY_BOARDS to comma-separated public Ashby board names (no API key).' });
  }
  if (!(process.env.JSEARCH_API_KEY || '').trim()) {
    status.push({ board: 'jsearch', status: 'unavailable', count: 0, needs: 'Optional. Set JSEARCH_API_KEY (RapidAPI) to include JSearch results.' });
  }
  if (!(process.env.THEIRSTACK_API_KEY || '').trim()) {
    status.push({ board: 'theirstack', status: 'unavailable', count: 0, needs: 'Optional. Set THEIRSTACK_API_KEY to include TheirStack results.' });
  }
  return status;
}

module.exports = { extraProviders, unavailableSourceStatus, stripHtml };
