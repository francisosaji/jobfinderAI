'use strict';
/**
 * Recognize a Greenhouse, Lever, Ashby, or Workday URL on a job card.
 * Workday is tagged so the packet path is used. It is never auto-submitted.
 */

function classifyAtsUrl(raw) {
  const cleaned = String(raw || '').replace(/&amp;/g, '&').replace(/\\u0026/g, '&').trim();
  const match = cleaned.match(/https?:\/\/[^\s"'<>]+/i);
  if (!match) return null;
  let url;
  try { url = new URL(match[0].replace(/[),.;]+$/, '')); } catch { return null; }
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);

  if (host === 'boards.greenhouse.io' || host === 'job-boards.greenhouse.io') {
    const jobsAt = parts.indexOf('jobs');
    const token = parts[0] || '';
    const jobId = jobsAt >= 0 ? parts[jobsAt + 1] : null;
    if (!token) return null;
    return {
      atsType: 'greenhouse', token, jobId: jobId || null,
      applyUrl: url.toString(), canAutoSubmit: true,
    };
  }
  if (host === 'jobs.lever.co') {
    const token = parts[0] || '';
    const jobId = parts[1] && parts[1] !== 'apply' ? parts[1] : null;
    if (!token) return null;
    const applyUrl = jobId ? `https://jobs.lever.co/${token}/${jobId}/apply` : url.toString();
    return { atsType: 'lever', token, jobId, applyUrl, canAutoSubmit: true };
  }
  if (host === 'jobs.ashbyhq.com') {
    const token = parts[0] || '';
    const jobId = parts[1] || null;
    if (!token) return null;
    const applyUrl = jobId ? `https://jobs.ashbyhq.com/${token}/${jobId}/application` : url.toString();
    return { atsType: 'ashby', token, jobId, applyUrl, canAutoSubmit: true };
  }
  if (host.includes('myworkdayjobs.com') || host.includes('myworkday.com') || /(^|\.)workday\.com$/.test(host)) {
    return { atsType: 'workday', token: host, jobId: null, applyUrl: url.toString(), canAutoSubmit: false };
  }
  return null;
}

function findAtsLink(text) {
  const s = String(text || '');
  const re = /https?:\/\/(?:job-boards|boards)\.greenhouse\.io\/[^\s"'<>]+|https?:\/\/jobs\.lever\.co\/[^\s"'<>]+|https?:\/\/jobs\.ashbyhq\.com\/[^\s"'<>]+|https?:\/\/[a-z0-9.-]*myworkdayjobs\.com\/[^\s"'<>]+|https?:\/\/[a-z0-9.-]*myworkday\.com\/[^\s"'<>]+|https?:\/\/[a-z0-9.-]+\.workday\.com\/[^\s"'<>]+/ig;
  const found = s.match(re);
  if (!found) return null;
  for (const href of found) {
    if (classifyAtsUrl(href)) return href;
  }
  return null;
}

/**
 * An ATS apply link hiding inside a board posting page (LinkedIn / Dice /
 * SimplyHired job pages often link out to the employer's Greenhouse,
 * Lever, or Ashby form). Returns the classified ATS info, or null when
 * the page has no ATS link — the job then stays on the board path.
 */
function atsInfoFromText(text) {
  const link = findAtsLink(text);
  if (!link) return null;
  return classifyAtsUrl(link);
}

function annotateJob(job, extraText) {
  if (!job || typeof job !== 'object') return job;
  const link = findAtsLink(`${job.applyUrl || ''} ${job.url || ''} ${extraText || ''}`);
  const info = classifyAtsUrl(link || job.applyUrl || job.url || '');
  if (!info) return job;
  const next = {
    ...job,
    atsType: info.atsType,
    boardToken: info.token,
    atsJobId: info.jobId || job.atsJobId || null,
    applyUrl: info.applyUrl,
    canAutoSubmit: info.canAutoSubmit,
    applyType: 'ats',
    submitMode: info.canAutoSubmit ? 'ats' : 'user',
  };
  if (info.canAutoSubmit && info.applyUrl) {
    if (job.url && job.url !== info.applyUrl) next.listingUrl = job.url;
    next.url = info.applyUrl;
  } else if (info.applyUrl) {
    next.applyUrl = info.applyUrl;
  }
  return next;
}

module.exports = { classifyAtsUrl, findAtsLink, annotateJob, atsInfoFromText };
