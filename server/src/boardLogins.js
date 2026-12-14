'use strict';
/**
 * Jobfinda AI — board logins (applicant's own job-board accounts).
 *
 * SECURITY — read this before touching this file:
 * - A board password must be USABLE (sent to the board's own login flow),
 *   so a salted hash is not enough. It is stored ENCRYPTED at rest with
 *   AES-256-GCM. The key is derived (scrypt) from a server secret:
 *   BOARD_CREDENTIAL_KEY if set in the environment, otherwise the
 *   JWT_SECRET. Set BOARD_CREDENTIAL_KEY to a long random value in
 *   /etc/jobfinda/env on the VPS — if the secret changes, previously
 *   saved board logins become undecryptable and the user must re-enter
 *   them (that is by design: the key is never stored in the database).
 * - Passwords are NEVER returned by any API, NEVER logged, and NEVER
 *   sent anywhere except to that board's own login/submission flow.
 *   The list endpoint returns only { board, username, hasLogin }.
 * - Logins are PER BOARD: a LinkedIn login is stored under 'linkedin'
 *   and is never used for any other board.
 * - The user can remove a board login at any time (DELETE); removal
 *   deletes the row, including the encrypted password.
 *
 * HONEST LIMIT: there is currently no official LinkedIn / Indeed /
 * etc. API that lets a server sign in as the applicant and submit an
 * application, and boards block automated sign-in (and usually require
 * 2FA / a captcha in a real browser). So a saved login enables the
 * agent to prepare the packet and retry the live flow, but the actual
 * board sign-in cannot be completed by this server today — see
 * submitViaBoardLogin in apply.js. The retry therefore never fakes a
 * submission: it reports clearly that the board still needs the user
 * to finish signing in in their browser. Wiring a real board API or
 * a browser-automation submitter is the remaining integration step.
 */
const crypto = require('crypto');
const { getDb, uid, nowIso } = require('./db');

const BOARDS = ['linkedin', 'indeed', 'ziprecruiter', 'glassdoor', 'monster', 'simplyhired', 'snagajob', 'careerbuilder', 'dice', 'usajobs'];

function encryptionKey() {
  const secret = process.env.BOARD_CREDENTIAL_KEY || process.env.JWT_SECRET || 'jobfinda-dev-secret';
  return crypto.scryptSync(secret, 'jobfinda-board-logins', 32);
}

function encrypt(plain) {
  const key = encryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

function decrypt(blob) {
  const key = encryptionKey();
  const buf = Buffer.from(blob, 'base64');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const enc = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

function normalizeBoard(board) {
  const b = String(board || '').toLowerCase().replace(/[\s_-]/g, '');
  return BOARDS.find((x) => x.replace(/[\s_-]/g, '') === b) || null;
}

const PASSWORD_BOARDS_BANNED = new Set(['linkedin', 'indeed']);

function passwordsAllowed() {
  return process.env.ALLOW_BOARD_PASSWORDS === '1';
}

function saveBoardLogin(userId, board, username, password) {
  const b = normalizeBoard(board);
  if (!b) throw Object.assign(new Error('unknown job board'), { status: 400 });
  if (PASSWORD_BOARDS_BANNED.has(b)) {
    throw Object.assign(new Error('LinkedIn and Indeed do not allow automated applications. Jobfinda will not store that password. The agent prepares your packet and you submit it yourself.'), { status: 403 });
  }
  if (!passwordsAllowed()) {
    throw Object.assign(new Error('Saving job-board passwords is turned off. Jobfinda prepares your application packet and waits for your approval before anything is submitted.'), { status: 403 });
  }
  if (!username || !String(username).trim()) throw Object.assign(new Error('board email / username is required'), { status: 400 });
  if (!password) throw Object.assign(new Error('board password is required'), { status: 400 });
  const d = getDb();
  const existing = d.prepare('SELECT id FROM board_logins WHERE user_id=? AND board=?').get(userId, b);
  const enc = encrypt(String(password));
  if (existing) {
    d.prepare('UPDATE board_logins SET username=?, password_enc=?, updated_at=? WHERE id=?')
      .run(String(username).trim(), enc, nowIso(), existing.id);
  } else {
    d.prepare('INSERT INTO board_logins (id, user_id, board, username, password_enc) VALUES (?,?,?,?,?)')
      .run(uid('blogin_'), userId, b, String(username).trim(), enc);
  }
  return { board: b, username: String(username).trim(), hasLogin: true };
}

function listBoardLogins(userId) {
  const rows = getDb().prepare('SELECT board, username FROM board_logins WHERE user_id=? ORDER BY board ASC').all(userId);
  return rows.map((r) => ({ board: r.board, username: r.username, hasLogin: true }));
}

function hasBoardLogin(userId, board) {
  const b = normalizeBoard(board);
  if (!b) return false;
  return !!getDb().prepare('SELECT id FROM board_logins WHERE user_id=? AND board=?').get(userId, b);
}

/** Decrypts the password — callers must never log or return it. */
function getBoardLogin(userId, board) {
  const b = normalizeBoard(board);
  if (!b) return null;
  const row = getDb().prepare('SELECT * FROM board_logins WHERE user_id=? AND board=?').get(userId, b);
  if (!row) return null;
  try {
    return { board: b, username: row.username, password: decrypt(row.password_enc) };
  } catch {
    return { board: b, username: row.username, password: null, undecryptable: true };
  }
}

function deleteBoardLogin(userId, board) {
  const b = normalizeBoard(board);
  if (!b) throw Object.assign(new Error('unknown job board'), { status: 400 });
  getDb().prepare('DELETE FROM board_logins WHERE user_id=? AND board=?').run(userId, b);
  return { ok: true, board: b };
}

module.exports = { BOARDS, normalizeBoard, saveBoardLogin, listBoardLogins, hasBoardLogin, getBoardLogin, deleteBoardLogin };
