'use strict';
/**
 * Optional legal job sources.
 *
 * Public ATS board feeds (Greenhouse, Lever, Ashby) ship with a curated
 * US company list. See src/ats/boards.js. Override with:
 *   GREENHOUSE_BOARDS  comma-separated tokens (extend), =tokens (replace), or off
 *   LEVER_BOARDS       same for Lever site names
 *   ASHBY_BOARDS       same for Ashby job-board names
 * Optional aggregators (US results only):
 *   JSEARCH_API_KEY    RapidAPI key for JSearch
 *   JSEARCH_API_HOST   default jsearch.p.rapidapi.com
 *   THEIRSTACK_API_KEY TheirStack API key
 *
 * Aggregators run only when their API key is set. Descriptions and
 * posting dates are stored on the job object (description, postedAt).
 * Greenhouse, Lever, and Ashby postings are tagged with atsType and the
 * application form URL. Workday links are tagged but never auto-submitted.
 */
const { atsProviders, atsUnavailableStatus } = require('./ats/sources');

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
  const providers = [...atsProviders()];
  if ((process.env.JSEARCH_API_KEY || '').trim()) providers.push(new JSearchProvider());
  if ((process.env.THEIRSTACK_API_KEY || '').trim()) providers.push(new TheirStackProvider());
  return providers;
}

function unavailableSourceStatus() {
  const status = [...atsUnavailableStatus()];
  if (!(process.env.JSEARCH_API_KEY || '').trim()) {
    status.push({ board: 'jsearch', status: 'unavailable', count: 0, needs: 'Optional. Set JSEARCH_API_KEY (RapidAPI) to include JSearch results.' });
  }
  if (!(process.env.THEIRSTACK_API_KEY || '').trim()) {
    status.push({ board: 'theirstack', status: 'unavailable', count: 0, needs: 'Optional. Set THEIRSTACK_API_KEY to include TheirStack results.' });
  }
  return status;
}

module.exports = { extraProviders, unavailableSourceStatus, stripHtml };
