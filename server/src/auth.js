'use strict';
/**
 * Jobfinda AI — auth.
 * - bcryptjs salted hashes; JWT bound to a server-side session row.
 * - Sessions: 12h idle expiry (last_seen_at refreshed on each authed call);
 *   explicit logout revokes; a single rejected token never logs anyone out.
 * - Forgot password: 6-digit code, valid 15 minutes, hashed at rest.
 * - Close account: password check, then status='closed' + sessions revoked.
 * - Guest progress: a guest_id's profile/resumes are adopted on signup/login.
 * - Super Admin email: donfrancis89@gmail.com (spec). That account can never
 *   be removed, demoted or suspended — enforced here and in admin.js.
 */
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { getDb, uid, nowIso } = require('./db');
const { WELCOME_CREDITS, addCredits } = require('./credits');
const { sendEmail, notify, TEMPLATES } = require('./email');

const SUPER_ADMIN_EMAIL = 'donfrancis89@gmail.com';
const SUPER_ADMIN_GRANT_CREDITS = 1000; // exactly once; total 1015 with welcome credits
const IDLE_TIMEOUT_MS = 12 * 60 * 60 * 1000; // 12 hours
const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-change-me';
const RESET_CODE_TTL_MS = 15 * 60 * 1000;

function hashToken(t) { return crypto.createHash('sha256').update(t).digest('hex'); }
function newToken(userId) { return jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: '12h' }); }

function createSession(userId, req) {
  const d = getDb();
  const token = newToken(userId);
  const expires = new Date(Date.now() + IDLE_TIMEOUT_MS).toISOString();
  d.prepare(`INSERT INTO sessions (id, user_id, token_hash, expires_at, user_agent, ip)
             VALUES (?,?,?,?,?,?)`).run(
    uid('ss_'), userId, hashToken(token), expires,
    (req && req.headers && req.headers['user-agent']) || null,
    (req && req.ip) || null);
  return token;
}

function touchSession(token) {
  const d = getDb();
  const row = d.prepare('SELECT * FROM sessions WHERE token_hash=? AND revoked_at IS NULL').get(hashToken(token));
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null; // idle-expired
  const expires = new Date(Date.now() + IDLE_TIMEOUT_MS).toISOString();
  d.prepare('UPDATE sessions SET last_seen_at=?, expires_at=? WHERE id=?').run(nowIso(), expires, row.id);
  d.prepare('UPDATE users SET last_seen_at=? WHERE id=?').run(nowIso(), row.user_id);
  return row.user_id;
}

function verifyToken(token) {
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    return touchSession(token) ? payload.sub : null;
  } catch { return null; }
}

function revokeSession(token) {
  getDb().prepare('UPDATE sessions SET revoked_at=? WHERE token_hash=?').run(nowIso(), hashToken(token));
}
function revokeAllSessions(userId) {
  getDb().prepare('UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(nowIso(), userId);
}

/** Adopt guest data (profile + resumes) into the new/logged-in account. */
function adoptGuest(userId, guestId) {
  if (!guestId) return;
  const d = getDb();
  d.prepare('UPDATE profiles SET user_id=?, guest_id=NULL WHERE guest_id=? AND user_id IS NULL').run(userId, guestId);
  d.prepare('UPDATE resumes SET user_id=?, guest_id=NULL WHERE guest_id=? AND user_id IS NULL').run(userId, guestId);
}

async function signup({ email, password, name, guestId }) {
  const d = getDb();
  const norm = String(email).trim().toLowerCase();
  if (d.prepare('SELECT id FROM users WHERE email=?').get(norm)) throw Object.assign(new Error('email already registered'), { status: 409 });
  if (!password || password.length < 8) throw Object.assign(new Error('password must be at least 8 characters'), { status: 400 });
  const id = uid('u_');
  const role = norm === SUPER_ADMIN_EMAIL ? 'super_admin' : 'user';
  const hash = await bcrypt.hash(password, 12);
  d.prepare('INSERT INTO users (id, email, password_hash, name, role, credits) VALUES (?,?,?,?,?,0)')
    .run(id, norm, hash, name || null, role);
  addCredits(id, WELCOME_CREDITS, 'welcome', null, { email: false });
  if (norm === SUPER_ADMIN_EMAIL) addCredits(id, SUPER_ADMIN_GRANT_CREDITS, 'super_admin_grant', null, { email: false });
  adoptGuest(id, guestId);
  const t = TEMPLATES.welcome(name);
  sendEmail({ userId: id, to: norm, subject: t.subject, text: t.text, kind: 'signup' }).catch(() => {});
  notify(d, id, 'welcome', 'Welcome to Jobfinda AI', `You received ${WELCOME_CREDITS} free credits.`);
  return { id, email: norm, name: name || null, role, credits: getDb().prepare('SELECT credits FROM users WHERE id=?').get(id).credits };
}

async function login({ email, password, guestId }, req) {
  const d = getDb();
  const norm = String(email).trim().toLowerCase();
  const user = d.prepare('SELECT * FROM users WHERE email=?').get(norm);
  if (!user) throw Object.assign(new Error('invalid credentials'), { status: 401 });
  if (user.status === 'closed') throw Object.assign(new Error('account is closed'), { status: 403 });
  if (user.status === 'suspended') throw Object.assign(new Error('account is suspended'), { status: 403 });
  if (!(await bcrypt.compare(password, user.password_hash))) throw Object.assign(new Error('invalid credentials'), { status: 401 });
  adoptGuest(user.id, guestId);
  const token = createSession(user.id, req);
  const t = TEMPLATES.login(user.name);
  sendEmail({ userId: user.id, to: user.email, subject: t.subject, text: t.text, kind: 'login' }).catch(() => {});
  return { token, user: publicUser(user) };
}

function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name, role: u.role, status: u.status, credits: u.credits, created_at: u.created_at };
}

