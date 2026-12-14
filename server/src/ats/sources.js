'use strict';
/**
 * Cached reads of the public Greenhouse, Lever, and Ashby job boards.
 * Results are deduped later with the other board providers. Fetching stays
 * inside a short time budget and honors Lever's crawl-delay.
 */
const { boardList } = require('./boards');
const { parseGreenhouseBoard, parseLeverPostings, parseAshbyBoard, isUsPosting } = require('./parse');
const { fetchRobots, crawlDelayMs } = require('./robots');
const { titleMatchesFamily, handsOnAdjustment, isForeignPlace } = require('../searchExpand');

const CACHE_MS = 10 * 60 * 1000;
const FAIL_MS = 5 * 60 * 1000;
const cache = new Map();
const UA = 'JobfindaAI/1.0 (+https://jobfinda.app; public job-board API)';

const SECTOR_WORDS = {
  healthcare: ['nurse', 'nursing', 'rn', 'clinical', 'health', 'medical', 'physician', 'pharma', 'therapist', 'patient'],
  finance: ['finance', 'fintech', 'bank', 'accounting', 'payments', 'trading', 'invest'],
  security: ['security', 'cyber', 'infosec', 'appsec', 'soc', 'iam'],
  tech: ['engineer', 'developer', 'software', 'data', 'product', 'design', 'devops', 'sre'],
};

let leverNextAt = 0;

