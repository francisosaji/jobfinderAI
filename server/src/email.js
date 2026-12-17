'use strict';
/**
 * Jobfinda AI — email.
 * nodemailer via SMTP env vars. If SMTP is not configured, the message is
 * stored in the emails table with status "queued" and is not claimed as
 * sent. That path does not throw. EMAIL_MODE=test forces the outbox even
 * when SMTP vars are present.
 * Env: SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS,
 * SMTP_FROM or EMAIL_FROM, PUBLIC_URL or APP_URL (links in the message).
 *
 * Security mail (verify, reset, password changed, new sign-in, account
 * closed) is always sent. Application and credit mail honour preferences.
 */
const nodemailer = require('nodemailer');
const { getDb, uid, nowIso } = require('./db');

let transporter = null;

const PREF_BY_KIND = {
  application_submitted: 'email_applications',
  credits_added: 'email_credits',
};

function mailFrom() {
  return process.env.EMAIL_FROM || process.env.SMTP_FROM || 'Jobfinda AI <noreply@jobfinda.app>';
}

function publicBase() {
  return (process.env.PUBLIC_URL || process.env.APP_URL || 'https://jobfinda.app').replace(/\/$/, '');
}

function smtpConfigured() {
  if (process.env.EMAIL_MODE === 'test') return false;
  const host = (process.env.SMTP_HOST || '').trim();
  if (!host || /^smtp\.example\.(com|org)$/i.test(host)) return false;
  return true;
}

/** For the admin UI. Does not attempt a connection. */
function emailDeliveryStatus() {
  if (smtpConfigured()) return { configured: true, provider: 'smtp' };
  return {
    configured: false,
    provider: null,
    reason: 'Email is not configured. Messages stay queued until SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM (or EMAIL_FROM) are set on the server.',
  };
}

function getTransporter() {
  if (transporter) return transporter;
  if (!smtpConfigured()) return null;
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  return transporter;
}

function wantsEmail(userId, kind) {
  const column = PREF_BY_KIND[kind];
  if (!column || !userId) return true;
  try {
    const row = getDb().prepare('SELECT * FROM user_preferences WHERE user_id=?').get(userId);
    if (!row) return true;
    return row[column] !== 0;
  } catch {
    return true;
  }
}

/** Record + (when SMTP is configured) send one email. Never throws.
 * refId, when set, dedupes: a second message of the same kind for the
 * same user and ref is not recorded or sent. */
async function sendEmail({ userId = null, to, subject, text, html, kind, refId = null }) {
  try {
    if (!wantsEmail(userId, kind)) {
      return { id: null, delivered: false, skipped: true };
    }
    const d = getDb();
    if (refId && userId && kind) {
      const prior = d.prepare('SELECT id FROM emails WHERE user_id=? AND kind=? AND ref_id=? LIMIT 1').get(userId, kind, refId);
      if (prior) return { id: prior.id, delivered: false, skipped: true, duplicate: true };
    }
    const id = uid('em_');
    d.prepare(`INSERT INTO emails (id, user_id, to_email, subject, body_text, body_html, kind, status, ref_id)
               VALUES (?,?,?,?,?,?,?,'queued',?)`).run(id, userId, to, subject, text || '', html || '', kind, refId);
    const transport = getTransporter();
    if (!transport) return { id, delivered: false, note: 'SMTP is not configured — recorded in the outbox only' };
    try {
      // Retry only explicit temporary refusals or failures before connecting.
      // A timeout after DATA could mean acceptance, so never replay it blindly.
      let info;
      for (let attempt = 0; ; attempt++) {
        try {
          info = await transport.sendMail({ from: mailFrom(), to, subject, text, html });
          break;
        } catch (err) {
          const transient = (err.responseCode >= 400 && err.responseCode < 500) ||
            ['EAI_AGAIN', 'ECONNREFUSED'].includes(err.code);
          if (kind !== 'application_submitted' || !transient || attempt >= 2) throw err;
          await new Promise(resolve => setTimeout(resolve, 500 * 3 ** attempt));
        }
      }
      d.prepare(`UPDATE emails SET status='sent', provider_message_id=?, sent_at=? WHERE id=?`)
        .run(info.messageId || null, nowIso(), id);
      return { id, delivered: true, messageId: info.messageId };
    } catch (err) {
      d.prepare(`UPDATE emails SET status='failed', error=? WHERE id=?`).run(String(err.message || err), id);
      return { id, delivered: false, error: String(err.message || err) };
    }
  } catch (err) {
    console.error('[email] could not record message:', err && err.message ? err.message : err);
    return { id: null, delivered: false };
  }
}