async function requestPasswordReset(email) {
  const d = getDb();
  const norm = String(email).trim().toLowerCase();
  const user = d.prepare('SELECT * FROM users WHERE email=?').get(norm);
  // Always return success-shaped result to avoid account enumeration.
  if (!user) return { ok: true };
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const codeHash = await bcrypt.hash(code, 10);
  d.prepare('INSERT INTO password_resets (id, user_id, code_hash, expires_at) VALUES (?,?,?,?)')
    .run(uid('pr_'), user.id, codeHash, new Date(Date.now() + RESET_CODE_TTL_MS).toISOString());
  const t = TEMPLATES.resetCode(user.name, code);
  await sendEmail({ userId: user.id, to: user.email, subject: t.subject, text: t.text, kind: 'password_reset' });
  return { ok: true };
}

async function confirmPasswordReset(email, code, newPassword) {
  const d = getDb();
  const norm = String(email).trim().toLowerCase();
  const user = d.prepare('SELECT * FROM users WHERE email=?').get(norm);
  if (!user) throw Object.assign(new Error('invalid code'), { status: 400 });
  const rows = d.prepare(`SELECT * FROM password_resets WHERE user_id=? AND used_at IS NULL
    AND expires_at > ? ORDER BY created_at DESC`).all(user.id, nowIso());
  let match = null;
  for (const r of rows) if (await bcrypt.compare(String(code), r.code_hash)) { match = r; break; }
  if (!match) throw Object.assign(new Error('invalid or expired code'), { status: 400 });
  if (!newPassword || newPassword.length < 8) throw Object.assign(new Error('password must be at least 8 characters'), { status: 400 });
  d.prepare('UPDATE password_resets SET used_at=? WHERE id=?').run(nowIso(), match.id);
  d.prepare('UPDATE users SET password_hash=?, updated_at=? WHERE id=?').run(await bcrypt.hash(newPassword, 12), nowIso(), user.id);
  revokeAllSessions(user.id);
  return { ok: true };
}

async function changePassword(userId, currentPassword, newPassword) {
  const d = getDb();
  const user = d.prepare('SELECT * FROM users WHERE id=?').get(userId);
  if (!user) throw Object.assign(new Error('user not found'), { status: 404 });
  if (!(await bcrypt.compare(currentPassword, user.password_hash))) throw Object.assign(new Error('current password is incorrect'), { status: 400 });
  if (!newPassword || newPassword.length < 8) throw Object.assign(new Error('password must be at least 8 characters'), { status: 400 });
  d.prepare('UPDATE users SET password_hash=?, updated_at=? WHERE id=?').run(await bcrypt.hash(newPassword, 12), nowIso(), userId);
  const t = TEMPLATES.passwordChanged(user.name);
  sendEmail({ userId, to: user.email, subject: t.subject, text: t.text, kind: 'password_change' }).catch(() => {});
  return { ok: true };
}

async function closeAccount(userId, password) {
  const d = getDb();
  const user = d.prepare('SELECT * FROM users WHERE id=?').get(userId);
  if (!user) throw Object.assign(new Error('user not found'), { status: 404 });
  if (user.email === SUPER_ADMIN_EMAIL) throw Object.assign(new Error('the super admin account cannot be closed'), { status: 403 });
  if (!(await bcrypt.compare(password, user.password_hash))) throw Object.assign(new Error('password is incorrect'), { status: 400 });
  d.prepare("UPDATE users SET status='closed', closed_at=?, updated_at=? WHERE id=?").run(nowIso(), nowIso(), userId);
  revokeAllSessions(userId);
  return { ok: true };
}

/** Express middleware: Bearer token -> req.user (or 401). */
function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'authentication required' });
  const userId = verifyToken(token);
  if (!userId) return res.status(401).json({ error: 'invalid or expired session' });
  const user = getDb().prepare('SELECT * FROM users WHERE id=?').get(userId);
  if (!user || user.status === 'closed' || user.status === 'suspended') {
    return res.status(401).json({ error: 'account unavailable' });
  }
  req.user = publicUser(user);
  req.token = token;
  next();
}

module.exports = {
  SUPER_ADMIN_EMAIL, IDLE_TIMEOUT_MS, signup, login, publicUser,
  requestPasswordReset, confirmPasswordReset, changePassword, closeAccount,
  requireAuth, revokeSession, revokeAllSessions, createSession, verifyToken,
};