function queryTokens(query) {
  return String(query || '').toLowerCase().split(/[^a-z0-9+#]+/).filter((w) => w.length > 1 && w !== 'and' && w !== 'or');
}

function tokenInTitle(title, token) {
  const t = String(token || '').toLowerCase();
  if (!t) return false;
  if (t.length <= 3) {
    return new RegExp(`(?:^|[^a-z0-9+#])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[^a-z0-9+#]|$)`, 'i').test(title);
  }
  return String(title || '').toLowerCase().split(/[^a-z0-9+#]+/).some((word) => word === t || (t.length >= 5 && word.includes(t)));
}

/** Every query word is in the title, or the title contains a synonym phrase. Description text does not count. */
function matchesQuery(job, queryOrTokens) {
  const query = Array.isArray(queryOrTokens) ? queryOrTokens.join(' ') : String(queryOrTokens || '');
  const tokens = queryTokens(query);
  if (!tokens.length) return true;
  const title = job && job.title ? job.title : '';
  if (tokens.every((token) => tokenInTitle(title, token))) return true;
  return titleMatchesFamily(title, query);
}

function wantsRemote(location, workType) {
  return /\bremote\b/i.test(String(location || '')) || /\bremote\b/i.test(String(workType || ''));
}

function isRemoteJob(job) {
  const kind = String((job && job.workType) || '').toLowerCase();
  const loc = String((job && job.location) || '');
  return kind === 'remote' || /remote/i.test(loc);
}

function relevance(job, query) {
  const title = job.title || '';
  const tokens = queryTokens(query);
  let score = 0;
  if (tokens.length && tokens.every((token) => tokenInTitle(title, token))) score += 60;
  if (titleMatchesFamily(title, query)) score += 15;
  score += handsOnAdjustment(title, query);
  if (isRemoteJob(job)) score += 5;
  if (isForeignPlace(job.location) || !isUsPosting(job.location)) score -= 40;
  else score += 20;
  return score;
}

function filterAndRank(jobs, { query, location, workType, limit = 25 } = {}) {
  const remote = wantsRemote(location, workType);
  const loc = String(location || '').toLowerCase();
  const kept = [];
  for (const job of jobs || []) {
    if (!job || !job.title || !job.url) continue;
    if (!matchesQuery(job, query)) continue;
    if (remote) {
      if (!isRemoteJob(job)) continue;
    } else if (loc) {
      const where = `${job.location || ''} ${job.workType || ''}`.toLowerCase();
      const city = loc.split(',')[0].trim();
      if (city && !where.includes(city) && job.workType !== 'remote') continue;
    }
    kept.push(job);
  }
  kept.sort((a, b) => relevance(b, query) - relevance(a, query) || String(a.title).localeCompare(String(b.title)));
  return kept.slice(0, limit);
}

function boardScore(board, query) {
  const q = String(query || '').toLowerCase();
  let score = 0;
  const words = SECTOR_WORDS[board.sector] || [];
  if (words.some((w) => q.includes(w))) score += 5;
  if (!q) score += board.sector === 'tech' ? 1 : 0;
  return score;
}

function orderedBoards(kind, query) {
  return boardList(kind).slice().sort((a, b) => boardScore(b, query) - boardScore(a, query) || a.company.localeCompare(b.company));
}

async function fetchJson(url, timeout = 15000) {
  const response = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeout),
  });
  if (response.status === 429) {
    const err = new Error('HTTP 429');
    err.retry = true;
    throw err;
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function honorLeverDelay() {
  const { text } = await fetchRobots('https://api.lever.co');
  const delay = Math.max(crawlDelayMs(text, '*'), 1000);
  const wait = leverNextAt - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  leverNextAt = Date.now() + delay;
}

async function loadBoard(kind, board) {
  const key = `${kind}:${board.token.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (hit.ok ? CACHE_MS : FAIL_MS)) return hit;
  try {
    let jobs = [];
    if (kind === 'greenhouse') {
      const data = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board.token)}/jobs?content=true`, 20000);
      jobs = parseGreenhouseBoard(data, board);
    } else if (kind === 'lever') {
      await honorLeverDelay();
      const data = await fetchJson(`https://api.lever.co/v0/postings/${encodeURIComponent(board.token)}?mode=json`);
      jobs = parseLeverPostings(data, board);
    } else {
      const data = await fetchJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board.token)}?includeCompensation=true`);
      jobs = parseAshbyBoard(data, board);
    }
    const row = { at: Date.now(), ok: true, jobs };
    cache.set(key, row);
    return row;
  } catch (err) {
    const row = { at: Date.now(), ok: false, jobs: [], error: err && err.message ? err.message : 'fetch failed' };
    cache.set(key, row);
    return row;
  }
}

async function mapPool(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      out[idx] = await fn(items[idx], idx);
    }
  }
  const n = Math.min(limit, items.length) || 0;
  await Promise.all(Array.from({ length: n }, () => worker()));
  return out;
}

async function searchAts(kind, params = {}) {
  const { query, location, workType, limit = 25 } = params;
  const boards = orderedBoards(kind, query);
  if (!boards.length) return [];
  const budget = Number(process.env.ATS_FETCH_BUDGET_MS || 12000);
  const deadline = Date.now() + budget;
  const jobs = [];
  let attempted = 0;
  let failures = 0;
  await mapPool(boards, 4, async (board) => {
    const key = `${kind}:${board.token.toLowerCase()}`;
    const cached = cache.get(key);
    const fresh = cached && Date.now() - cached.at < (cached.ok ? CACHE_MS : FAIL_MS);
    if (!fresh && Date.now() > deadline) return;
    attempted += 1;
    const row = fresh ? cached : await loadBoard(kind, board);
    if (!row.ok) { failures += 1; return; }
    for (const job of row.jobs) jobs.push(job);
  });
  const ranked = filterAndRank(jobs, { query, location, workType, limit });
  if (!ranked.length && attempted > 0 && failures === attempted) {
    const label = kind === 'greenhouse' ? 'Greenhouse' : kind === 'lever' ? 'Lever' : 'Ashby';
    throw new Error(`${label} didn't respond this time; try again in a moment`);
  }
  return ranked;
}

function atsProviders() {
  const meta = {
    greenhouse: { id: 'greenhouse', name: 'Greenhouse' },
    lever: { id: 'lever', name: 'Lever' },
    ashby: { id: 'ashby', name: 'Ashby' },
  };
  return Object.keys(meta).filter((kind) => boardList(kind).length).map((kind) => ({
    board: meta[kind],
    search(params) { return searchAts(kind, params); },
  }));
}

function atsUnavailableStatus() {
  const notes = {
    greenhouse: 'Set GREENHOUSE_BOARDS=off to hide the curated Greenhouse boards, or add tokens to extend them.',
    lever: 'Set LEVER_BOARDS=off to hide the curated Lever boards, or add site names to extend them.',
    ashby: 'Set ASHBY_BOARDS=off to hide the curated Ashby boards, or add org names to extend them.',
  };
  return Object.keys(notes).filter((kind) => !boardList(kind).length).map((kind) => ({
    board: kind, status: 'unavailable', count: 0, needs: notes[kind],
  }));
}

module.exports = { searchAts, atsProviders, atsUnavailableStatus, matchesQuery, filterAndRank, relevance };
