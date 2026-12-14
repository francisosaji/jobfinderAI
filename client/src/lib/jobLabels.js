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
