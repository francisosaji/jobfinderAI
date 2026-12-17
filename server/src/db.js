'use strict';
/**
 * Jobfinda AI — database layer (node:sqlite, built into Node 22+).
 * WAL mode. Migrations 0001-0011, applied in order, tracked in `migrations`.
 * Data dir: env DATA_DIR (default ./data, relative to server root).
 * No secrets or real user data are seeded. The only seeded account-adjacent
 * fact is the Super Admin email (donfrancis89@gmail.com) from the product
 * spec; no password/credentials are created for it here.
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = process.env.DATABASE_PATH || path.join(DATA_DIR, 'jobfinda.db');

let db = null;

/** One-time backfill: every account that already exists when email
 * verification ships is treated as verified. New signups leave the
 * column null until they verify. Exported so tests can replay it. */
const GRANDFATHER_VERIFIED_SQL = `UPDATE users SET email_verified_at = COALESCE(created_at, datetime('now')) WHERE email_verified_at IS NULL;`;

const MIGRATIONS = [
  // 0001 users
  [`0001_users`, `
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin','super_admin')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
      credits INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen_at TEXT,
      closed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
    CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
  `],
  // 0002 sessions (12h idle expiry; bound to user; explicit logout)
  [`0002_sessions`, `
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      user_agent TEXT,
      ip TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);
  `],
  // 0003 profiles + guest data (guest progress carries into account on signup/login)
  [`0003_profiles`, `
    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      guest_id TEXT,
      role_title TEXT, industry TEXT, experience_years INTEGER,
      location TEXT, work_type TEXT, salary_min INTEGER, salary_max INTEGER,
      must_haves TEXT DEFAULT '[]', dealbreakers TEXT DEFAULT '[]',
      summary TEXT, skills TEXT DEFAULT '[]',
      chat_state TEXT DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_profiles_user ON profiles(user_id);
    CREATE INDEX IF NOT EXISTS idx_profiles_guest ON profiles(guest_id);
  `],
  // 0004 resumes
  [`0004_resumes`, `
    CREATE TABLE IF NOT EXISTS resumes (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      guest_id TEXT,
      original_name TEXT NOT NULL,
      mime_type TEXT, size_bytes INTEGER,
      storage_path TEXT, text_content TEXT,
      tailored_text TEXT, tailored_for_job_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_resumes_user ON resumes(user_id);
  `],
  // 0005 jobs (scanned postings, deduped by posting URL / job ID)
  [`0005_jobs`, `
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      external_id TEXT,
      source TEXT NOT NULL,
      title TEXT NOT NULL, company TEXT NOT NULL,
      location TEXT, work_type TEXT, salary_min INTEGER, salary_max INTEGER,
      description TEXT, url TEXT NOT NULL UNIQUE,
      apply_type TEXT NOT NULL DEFAULT 'company' CHECK (apply_type IN ('company','ats','email','board')),
      apply_email TEXT, posted_at TEXT, match_score INTEGER,
      raw_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_jobs_source ON jobs(source);
    CREATE INDEX IF NOT EXISTS idx_jobs_url ON jobs(url);
  `],
  // 0006 applications / job history
  [`0006_applications`, `
    CREATE TABLE IF NOT EXISTS applications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      job_id TEXT NOT NULL REFERENCES jobs(id),
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','submitted','needs_account','failed','cancelled')),
      origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','scheduled','bulk')),
      credits_charged INTEGER NOT NULL DEFAULT 0,
      packet_json TEXT, cover_letter TEXT, tailored_resume_id TEXT,
      submitted_at TEXT, failure_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_apps_user_job ON applications(user_id, job_id);
    CREATE INDEX IF NOT EXISTS idx_apps_user ON applications(user_id);
  `],
  // 0007 credits ledger + payments
  [`0007_credits_payments`, `
    CREATE TABLE IF NOT EXISTS credit_transactions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      amount INTEGER NOT NULL, balance_after INTEGER NOT NULL,
      reason TEXT NOT NULL, ref_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_credits_user ON credit_transactions(user_id);
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      stripe_session_id TEXT UNIQUE, stripe_payment_intent_id TEXT,
      pack TEXT NOT NULL, credits INTEGER NOT NULL, amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'usd', status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','paid','failed','refunded')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      paid_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id);
    CREATE INDEX IF NOT EXISTS idx_payments_session ON payments(stripe_session_id);
  `],
  // 0008 notifications + email outbox (fallback when no SMTP is configured)
  [`0008_notifications_emails`, `
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL, title TEXT NOT NULL, body TEXT,
      read_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_notifs_user ON notifications(user_id);
    CREATE TABLE IF NOT EXISTS emails (
      id TEXT PRIMARY KEY,
      user_id TEXT, to_email TEXT NOT NULL,
      subject TEXT NOT NULL, body_text TEXT, body_html TEXT,
      kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued','sent','failed')),
      provider_message_id TEXT, error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      sent_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_emails_to ON emails(to_email);
    CREATE INDEX IF NOT EXISTS idx_emails_status ON emails(status);
    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL, expires_at TEXT NOT NULL,
      used_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_resets_user ON password_resets(user_id);
  `],
  // 0009 admins / invites
  [`0009_admins`, `
    CREATE TABLE IF NOT EXISTS admin_invites (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin','super_admin')),
      invited_by TEXT REFERENCES users(id), token_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','revoked','expired')),
      expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_invites_email ON admin_invites(email);
    CREATE TABLE IF NOT EXISTS admin_permissions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      permission TEXT NOT NULL,
      granted_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, permission)
    );
  `],
  // 0010 automations + audit
  [`0010_automation_audit`, `
    CREATE TABLE IF NOT EXISTS automations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT, days TEXT NOT NULL DEFAULT '[]',
      time_of_day TEXT NOT NULL DEFAULT '09:00', timezone TEXT NOT NULL DEFAULT 'America/New_York',
      applications_per_day INTEGER NOT NULL DEFAULT 3,
      max_credits_per_day INTEGER NOT NULL DEFAULT 15,
      min_match INTEGER NOT NULL DEFAULT 60,
      saved_search_json TEXT DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','cancelled')),
      last_run_at TEXT, next_run_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_automations_user ON automations(user_id);
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      actor_id TEXT, action TEXT NOT NULL, target_type TEXT, target_id TEXT,
      detail TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log(actor_id);
    CREATE TABLE IF NOT EXISTS migrations (
      id TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `],
  // 0011 application tracker stage (Ready / Applied / Interviewing / Offer /
  // Rejected) — the applicant-facing pipeline stage, separate from the
  // submission status. Added idempotently: ALTER fails on existing DBs that
  // already have the column, so initDb tolerates that.
  [`0011_application_stage`, `ALTER TABLE applications ADD COLUMN stage TEXT;`],
  // 0012 live bulk application runs — the server works through selected jobs
  // one at a time and the client polls the run, so the user watches each
  // job move through the steps in real time.
  [`0012_bulk_runs`, `
    CREATE TABLE IF NOT EXISTS bulk_runs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','queued','done')),
      total INTEGER NOT NULL DEFAULT 0,
      done INTEGER NOT NULL DEFAULT 0,
      credits_charged INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_bulk_runs_user ON bulk_runs(user_id);
    CREATE TABLE IF NOT EXISTS bulk_run_items (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES bulk_runs(id) ON DELETE CASCADE,
      job_id TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      step TEXT NOT NULL DEFAULT '',
      step_index INTEGER NOT NULL DEFAULT -1,
      status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued','working','submitted','needs_account','failed','skipped')),
      reason TEXT,
      credits_charged INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_bulk_items_run ON bulk_run_items(run_id);
  `],
  // 0013 board logins — the applicant's own job-board credentials, stored
  // ENCRYPTED at rest (AES-256-GCM, see server/src/boardLogins.js). The
  // password column holds only the encrypted blob; no plain-text password
  // is ever stored, logged, or returned by any API.
  [`0013_board_logins`, `
    CREATE TABLE IF NOT EXISTS board_logins (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      board TEXT NOT NULL,
      username TEXT NOT NULL,
      password_enc TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, board)
    );
    CREATE INDEX IF NOT EXISTS idx_board_logins_user ON board_logins(user_id);
  `],
  // 0014 jobs the applicant saved from the Jobs tab.
  [`0014_saved_jobs`, `
    CREATE TABLE IF NOT EXISTS saved_jobs (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, job_id)
    );
    CREATE INDEX IF NOT EXISTS idx_saved_jobs_user ON saved_jobs(user_id);
  `],
  // 0015 per-user email notification preferences. Missing row = all on.
  [`0015_user_preferences`, `
    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      email_login INTEGER NOT NULL DEFAULT 1,
      email_applications INTEGER NOT NULL DEFAULT 1,
      email_credits INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `],
  [`0016_resume_label`, `ALTER TABLE resumes ADD COLUMN tailored_label TEXT;`],
  [`0017_bulk_run_phase`, `ALTER TABLE bulk_runs ADD COLUMN phase TEXT;`],
  [`0018_jobs_dedupe_key`, `ALTER TABLE jobs ADD COLUMN dedupe_key TEXT;`],
  [`0019_jobs_dedupe_index`, `CREATE INDEX IF NOT EXISTS idx_jobs_dedupe ON jobs(dedupe_key);`],
  // 0020 email verification. Null means not verified. Existing accounts are
  // marked verified in the next migration so current users are not locked out.
  [`0020_email_verified_at`, `ALTER TABLE users ADD COLUMN email_verified_at TEXT;`],
  [`0021_grandfather_verified`, GRANDFATHER_VERIFIED_SQL],
  [`0022_email_verifications`, `
    CREATE TABLE IF NOT EXISTS email_verifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_verify_user ON email_verifications(user_id);
    CREATE INDEX IF NOT EXISTS idx_verify_token ON email_verifications(token_hash);
  `],
  [`0023_password_reset_token`, `ALTER TABLE password_resets ADD COLUMN token_hash TEXT;`],
  [`0024_password_reset_token_index`, `CREATE INDEX IF NOT EXISTS idx_resets_token ON password_resets(token_hash);`],
  [`0025_email_ref_id`, `ALTER TABLE emails ADD COLUMN ref_id TEXT;`],
  [`0026_email_ref_index`, `CREATE INDEX IF NOT EXISTS idx_emails_ref ON emails(user_id, kind, ref_id);`],
  [`0027_login_fingerprints`, `
    CREATE TABLE IF NOT EXISTS login_fingerprints (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      fingerprint_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, fingerprint_hash)
    );
    CREATE INDEX IF NOT EXISTS idx_login_fp_user ON login_fingerprints(user_id);
  `],
  // After the email migrations (0020-0027). needs_click is the held ATS packet.
  // SQLite cannot alter a CHECK, so the applications table is rebuilt.
  [`0028_application_needs_click`, `
    CREATE TABLE applications_ats (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      job_id TEXT NOT NULL REFERENCES jobs(id),
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','submitted','needs_account','needs_click','failed','cancelled')),
      origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','scheduled','bulk')),
      credits_charged INTEGER NOT NULL DEFAULT 0,
      packet_json TEXT, cover_letter TEXT, tailored_resume_id TEXT,
      submitted_at TEXT, failure_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      stage TEXT
    );
    INSERT INTO applications_ats (id, user_id, job_id, status, origin, credits_charged, packet_json, cover_letter, tailored_resume_id, submitted_at, failure_reason, created_at, stage)
      SELECT id, user_id, job_id, status, origin, credits_charged, packet_json, cover_letter, tailored_resume_id, submitted_at, failure_reason, created_at, stage FROM applications;
    DROP TABLE applications;
    ALTER TABLE applications_ats RENAME TO applications;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_apps_user_job ON applications(user_id, job_id);
    CREATE INDEX IF NOT EXISTS idx_apps_user ON applications(user_id);
  `],
  [`0029_application_answers`, `
    CREATE TABLE IF NOT EXISTS application_answers (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      question_key TEXT NOT NULL,
      answer TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, question_key)
    );
  `],
  // 0030 live in-browser handoff. needs_captcha and needs_live keep the filled
  // company form open. SQLite cannot alter a CHECK, so both tables are rebuilt.
  [`0030_application_needs_captcha`, `
    CREATE TABLE applications_live (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      job_id TEXT NOT NULL REFERENCES jobs(id),
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','submitted','needs_account','needs_click','needs_captcha','needs_live','failed','cancelled')),
      origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','scheduled','bulk')),
      credits_charged INTEGER NOT NULL DEFAULT 0,
      packet_json TEXT, cover_letter TEXT, tailored_resume_id TEXT,
      submitted_at TEXT, failure_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      stage TEXT
    );
    INSERT INTO applications_live (id, user_id, job_id, status, origin, credits_charged, packet_json, cover_letter, tailored_resume_id, submitted_at, failure_reason, created_at, stage)
      SELECT id, user_id, job_id, status, origin, credits_charged, packet_json, cover_letter, tailored_resume_id, submitted_at, failure_reason, created_at, stage FROM applications;
    DROP TABLE applications;
    ALTER TABLE applications_live RENAME TO applications;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_apps_user_job ON applications(user_id, job_id);
    CREATE INDEX IF NOT EXISTS idx_apps_user ON applications(user_id);

    CREATE TABLE bulk_run_items_live (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES bulk_runs(id) ON DELETE CASCADE,
      job_id TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      step TEXT NOT NULL DEFAULT '',
      step_index INTEGER NOT NULL DEFAULT -1,
      status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued','working','submitted','needs_account','needs_captcha','needs_live','failed','skipped')),
      reason TEXT,
      credits_charged INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO bulk_run_items_live (id, run_id, job_id, position, step, step_index, status, reason, credits_charged, created_at, updated_at)
      SELECT id, run_id, job_id, position, step, step_index, status, reason, credits_charged, created_at, updated_at FROM bulk_run_items;
    DROP TABLE bulk_run_items;
    ALTER TABLE bulk_run_items_live RENAME TO bulk_run_items;
    CREATE INDEX IF NOT EXISTS idx_bulk_items_run ON bulk_run_items(run_id);
  `],
  ['auto_review_v1', `
    ALTER TABLE automations ADD COLUMN mode TEXT NOT NULL DEFAULT 'review';
    ALTER TABLE automations ADD COLUMN last_summary TEXT;
    CREATE TABLE schedule_runs (
      schedule_id TEXT REFERENCES automations(id) ON DELETE CASCADE,
      local_day TEXT, started_at TEXT NOT NULL, PRIMARY KEY(schedule_id, local_day)
    );
    CREATE TABLE submission_claims (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      job_id TEXT NOT NULL, started_at TEXT NOT NULL
    );
  `],
  ['history_archive_v1', `
    ALTER TABLE applications ADD COLUMN archived_at TEXT;
    ALTER TABLE applications ADD COLUMN history_activity TEXT;
    -- Give existing drafts seven days from upgrade since earlier edits were not dated.
    UPDATE applications SET history_activity=datetime('now');
    CREATE TRIGGER application_history_touch AFTER UPDATE OF status,stage,packet_json,cover_letter,failure_reason ON applications
    BEGIN
      UPDATE applications SET history_activity=datetime('now'), archived_at=NULL WHERE id=NEW.id;
    END;
  `],
  // 0031 auto-apply status machine (Phases 0-2 prerequisites, re-implemented
  // on main — PR #29 carried these but is not mergeable into current main).
  // - applications: needs_verification (click may have happened, no receipt)
  //   and needs_answers join the CHECK; confirmation_json / reason_code /
  //   attempt_count / last_attempt_at / ats_type / apply_url become columns.
  // - submission_claims: PK becomes (user_id, job_id) with a 15-minute
  //   expiry — the old PK (user_id) could permanently block a user.
  // - application_attempts: one row per submit attempt (audit trail).
  // - live_sessions: durable metadata for in-app browser sessions.
  [`0031_auto_apply_status`, `
    CREATE TABLE applications_auto (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      job_id TEXT NOT NULL REFERENCES jobs(id),
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','submitted','needs_account','needs_click','needs_captcha','needs_live','needs_answers','needs_verification','failed','cancelled')),
      origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','scheduled','bulk')),
      credits_charged INTEGER NOT NULL DEFAULT 0,
      packet_json TEXT, cover_letter TEXT, tailored_resume_id TEXT,
      submitted_at TEXT, failure_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      stage TEXT,
      archived_at TEXT,
      history_activity TEXT,
      confirmation_json TEXT,
      reason_code TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      last_attempt_at TEXT,
      ats_type TEXT,
      apply_url TEXT
    );
    INSERT INTO applications_auto (id, user_id, job_id, status, origin, credits_charged, packet_json, cover_letter, tailored_resume_id, submitted_at, failure_reason, created_at, stage, archived_at, history_activity)
      SELECT id, user_id, job_id, status, origin, credits_charged, packet_json, cover_letter, tailored_resume_id, submitted_at, failure_reason, created_at, stage, archived_at, history_activity FROM applications;
    DROP TABLE applications;
    ALTER TABLE applications_auto RENAME TO applications;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_apps_user_job ON applications(user_id, job_id);
    CREATE INDEX IF NOT EXISTS idx_apps_user ON applications(user_id);
    CREATE TRIGGER application_history_touch AFTER UPDATE OF status,stage,packet_json,cover_letter,failure_reason ON applications
    BEGIN
      UPDATE applications SET history_activity=datetime('now'), archived_at=NULL WHERE id=NEW.id;
    END;

    CREATE TABLE submission_claims_auto (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      job_id TEXT NOT NULL,
      started_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      PRIMARY KEY (user_id, job_id)
    );
    INSERT INTO submission_claims_auto (user_id, job_id, started_at, expires_at)
      SELECT user_id, job_id, started_at, datetime(started_at, '+15 minutes') FROM submission_claims;
    DROP TABLE submission_claims;
    ALTER TABLE submission_claims_auto RENAME TO submission_claims;
    CREATE INDEX IF NOT EXISTS idx_claims_expiry ON submission_claims(expires_at);

    CREATE TABLE IF NOT EXISTS application_attempts (
      id TEXT PRIMARY KEY,
      application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      job_id TEXT NOT NULL,
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at TEXT,
      stage TEXT,
      reason_code TEXT,
      diagnostics_json TEXT,
      confirmation_json TEXT,
      credits_charged INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_attempts_app ON application_attempts(application_id);
    CREATE INDEX IF NOT EXISTS idx_attempts_user ON application_attempts(user_id);

    CREATE TABLE IF NOT EXISTS live_sessions (
      application_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      job_id TEXT,
      ats_type TEXT,
      kind TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','confirmed','handoff','lost')),
      notice TEXT,
      apply_url TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_activity_at TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_live_sessions_user ON live_sessions(user_id);
  `],
  // 0032 conversational memory + resume-driven saved searches.
  // - agent_memory: durable per-user facts the agent remembers across
  //   sessions (key/value JSON), so it never re-asks what it already knows.
  //   Guests keep memory only in chat_state; this table is for accounts.
  // - resume_searches: saved searches derived from the applicant's resume
  //   and profile, refreshed daily into the Jobs section.
  [`0032_agent_memory`, `
    CREATE TABLE IF NOT EXISTS agent_memory (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, key)
    );
    CREATE TABLE IF NOT EXISTS resume_searches (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      query TEXT NOT NULL,
      location TEXT,
      work_type TEXT,
      min_match INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'resume',
      last_run_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, query)
    );
    CREATE INDEX IF NOT EXISTS idx_resume_searches_user ON resume_searches(user_id);
  `],
];

