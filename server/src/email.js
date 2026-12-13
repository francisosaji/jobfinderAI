'use strict';
/**
 * Jobfinda AI — email. nodemailer via SMTP env vars; if no SMTP is
 * configured, emails are recorded in the `emails` outbox table (status
 * 'queued') and NEVER claimed as delivered. Test mode: EMAIL_MODE=test
 * forces the outbox path even if SMTP vars exist.
 * Env: SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, EMAIL_FROM
 */
const nodemailer = require('nodemailer');
const { getDb, uid, nowIso } = require('./db');

let transporter = null;
function getTransporter() {
  if (transporter) return transporter;
  if (process.env.EMAIL_MODE === 'test') return null;
  if (!process.env.SMTP_HOST) return null;
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  return transporter;
}

const FROM = process.env.EMAIL_FROM || 'Jobfinda AI <no-reply@jobfinda.app>';

/** Record + (when configured) send one email. Returns {id, delivered:boolean}. */
async function sendEmail({ userId = null, to, subject, text, html, kind }) {
  const d = getDb();
  const id = uid('em_');
  d.prepare(`INSERT INTO emails (id, user_id, to_email, subject, body_text, body_html, kind, status)
             VALUES (?,?,?,?,?,?,?,'queued')`).run(id, userId, to, subject, text || '', html || '', kind);
  const t = getTransporter();
  if (!t) return { id, delivered: false, note: 'no SMTP configured — recorded in outbox only' };
  try {
    const info = await t.sendMail({ from: FROM, to, subject, text, html });
    d.prepare(`UPDATE emails SET status='sent', provider_message_id=?, sent_at=? WHERE id=?`)
      .run(info.messageId || null, nowIso(), id);
    return { id, delivered: true, messageId: info.messageId };
  } catch (err) {
    d.prepare(`UPDATE emails SET status='failed', error=? WHERE id=?`).run(String(err.message || err), id);
    return { id, delivered: false, error: String(err.message || err) };
  }
}

function notify(db, userId, type, title, body) {
  db.prepare('INSERT INTO notifications (id, user_id, type, title, body) VALUES (?,?,?,?,?)')
    .run(uid('nt_'), userId, type, title, body || '');
}

const TEMPLATES = {
  welcome: (name) => ({
    subject: 'Welcome to Jobfinda AI — 15 free credits',
    text: `Hi ${name || 'there'},\n\nWelcome to Jobfinda AI. You have 15 free credits to start — each job application uses 5 credits.\n\nHappy job hunting,\nJobfinda AI`,
  }),
  login: (name) => ({
    subject: 'New sign-in to Jobfinda AI',
    text: `Hi ${name || 'there'},\n\nYou just signed in to Jobfinda AI. If this wasn't you, change your password right away.\n\nJobfinda AI`,
  }),
  creditsAdded: (name, amount, balance) => ({
    subject: `Your Jobfinda AI credits: +${amount} (balance ${balance})`,
    text: `Hi ${name || 'there'},\n\n${amount} credits were added to your Jobfinda AI account. Your new balance is ${balance}.\n\nJobfinda AI`,
  }),
  passwordChanged: (name) => ({
    subject: 'Your Jobfinda AI password was changed',
    text: `Hi ${name || 'there'},\n\nYour Jobfinda AI password was changed. If this wasn't you, reset your password immediately.\n\nJobfinda AI`,
  }),
  applicationSubmitted: (name, job) => ({
    subject: `Application submitted: ${job.title} at ${job.company}`,
    text: `Hi ${name || 'there'},\n\nGood news — your application for ${job.title} at ${job.company} has been submitted.\n\nYou can review it in Job History in your Jobfinda AI dashboard.\n\nJobfinda AI`,
  }),
  resetCode: (name, code) => ({
    subject: 'Your Jobfinda AI password reset code',
    text: `Hi ${name || 'there'},\n\nYour password reset code is: ${code}\n\nIt expires in 15 minutes. If you didn't ask for this, ignore this email.\n\nJobfinda AI`,
  }),
};

module.exports = { sendEmail, notify, TEMPLATES, FROM };
