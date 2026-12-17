'use strict';
/**
 * Jobfinda AI — server entry point.
 * Env vars (see server/README.md): PORT, HOST, JWT_SECRET, DATABASE_PATH /
 * DATA_DIR, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_*,
 * APP_URL, SMTP_*, EMAIL_FROM, EMAIL_MODE, CORS_ORIGIN, CLIENT_DIR.
 */
require('dotenv').config();
// Also try the server-local and repo-root .env files (no override of vars
// already set): under systemd the working directory is not always the repo
// root, and a missed .env used to mean the JWT secret silently fell back
// to the dev default. Env vars / EnvironmentFile still win.
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');

const { initDb, getDb } = require('./db');
const { errorHandler } = require('./middleware');
const routes = require('./routes');
const stripeMod = require('./stripe');
const { runDueAutomations } = require('./automation');
const { recoverInterruptedRuns } = require('./bulkApply');
const { emailDeliveryStatus } = require('./email');
const { rateLimitKey } = require('./auth');

initDb();

const app = express();
app.disable('x-powered-by');
// Behind nginx on loopback and Cloudflare. trust proxy 1 lets Express
// accept X-Forwarded-For. Rate limits use rateLimitKey (the visitor from
// CF-Connecting-IP when the peer is that local proxy), not the Cloudflare
// edge address req.ip would otherwise be.
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(cors({ origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : true, credentials: true }));

// Stripe webhook needs the raw body — register BEFORE express.json().
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), (req, res) => stripeMod.handleWebhook(req, res));

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

function isLiveSessionRequest(req) {
  return /\/applications\/[^/]+\/live(\/|$|\?)/.test(req.originalUrl || req.url || '');
}
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  legacyHeaders: false,
  keyGenerator: (req) => rateLimitKey(req),
  skip: (req) => isLiveSessionRequest(req),
});
const liveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 2000,
  legacyHeaders: false,
  keyGenerator: (req) => rateLimitKey(req),
});
app.use('/api/', (req, res, next) => {
  if (isLiveSessionRequest(req)) return liveLimiter(req, res, next);
  return next();
});
app.use('/api/', limiter);
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, legacyHeaders: false, keyGenerator: (req) => rateLimitKey(req) });
// Rate-limit only the sensitive auth actions (login / signup / password
// reset). /auth/me and /auth/logout must NOT be rate-limited: the app calls
// /auth/me on every load to restore the session, and a 429 there used to
// look like a dead session and drop the user back to the login page.
app.post('/api/auth/login', authLimiter);
app.post('/api/auth/signup', authLimiter);
app.post('/api/auth/forgot-password', authLimiter);
app.post('/api/auth/reset-password', authLimiter);
app.post('/api/auth/verify-email', authLimiter);
app.post('/api/auth/resend-verification', authLimiter);

app.use('/api', routes);

function publicBase() {
  return (process.env.PUBLIC_URL || process.env.APP_URL || 'https://jobfinda.app').replace(/\/$/, '');
}
app.get('/robots.txt', (_req, res) => {
  const base = publicBase();
  res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /dashboard\nDisallow: /api/\n\nSitemap: ${base}/sitemap.xml\n`);
});
app.get('/sitemap.xml', (_req, res) => {
  const base = publicBase();
  const paths = ['/', '/how-it-works', '/pricing', '/about', '/demo', '/privacy', '/terms', '/login', '/signup'];
  const urls = paths.map((p) => `  <url><loc>${base}${p}</loc></url>`).join('\n');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
});

// Serve the client build in production (client/dist or client/build).
const CLIENT_DIR = process.env.CLIENT_DIR
  || path.join(__dirname, '..', '..', 'client', 'dist');
if (fs.existsSync(CLIENT_DIR)) {
  app.use(express.static(CLIENT_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(CLIENT_DIR, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => res.json({ service: 'jobfinda-ai', ok: true, note: 'API only — no client build found. Set CLIENT_DIR or build the client.' }));
}

app.use(errorHandler);

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
if (require.main === module) {
  recoverInterruptedRuns();
  app.listen(PORT, HOST, () => {
    console.log(`Jobfinda AI server listening on http://${HOST}:${PORT}`);
    const mail = emailDeliveryStatus();
    console.log(`Stripe: ${process.env.STRIPE_SECRET_KEY && process.env.STRIPE_SECRET_KEY.startsWith('sk_') ? 'configured' : 'not configured'}; Email: ${mail.configured ? 'smtp' : 'not configured (messages stay queued)'}`);
  });
  runDueAutomations().catch(err => console.error('Schedule startup failed', err));
  setInterval(() => {
    runDueAutomations().catch((err) => console.error('automation checker failed:', err));
  }, 60 * 1000).unref();
  // Every 5 minutes: drop expired submission claims (a crashed sender must
  // never block a user) and run the resume-driven daily job refresh.
  const { clearExpiredClaims } = require('./apply');
  const { runDailyJobRefresh } = require('./resumeSearch');
  setInterval(() => {
    try { clearExpiredClaims(getDb()); } catch (err) { console.error('claim sweep failed:', err); }
    runDailyJobRefresh().catch((err) => console.error('daily job refresh failed:', err));
  }, 5 * 60 * 1000).unref();
}

module.exports = app;
