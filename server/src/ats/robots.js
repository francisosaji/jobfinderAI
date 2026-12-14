'use strict';
/**
 * Minimal robots.txt reader. Used before hosted-form fetches and browser submits.
 * Crawl-delay is honored for Lever's public postings API.
 */

function parseRobots(text) {
  const groups = [];
  let current = null;
  const lines = String(text || '').split(/\r?\n/);
  for (const line of lines) {
    const stripped = line.replace(/#.*$/, '').trim();
    if (!stripped) continue;
    const idx = stripped.indexOf(':');
    if (idx < 0) continue;
    const key = stripped.slice(0, idx).trim().toLowerCase();
    const value = stripped.slice(idx + 1).trim();
    if (key === 'user-agent') {
      current = { agents: [value.toLowerCase()], allow: [], disallow: [], delay: null };
      groups.push(current);
    } else if (!current) {
      continue;
    } else if (key === 'allow') current.allow.push(value);
    else if (key === 'disallow') current.disallow.push(value);
    else if (key === 'crawl-delay') {
      const n = Number(value);
      if (!Number.isNaN(n)) current.delay = n;
    }
  }
  return groups;
}

function groupFor(groups, agent) {
  const name = String(agent || '*').toLowerCase();
  const specific = groups.filter((g) => g.agents.some((a) => a === name));
  if (specific.length) return specific;
  return groups.filter((g) => g.agents.some((a) => a === '*'));
}

function ruleMatches(rule, pathname) {
  if (!rule) return false;
  if (rule === '/') return true;
  const path = pathname || '/';
  if (rule.endsWith('$')) return path === rule.slice(0, -1);
  return path.startsWith(rule);
}

function robotsAllows(text, pathname, agent = '*') {
  const groups = groupFor(parseRobots(text), agent);
  if (!groups.length) return true;
  let best = null;
  for (const group of groups) {
    for (const rule of group.disallow) {
      if (!rule) continue;
      if (ruleMatches(rule, pathname) && (!best || rule.length > best.len)) best = { allow: false, len: rule.length };
    }
    for (const rule of group.allow) {
      if (ruleMatches(rule, pathname) && (!best || rule.length >= best.len)) best = { allow: true, len: rule.length };
    }
  }
  return !best || best.allow;
}

function crawlDelayMs(text, agent = '*') {
  const groups = groupFor(parseRobots(text), agent);
  let delay = 0;
  for (const group of groups) {
    if (group.delay != null) delay = Math.max(delay, group.delay);
  }
  return Math.min(delay, 10) * 1000;
}

const robotsCache = new Map();

async function fetchRobots(origin) {
  const key = String(origin || '');
  const hit = robotsCache.get(key);
  if (hit && Date.now() - hit.at < 60 * 60 * 1000) return hit;
  let text = '';
  try {
    const response = await fetch(`${key}/robots.txt`, {
      headers: { 'User-Agent': 'JobfindaAI/1.0', Accept: 'text/plain' },
      signal: AbortSignal.timeout(5000),
    });
    text = response.ok ? await response.text() : '';
  } catch {
    text = '';
  }
  const row = { at: Date.now(), text };
  robotsCache.set(key, row);
  return row;
}

async function urlAllowed(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  const { text } = await fetchRobots(u.origin);
  if (!text) return true;
  return robotsAllows(text, u.pathname, 'JobfindaAI') && robotsAllows(text, u.pathname, '*');
}

module.exports = { parseRobots, robotsAllows, crawlDelayMs, fetchRobots, urlAllowed };