function notify(db, userId, type, title, body) {
  db.prepare('INSERT INTO notifications (id, user_id, type, title, body) VALUES (?,?,?,?,?)')
    .run(uid('nt_'), userId, type, title, body || '');
}

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Approximate time for a US-first audience: US Eastern plus UTC. */
function formatWhen(date = new Date()) {
  const eastern = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
  const utc = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
  return `${eastern} (US Eastern) and ${utc} (UTC)`;
}

function describeClient(userAgent) {
  const s = String(userAgent || '');
  let os = 'Unknown operating system';
  if (/iPhone|iPad|iPod/.test(s)) os = 'iOS';
  else if (/Android/.test(s)) os = 'Android';
  else if (/Mac OS X|Macintosh/.test(s)) os = 'macOS';
  else if (/Windows/.test(s)) os = 'Windows';
  else if (/CrOS/.test(s)) os = 'ChromeOS';
  else if (/Linux/.test(s)) os = 'Linux';

  let browser = 'Unknown browser';
  if (/Edg\//.test(s)) browser = 'Microsoft Edge';
  else if (/OPR\/|Opera/.test(s)) browser = 'Opera';
  else if (/Firefox\//.test(s)) browser = 'Firefox';
  else if (/Chrome\//.test(s)) browser = 'Chrome';
  else if (/Safari\//.test(s)) browser = 'Safari';
  return { browser, os };
}

/**
 * Inline-CSS layout. No remote images. The wordmark is text.
 * cta: { href, label }. details: [[label, value], ...]
 */
function branded({ subject, preheader, greeting, paragraphs = [], details = [], code, cta, why }) {
  const base = publicBase();
  const lines = [greeting, ''];
  for (const p of paragraphs) lines.push(p, '');
  if (code) lines.push(`Code: ${code}`, '');
  for (const [label, value] of details) lines.push(`${label}: ${value}`);
  if (details.length) lines.push('');
  if (cta) lines.push(`${cta.label}: ${cta.href}`, '');
  lines.push(why, '', 'Jobfinda AI', base, `Privacy: ${base}/privacy`, `Terms: ${base}/terms`);
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n');

  const paragraphHtml = paragraphs.map((p) => `<p style="margin:0 0 14px;">${esc(p)}</p>`).join('');
  const codeHtml = code
    ? `<p style="margin:8px 0 18px;font-size:28px;letter-spacing:6px;font-weight:800;color:#16233f;">${esc(code)}</p>`
    : '';
  const detailsHtml = details.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 18px;border-collapse:collapse;">${
      details.map(([label, value]) => {
        const shown = /^https?:\/\//i.test(String(value))
          ? `<a href="${esc(value)}" style="color:#3c65f5;word-break:break-all;">${esc(value)}</a>`
          : esc(value);
        return `<tr><td class="receipt-key" style="padding:6px 12px 6px 0;font-size:14px;color:#5b6b8c;vertical-align:top;white-space:nowrap;">${esc(label)}</td><td class="receipt-value" style="overflow-wrap:anywhere;padding:6px 0;font-size:14px;color:#1c2b4a;vertical-align:top;">${shown}</td></tr>`;
      }).join('')
    }</table>`
    : '';
  const ctaHtml = cta
    ? `<p style="margin:8px 0 4px;"><a href="${esc(cta.href)}" style="display:inline-block;background:#3c65f5;color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;line-height:1.2;padding:14px 22px;border-radius:8px;">${esc(cta.label)}</a></p>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title>
<style>@media only screen and (max-width:520px){
.receipt-key,.receipt-value{display:block!important;width:auto!important;white-space:normal!important}
.receipt-key{padding:12px 0 2px!important;font-size:13px!important}
.receipt-value{padding:0 0 10px!important;border-bottom:1px solid #dde5ef;font-size:16px!important}
}</style></head>
<body style="margin:0;padding:0;background:#eff3fb;">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${esc(preheader || subject)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eff3fb;">
    <tr><td align="center" style="padding:24px 12px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #dbe4f3;border-radius:12px;">
        <tr><td style="padding:28px 28px 0;font-family:Arial,Helvetica,sans-serif;">
          <div style="font-size:22px;line-height:1.2;font-weight:800;color:#16233f;">Jobfinda <span style="color:#3c65f5;">AI</span></div>
        </td></tr>
        <tr><td style="padding:18px 28px 8px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.55;color:#1c2b4a;">
          <p style="margin:0 0 14px;">${esc(greeting)}</p>
          ${paragraphHtml}
          ${codeHtml}
          ${detailsHtml}
          ${ctaHtml}
        </td></tr>
        <tr><td style="padding:16px 28px 24px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.55;color:#5b6b8c;border-top:1px solid #dbe4f3;">
          <a href="${esc(base)}" style="color:#3c65f5;text-decoration:none;">jobfinda.app</a>
          &nbsp;&middot;&nbsp;
          <a href="${esc(base)}/privacy" style="color:#3c65f5;text-decoration:none;">Privacy</a>
          &nbsp;&middot;&nbsp;
          <a href="${esc(base)}/terms" style="color:#3c65f5;text-decoration:none;">Terms</a>
          <p style="margin:10px 0 0;">${esc(why)}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  return { subject, text, html };
}

function hi(name) {
  return `Hi ${name || 'there'},`;
}

const TEMPLATES = {
  welcome: (name) => branded({
    subject: 'Welcome to Jobfinda AI — 15 free credits',
    preheader: 'Your email is verified. You have 15 free credits to start.',
    greeting: hi(name),
    paragraphs: [
      'Welcome to Jobfinda AI. Your email is verified, and you have 15 free credits to start. Each job application uses 5 credits.',
      'You can search jobs, tailor a resume, and apply from your dashboard.',
    ],
    cta: { href: `${publicBase()}/dashboard`, label: 'Open your dashboard' },
    why: 'You are receiving this because you verified your email and finished creating a Jobfinda AI account.',
  }),
  verifyEmail: (name, { code, verifyUrl }) => branded({
    subject: 'Verify your email for Jobfinda AI',
    preheader: 'Confirm your email with the button or the 6-digit code. This expires in 24 hours.',
    greeting: hi(name),
    paragraphs: [
      'Confirm this email address to submit applications and buy credits on Jobfinda AI. You can still sign in and browse before you verify.',
      'The button and the code both expire in 24 hours. If you did not create an account, you can ignore this email.',
    ],
    code,
    cta: { href: verifyUrl, label: 'Verify email' },
    why: 'You are receiving this because someone created a Jobfinda AI account with this email address.',
  }),
  login: (name, info = {}) => branded({
    subject: 'New sign-in to Jobfinda AI',
    preheader: 'Your account was signed in from a new browser or location.',
    greeting: hi(name),
    paragraphs: [
      'Your Jobfinda AI account was just signed in from a browser or location we have not seen on this account before.',
      'If this was you, no action is needed. If this wasn\'t you, reset your password right away. That signs out other sessions.',
    ],
    details: [
      ['When', info.when || formatWhen()],
      ['Browser', info.browser || 'Unknown browser'],
      ['Operating system', info.os || 'Unknown operating system'],
      ['IP address', info.ip || 'Unknown'],
    ],
    cta: { href: info.resetUrl || `${publicBase()}/forgot-password`, label: 'Reset your password' },
    why: 'You are receiving this security alert because your Jobfinda AI account was signed in from a new browser or location. These alerts are always sent.',
  }),
  creditsAdded: (name, amount, balance) => branded({
    subject: `Your Jobfinda AI credits: +${amount} (balance ${balance})`,
    preheader: `${amount} credits were added. Your balance is ${balance}.`,
    greeting: hi(name),
    paragraphs: [
      `${amount} credits were added to your Jobfinda AI account. Your new balance is ${balance}.`,
    ],
    cta: { href: `${publicBase()}/dashboard/credits`, label: 'View your credits' },
    why: 'You are receiving this because credits were added to your Jobfinda AI account.',
  }),
  passwordChanged: (name) => branded({
    subject: 'Your Jobfinda AI password was changed',
    preheader: 'Your password was changed. If this was not you, reset it now.',
    greeting: hi(name),
    paragraphs: [
      'The password on your Jobfinda AI account was just changed, and other sessions were signed out.',
      'If you made this change, no action is needed. If you did not, reset your password immediately.',
    ],
    cta: { href: `${publicBase()}/forgot-password`, label: 'Reset your password' },
    why: 'You are receiving this because the password on your Jobfinda AI account was changed. These alerts are always sent.',
  }),
  applicationSubmitted: (name, job = {}) => branded({
    subject: `Application submitted: ${job.title || 'a job'} at ${job.company || 'the employer'}`,
    preheader: `Your application for ${job.title || 'a job'} at ${job.company || 'the employer'} was submitted.`,
    greeting: hi(name),
    paragraphs: [
      `Your application for ${job.title || 'this job'} at ${job.company || 'the employer'} was submitted.`,
    ],
    details: [
      ['Job', job.title || ''],
      ['Company', job.company || ''],
      ['Location', job.location || 'Not listed'],
      ['Source', job.source || 'Not listed'],
      ['Submitted', job.submittedAt || formatWhen()],
      ['Posting', job.url || 'Not listed'],
      ['Credits used', String(job.creditsUsed ?? 5)],
      ['Credits remaining', String(job.balance ?? '')],
    ],
    cta: { href: job.applicationsUrl || `${publicBase()}/dashboard/history`, label: 'View your applications' },
    why: 'You are receiving this because an application was submitted from your Jobfinda AI account.',
  }),
  resetCode: (name, { code, resetUrl }) => branded({
    subject: 'Reset your Jobfinda AI password',
    preheader: 'Use the button or the 6-digit code. This expires in 15 minutes.',
    greeting: hi(name),
    paragraphs: [
      'A password reset was requested for your Jobfinda AI account. Use the button or enter the 6-digit code on the reset page.',
      'This link and code expire in 15 minutes and can be used once. If you did not ask for this, you can ignore this email and your password will stay the same.',
    ],
    code,
    cta: { href: resetUrl, label: 'Reset password' },
    why: 'You are receiving this because a password reset was requested for your Jobfinda AI account. These emails are always sent.',
  }),
  accountClosed: (name) => branded({
    subject: 'Your Jobfinda AI account was closed',
    preheader: 'This account is closed and its sessions were signed out.',
    greeting: hi(name),
    paragraphs: [
      'Your Jobfinda AI account was closed, and its sessions were signed out. You will not be able to sign in with this account.',
      'If you didn\'t close your account, contact support@jobfinda.app.',
    ],
    cta: { href: 'mailto:support@jobfinda.app', label: 'Contact support' },
    why: 'You are receiving this because your Jobfinda AI account was closed. These alerts are always sent.',
  }),
  adminInvite: (role, token) => branded({
    subject: 'You are invited to administer Jobfinda AI',
    preheader: `You were invited as ${role} on Jobfinda AI.`,
    greeting: 'Hello,',
    paragraphs: [
      `You have been invited as ${role} on Jobfinda AI. This invitation expires in 7 days.`,
      'If you did not expect this, you can ignore this email.',
    ],
    details: [['Invite token', token]],
    why: 'You are receiving this because an administrator invited this email address to Jobfinda AI.',
  }),
};

module.exports = {
  getTransporter, sendEmail, notify, TEMPLATES, emailDeliveryStatus, mailFrom, publicBase, formatWhen, describeClient, esc,
};
