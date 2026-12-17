'use strict';
/**
 * Jobfinda AI — admin.
 * Roles: user / admin / super_admin. Super Admin is donfrancis89@gmail.com.
 * - Super Admin invites/manages admins, grants permissions, manually credits
 *   any user (incl. other admins), suspends any user account.
 * - Admin cannot remove a Super Admin; the Super Admin account can never be
 *   removed, demoted or suspended (enforced here).
 * - All-users job history is gated on the `view_all_history` permission
 *   (granted to super_admin by default; admins only if granted).
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { getDb, uid, nowIso } = require('./db');
const { SUPER_ADMIN_EMAIL } = require('./auth');
const { addCredits } = require('./credits');
const { sendEmail, TEMPLATES } = require('./email');

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function isSuperAdmin(user) { return user && (user.role === 'super_admin' || user.email === SUPER_ADMIN_EMAIL); }
function isAdmin(user) { return user && (user.role === 'admin' || user.role === 'super_admin'); }

function hasPermission(userId, permission) {
  const d = getDb();
  const user = d.prepare('SELECT * FROM users WHERE id=?').get(userId);
  if (!user) return false;
  if (user.role === 'super_admin') return true;
  return !!d.prepare('SELECT 1 FROM admin_permissions WHERE user_id=? AND permission=?').get(userId, permission);
}

function requireAdmin(req, res, next) {
  if (!isAdmin(req.user)) return res.status(403).json({ error: 'admin access required' });
  next();
}
function requireSuperAdmin(req, res, next) {
  if (!isSuperAdmin(req.user)) return res.status(403).json({ error: 'super admin access required' });
  next();
}

function audit(actorId, action, targetType, targetId, detail) {
  getDb().prepare('INSERT INTO audit_log (id, actor_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)')
    .run(uid('au_'), actorId || null, action, targetType || null, targetId || null, detail ? JSON.stringify(detail) : null);
}

async function inviteAdmin(inviter, email, role = 'admin', permissions = []) {
  if (role === 'super_admin' && !isSuperAdmin(inviter)) throw Object.assign(new Error('only the super admin can invite a super admin'), { status: 403 });
  const d = getDb();
  const norm = String(email).trim().toLowerCase();
  const token = crypto.randomBytes(24).toString('hex');
  const id = uid('inv_');
  d.prepare(`INSERT INTO admin_invites (id, email, role, invited_by, token_hash, expires_at)
             VALUES (?,?,?,?,?,?)`).run(id, norm, role, inviter.id, await bcrypt.hash(token, 10),
    new Date(Date.now() + INVITE_TTL_MS).toISOString());
  // Permissions chosen for the invited Admin are stored so they apply when
  // the invitee joins. Super Admins get everything by role.
  const existing = d.prepare('SELECT * FROM users WHERE email=?').get(norm);
  if (existing && role === 'admin' && Array.isArray(permissions)) {
    for (const p of permissions) {
      d.prepare('INSERT OR IGNORE INTO admin_permissions (id, user_id, permission, granted_by) VALUES (?,?,?,?)')
        .run(uid('ap_'), existing.id, p, inviter.id);
    }
  }
  audit(inviter.id, 'admin_invite', 'admin_invite', id, { email: norm, role });
  const inviteMail = TEMPLATES.adminInvite(role, token);
  await sendEmail({
    to: norm, subject: inviteMail.subject, text: inviteMail.text, html: inviteMail.html, kind: 'admin_invite',
  });
  // Token is returned here for the API response in test/dev only; in
  // production the email is the delivery channel. Never log it elsewhere.
  return { id, email: norm, role, token };
}

function listUsers({ limit = 100, offset = 0 } = {}) {
  const rows = getDb().prepare(
    `SELECT id, email, name, role, status, credits, created_at, last_seen_at
     FROM users ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(limit, offset);
  const d = getDb();
  return rows.map((u) => {
    const perms = d.prepare('SELECT permission FROM admin_permissions WHERE user_id=?').all(u.id).map((r) => r.permission);
    const invite = d.prepare('SELECT role FROM admin_invites WHERE email=? ORDER BY created_at DESC LIMIT 1').get(u.email);
    return { ...u, permissions: perms, invitedRole: invite ? invite.role : null };
  });
}

function setPermission(admin, targetUserId, permission, granted = true) {
  const d = getDb();
  const target = d.prepare('SELECT * FROM users WHERE id=?').get(targetUserId);
  if (!target) throw Object.assign(new Error('user not found'), { status: 404 });
  if (granted) {
    d.prepare('INSERT OR IGNORE INTO admin_permissions (id, user_id, permission, granted_by) VALUES (?,?,?,?)')
      .run(uid('ap_'), targetUserId, permission, admin.id);
  } else {
    d.prepare('DELETE FROM admin_permissions WHERE user_id=? AND permission=?').run(targetUserId, permission);
  }
  audit(admin.id, granted ? 'grant_permission' : 'revoke_permission', 'user', targetUserId, { permission });
  return { ok: true, permission, granted };
}

function manualCredit(admin, targetUserId, amount, reason) {
  const d = getDb();
  const target = d.prepare('SELECT * FROM users WHERE id=?').get(targetUserId);
  if (!target) throw Object.assign(new Error('user not found'), { status: 404 });
  const balance = addCredits(targetUserId, amount, reason || 'manual_credit_by_admin', null, { email: true });
  audit(admin.id, 'manual_credit', 'user', targetUserId, { amount, balance });
  return { balance };
}

function suspendUser(admin, targetUserId, suspend = true) {
  const d = getDb();
  const target = d.prepare('SELECT * FROM users WHERE id=?').get(targetUserId);
  if (!target) throw Object.assign(new Error('user not found'), { status: 404 });
  if (target.email === SUPER_ADMIN_EMAIL) throw Object.assign(new Error('the super admin account cannot be suspended'), { status: 403 });
  const status = suspend ? 'suspended' : 'active';
  d.prepare("UPDATE users SET status=?, updated_at=? WHERE id=?").run(status, nowIso(), targetUserId);
  audit(admin.id, suspend ? 'suspend_user' : 'unsuspend_user', 'user', targetUserId, { status });
  return { status };
}

function removeAdmin(admin, targetUserId) {
  const d = getDb();
  const target = d.prepare('SELECT * FROM users WHERE id=?').get(targetUserId);
  if (!target) throw Object.assign(new Error('user not found'), { status: 404 });
  if (target.email === SUPER_ADMIN_EMAIL || target.role === 'super_admin') {
    throw Object.assign(new Error('a super admin cannot be removed'), { status: 403 });
  }
  if (target.role !== 'admin') throw Object.assign(new Error('target is not an admin'), { status: 400 });
  d.prepare("UPDATE users SET role='user', updated_at=? WHERE id=?").run(nowIso(), targetUserId);
  d.prepare('DELETE FROM admin_permissions WHERE user_id=?').run(targetUserId);
  audit(admin.id, 'remove_admin', 'user', targetUserId, {});
  return { ok: true };
}

function setRole(admin, targetUserId, role) {
  const d = getDb();
  const target = d.prepare('SELECT * FROM users WHERE id=?').get(targetUserId);
  if (!target) throw Object.assign(new Error('user not found'), { status: 404 });
  if (target.email === SUPER_ADMIN_EMAIL) throw Object.assign(new Error('the super admin account cannot be demoted'), { status: 403 });
  // Only a Super Admin can promote someone to Super Admin (route enforces
  // requireSuperAdmin); Admins can be given the admin level by a Super Admin.
  if (!['user', 'admin', 'super_admin'].includes(role)) throw Object.assign(new Error('invalid role'), { status: 400 });
  d.prepare('UPDATE users SET role=?, updated_at=? WHERE id=?').run(role, nowIso(), targetUserId);
  audit(admin.id, 'set_role', 'user', targetUserId, { role });
  return { ok: true, role };
}

function allUsersJobHistory({ limit = 100, offset = 0 } = {}) {
  const rows = getDb().prepare(
    `SELECT a.*, u.email AS user_email, j.title AS job_title, j.company AS job_company, j.source AS job_source, j.url AS job_url
     FROM applications a JOIN users u ON u.id=a.user_id JOIN jobs j ON j.id=a.job_id
     ORDER BY a.created_at DESC LIMIT ? OFFSET ?`).all(limit, offset);
  // Same posting twice for one user must not inflate the admin view either.
  const deduped = require('./history').dedupeHistoryRows(rows.map((r) => ({ ...r, job: { title: r.job_title, company: r.job_company, source: r.job_source, url: r.job_url } })));
  return deduped.map(({ job, ...r }) => r);
}

module.exports = {
  isSuperAdmin, isAdmin, hasPermission, requireAdmin, requireSuperAdmin, audit,
  inviteAdmin, listUsers, manualCredit, suspendUser, removeAdmin, setRole, setPermission, allUsersJobHistory,
};