function getDb() {
  if (db) return db;
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  return db;
}

function initDb() {
  const d = getDb();
  d.exec('CREATE TABLE IF NOT EXISTS migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime(\'now\')));');
  for (const [id, sql] of MIGRATIONS) {
    const row = d.prepare('SELECT id FROM migrations WHERE id = ?').get(id);
    if (row) continue;
    try {
      d.exec(sql);
    } catch (err) {
      // Idempotent ALTERs throw "duplicate column name" on a DB that
      // already has the column; record them applied and continue.
      const alterOk = new Set(['0011_application_stage', '0016_resume_label', '0017_bulk_run_phase', '0018_jobs_dedupe_key', '0020_email_verified_at', '0023_password_reset_token', '0025_email_ref_id']);
      if (!alterOk.has(id)) throw err;
    }
    d.prepare('INSERT INTO migrations (id) VALUES (?)').run(id);
  }
  return d;
}

function uid(prefix = '') {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
function nowIso() { return new Date().toISOString(); }

/** node:sqlite has no .transaction() helper — run fn inside BEGIN/COMMIT. */
function withTransaction(d, fn) {
  d.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    d.exec('COMMIT');
    return result;
  } catch (err) {
    try { d.exec('ROLLBACK'); } catch { /* already rolled back */ }
    throw err;
  }
}

module.exports = { getDb, initDb, uid, nowIso, withTransaction, DB_PATH, DATA_DIR, GRANDFATHER_VERIFIED_SQL };

