'use strict';
/**
 * Curated US company boards on public Greenhouse, Lever, and Ashby APIs.
 * Each token was checked on 2026-12-14 and returned at least one live job.
 * GREENHOUSE_BOARDS / LEVER_BOARDS / ASHBY_BOARDS extend this list.
 * Prefix the value with "=" or "only:" to replace it. "off" disables that ATS.
 */
const GREENHOUSE = [
  { token: 'airbnb', company: 'Airbnb', sector: 'tech' },
  { token: 'anthropic', company: 'Anthropic', sector: 'tech' },
  { token: 'asana', company: 'Asana', sector: 'tech' },
  { token: 'databricks', company: 'Databricks', sector: 'tech' },
  { token: 'datadog', company: 'Datadog', sector: 'tech' },
  { token: 'discord', company: 'Discord', sector: 'tech' },
  { token: 'dropbox', company: 'Dropbox', sector: 'tech' },
  { token: 'duolingo', company: 'Duolingo', sector: 'tech' },
  { token: 'elastic', company: 'Elastic', sector: 'tech' },
  { token: 'figma', company: 'Figma', sector: 'tech' },
  { token: 'fivetran', company: 'Fivetran', sector: 'tech' },
  { token: 'gitlab', company: 'GitLab', sector: 'tech' },
  { token: 'intercom', company: 'Intercom', sector: 'tech' },
  { token: 'mongodb', company: 'MongoDB', sector: 'tech' },
  { token: 'reddit', company: 'Reddit', sector: 'tech' },
  { token: 'scaleai', company: 'Scale AI', sector: 'tech' },
  { token: 'twilio', company: 'Twilio', sector: 'tech' },
  { token: 'vercel', company: 'Vercel', sector: 'tech' },
  { token: 'flatironhealth', company: 'Flatiron Health', sector: 'healthcare' },
  { token: 'modernhealth', company: 'Modern Health', sector: 'healthcare' },
  { token: 'onemedical', company: 'One Medical', sector: 'healthcare' },
  { token: 'oscar', company: 'Oscar Health', sector: 'healthcare' },
  { token: 'talkspace', company: 'Talkspace', sector: 'healthcare' },
  { token: 'zocdoc', company: 'Zocdoc', sector: 'healthcare' },
  { token: 'affirm', company: 'Affirm', sector: 'finance' },
  { token: 'block', company: 'Block', sector: 'finance' },
  { token: 'brex', company: 'Brex', sector: 'finance' },
  { token: 'chime', company: 'Chime', sector: 'finance' },
  { token: 'coinbase', company: 'Coinbase', sector: 'finance' },
  { token: 'robinhood', company: 'Robinhood', sector: 'finance' },
  { token: 'sofi', company: 'SoFi', sector: 'finance' },
  { token: 'stripe', company: 'Stripe', sector: 'finance' },
  { token: 'bitwarden', company: 'Bitwarden', sector: 'security' },
  { token: 'cloudflare', company: 'Cloudflare', sector: 'security' },
  { token: 'huntress', company: 'Huntress', sector: 'security' },
  { token: 'netskope', company: 'Netskope', sector: 'security' },
  { token: 'okta', company: 'Okta', sector: 'security' },
  { token: 'wizinc', company: 'Wiz', sector: 'security' },
  { token: 'zscaler', company: 'Zscaler', sector: 'security' },
];

const LEVER = [
  { token: 'ro', company: 'Ro', sector: 'healthcare' },
  { token: 'veeva', company: 'Veeva', sector: 'healthcare' },
  { token: 'wealthfront', company: 'Wealthfront', sector: 'finance' },
  { token: 'palantir', company: 'Palantir', sector: 'security' },
];

const ASHBY = [
  { token: 'docker', company: 'Docker', sector: 'tech' },
  { token: 'linear', company: 'Linear', sector: 'tech' },
  { token: 'modal', company: 'Modal', sector: 'tech' },
  { token: 'notion', company: 'Notion', sector: 'tech' },
  { token: 'openai', company: 'OpenAI', sector: 'tech' },
  { token: 'posthog', company: 'PostHog', sector: 'tech' },
  { token: 'replit', company: 'Replit', sector: 'tech' },
  { token: 'sentry', company: 'Sentry', sector: 'tech' },
  { token: 'supabase', company: 'Supabase', sector: 'tech' },
  { token: 'webflow', company: 'Webflow', sector: 'tech' },
  { token: 'alma', company: 'Alma', sector: 'healthcare' },
  { token: 'benchling', company: 'Benchling', sector: 'healthcare' },
  { token: 'equip', company: 'Equip', sector: 'healthcare' },
  { token: 'goodrx', company: 'GoodRx', sector: 'healthcare' },
  { token: 'dave', company: 'Dave', sector: 'finance' },
  { token: 'nubank', company: 'Nubank', sector: 'finance' },
  { token: 'plaid', company: 'Plaid', sector: 'finance' },
  { token: 'ramp', company: 'Ramp', sector: 'finance' },
  { token: '1password', company: '1Password', sector: 'security' },
  { token: 'drata', company: 'Drata', sector: 'security' },
  { token: 'secureframe', company: 'Secureframe', sector: 'security' },
  { token: 'snyk', company: 'Snyk', sector: 'security' },
  { token: 'vanta', company: 'Vanta', sector: 'security' },
];

const BY_KIND = { greenhouse: GREENHOUSE, lever: LEVER, ashby: ASHBY };
const ENV_NAME = { greenhouse: 'GREENHOUSE_BOARDS', lever: 'LEVER_BOARDS', ashby: 'ASHBY_BOARDS' };

function parseEnvList(raw) {
  return String(raw || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function boardList(kind) {
  const defaults = BY_KIND[kind] || [];
  const raw = (process.env[ENV_NAME[kind]] || '').trim();
  if (!raw) return defaults.slice();
  if (/^(off|none|0|-)$/i.test(raw)) return [];
  const parts = parseEnvList(raw);
  const replace = raw.startsWith('=') || parts[0] === 'only' || parts[0] === 'only:';
  const tokens = parts
    .filter((p) => p !== 'only' && p !== 'only:')
    .map((p) => p.replace(/^=/, '').replace(/^only:/, ''))
    .filter(Boolean);
  const extras = tokens.map((token) => {
    const known = defaults.find((b) => b.token.toLowerCase() === token.toLowerCase());
    return known || { token, company: token, sector: 'tech' };
  });
  if (replace) {
    const seen = new Set();
    return extras.filter((b) => {
      const k = b.token.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  const seen = new Set();
  const merged = [];
  for (const b of [...defaults, ...extras]) {
    const k = b.token.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push(b);
  }
  return merged;
}

function allDefaultBoards() {
  return [...GREENHOUSE, ...LEVER, ...ASHBY];
}

module.exports = { GREENHOUSE, LEVER, ASHBY, boardList, allDefaultBoards };
