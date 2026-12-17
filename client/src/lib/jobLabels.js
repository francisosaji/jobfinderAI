// Shared display labels for job data.
// The server stores board sources as lowercase ids ('linkedin', 'dice',
// 'simplyhired', …) and work types as ('remote', 'hybrid', 'onsite') —
// these helpers turn them into the display names the UI shows, so the
// Jobs board filter, source pills and work-type text always match.
export const SOURCE_LABELS = {
  linkedin: 'LinkedIn',
  indeed: 'Indeed',
  ziprecruiter: 'ZipRecruiter',
  glassdoor: 'Glassdoor',
  monster: 'Monster',
  simplyhired: 'SimplyHired',
  snagajob: 'Snagajob',
  careerbuilder: 'CareerBuilder',
  dice: 'Dice',
  usajobs: 'USAJOBS',
  company: 'Company pages',
  greenhouse: 'Greenhouse',
  lever: 'Lever',
  ashby: 'Ashby',
  jsearch: 'JSearch',
  theirstack: 'TheirStack',
};

export function sourceLabel(source) {
  if (!source) return 'Company pages';
  const key = String(source).toLowerCase().replace(/[\s_-]/g, '');
  const found = Object.entries(SOURCE_LABELS).find(([id]) => id.replace(/[\s_-]/g, '') === key);
  if (found) return found[1];
  return String(source).replace(/\b\w/g, (c) => c.toUpperCase());
}

export function workTypeLabel(workType) {
  const map = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site', 'on-site': 'On-site', any: 'Any' };
  if (!workType) return '';
  return map[String(workType).toLowerCase()] || String(workType);
}

// Single status vocabulary for Job History, used by the user view and the
// admin "all users" table alike — a raw status like `needs_account` must
// never leak into the UI.
const HISTORY_STATUS_LABELS = {
  submitted: 'Applied',
  needs_account: 'Needs your account',
  needs_click: 'Ready — needs your click',
  needs_captcha: 'Solve the captcha',
  needs_live: 'Finish in JobFinda',
  needs_verification: 'Check with employer',
  needs_answers: 'Needs your answer',
  in_review: 'Ready',
  draft: 'Draft',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export function statusLabel(applicationOrStatus) {
  const status = typeof applicationOrStatus === 'string'
    ? applicationOrStatus
    : applicationOrStatus?.status;
  if (!status) return 'Ready';
  if (status === 'needs_click' && applicationOrStatus?.reasonCode === 'board_login_required') return 'Needs your board account';
  return HISTORY_STATUS_LABELS[status] || String(status);
}

// Parse the server's SQLite timestamps ('2026-12-14 10:23:00', stored in
// UTC) the same way everywhere, and render them in the viewer's timezone
// with the zone abbreviation attached, e.g. "Dec 14, 2026, 10:23 AM EST".
// Never render a bare date for a submission — the Dec 14 review found
// timestamps that looked future-dated because no zone was shown.
export function parseHistoryDate(value) {
  if (!value) return null;
  const d = new Date(String(value).replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)$/, '$1T$2Z'));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatHistoryDate(value) {
  const d = parseHistoryDate(value);
  if (!d) return '—';
  // Explicit fields (not dateStyle/timeStyle): those shorthands cannot be
  // combined with timeZoneName, and the zone is the whole point here.
  return new Intl.DateTimeFormat(undefined, {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(d);
}

export function formatHistoryDay(value) {
  const d = parseHistoryDate(value);
  if (!d) return '—';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(d);
}
