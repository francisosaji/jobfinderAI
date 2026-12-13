'use strict';
/**
 * Jobfinda AI — server entry point.
 * Env vars (see server/README.md): PORT, HOST, JWT_SECRET, DATABASE_PATH /
 * DATA_DIR, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_*,
 * APP_URL, SMTP_*, EMAIL_FROM, EMAIL_MODE, CORS_ORIGIN, CLIENT_DIR.
 */
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');

const { initDb } = require('./db');
const { errorHandler } = require('./middleware');
const routes = require('./routes');
const stripeMod = require('./stripe');
const { runDueAutomations } = require('./automation');

initDb();

const app = express();
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(cors({ origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : true, credentials: true }));

// Stripe webhook needs the raw body — register BEFORE express.json().
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), (req, res) => stripeMod.handleWebhook(req, res));

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 300, legacyHeaders: false });
app.use('/api/', limiter);
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, legacyHeaders: false });
app.use('/api/auth/', authLimiter);

app.use('/api', routes);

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
  app.listen(PORT, HOST, () => {
    console.log(`Jobfinda AI server listening on http://${HOST}:${PORT}`);
    console.log(`Stripe configured: ${!!process.env.STRIPE_SECRET_KEY}; SMTP configured: ${!!process.env.SMTP_HOST}`);
  });
  // 15-minute automation checker.
  setInterval(() => {
    runDueAutomations().catch((err) => console.error('automation checker failed:', err));
  }, 15 * 60 * 1000).unref();
}

module.exports = app;
