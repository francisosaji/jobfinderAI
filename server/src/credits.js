'use strict';
/**
 * Jobfinda AI — credits ledger.
 * Rules: 15 free credits on signup; 5 credits per application; never apply
 * when balance < 5; never apply to the same job twice (enforced in apply.js
 * via the UNIQUE(user_id, job_id) index + a pre-check).
 */
const { getDb, uid, nowIso, withTransaction } = require('./db');
const { sendEmail, notify, TEMPLATES } = require('./email');

const WELCOME_CREDITS = 15;
const COST_PER_APPLICATION = 5;

function getBalance(userId) {
  const row = getDb().prepare('SELECT credits FROM users WHERE id=?').get(userId);
  return row ? row.credits : 0;
}

/** Add credits (positive only) and record the ledger entry. */
function addCredits(userId, amount, reason, refId = null, { email = true } = {}) {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('amount must be a positive integer');
  const d = getDb();
  const balance = withTransaction(d, () => {
    const user = d.prepare('SELECT * FROM users WHERE id=?').get(userId);
    if (!user) throw new Error('user not found');
    const bal = user.credits + amount;
    d.prepare('UPDATE users SET credits=?, updated_at=? WHERE id=?').run(bal, nowIso(), userId);
    d.prepare(`INSERT INTO credit_transactions (id, user_id, amount, balance_after, reason, ref_id)
               VALUES (?,?,?,?,?,?)`).run(uid('ct_'), userId, amount, bal, reason, refId);
    return bal;
  });
  if (email) {
    const user = d.prepare('SELECT * FROM users WHERE id=?').get(userId);
    const t = TEMPLATES.creditsAdded(user.name, amount, balance);
    sendEmail({ userId, to: user.email, subject: t.subject, text: t.text, html: t.html, kind: 'credits_added' }).catch(() => {});
    notify(d, userId, 'credits_added', `+${amount} credits`, `Your balance is now ${balance} credits.`);
  }
  return balance;
}

/** Deduct credits atomically; returns false (no change) when balance is too low. */
function deductCredits(userId, amount, reason, refId = null, inTransaction = false) {
  const d = getDb();
  const change = () => {
    const user = d.prepare('SELECT * FROM users WHERE id=?').get(userId);
    if (!user) throw new Error('user not found');
    if (user.credits < amount) return null;
    const bal = user.credits - amount;
    d.prepare('UPDATE users SET credits=?, updated_at=? WHERE id=?').run(bal, nowIso(), userId);
    d.prepare(`INSERT INTO credit_transactions (id, user_id, amount, balance_after, reason, ref_id)
               VALUES (?,?,?,?,?,?)`).run(uid('ct_'), userId, -amount, bal, reason, refId);
    return bal;
  };
  return inTransaction ? change() : withTransaction(d, change);
}

function listTransactions(userId, limit = 50) {
  return getDb().prepare(
    'SELECT * FROM credit_transactions WHERE user_id=? ORDER BY created_at DESC LIMIT ?'
  ).all(userId, limit);
}

module.exports = { WELCOME_CREDITS, COST_PER_APPLICATION, getBalance, addCredits, deductCredits, listTransactions };
