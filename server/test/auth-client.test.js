'use strict';
/**
 * Visitor IP behind nginx + Cloudflare, sign-in fingerprint coarseness,
 * and the account-closed email.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const test = require('node:test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobfinda-auth-client-'));
process.env.DATA_DIR = tmp;
process.env.DATABASE_PATH = path.join(tmp, 'auth.db');
process.env.JWT_SECRET = 'auth-client-test-secret';
process.env.EMAIL_MODE = 'test';
process.env.JOB_PROVIDER = 'demo';

const { initDb, getDb } = require('../src/db');
initDb();

const auth = require('../src/auth');
const { TEMPLATES } = require('../src/email');

const MAC_CHROME_120 = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const MAC_CHROME_122 = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const WIN_FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0';

function proxyReq({ cf, edge, ua = MAC_CHROME_120, peer = '127.0.0.1' }) {
  return {
    ip: edge,
    socket: { remoteAddress: peer },
    headers: {
      'user-agent': ua,
      'cf-connecting-ip': cf,
      'x-forwarded-for': edge,
    },
  };
}

test('CF-Connecting-IP is the visitor only when the peer is loopback', () => {
  const viaNginx = proxyReq({ cf: '203.0.113.44', edge: '104.22.15.8' });
  assert.strictEqual(auth.clientIp(viaNginx), '203.0.113.44');
  assert.strictEqual(auth.clientIp(proxyReq({ cf: '203.0.113.44', edge: '172.68.10.4', peer: '::1' })), '203.0.113.44');
  assert.strictEqual(auth.clientIp(proxyReq({ cf: '203.0.113.44', edge: '104.23.1.9', peer: '::ffff:127.0.0.1' })), '203.0.113.44');

  const direct = proxyReq({ cf: '203.0.113.44', edge: '198.51.100.8', peer: '198.51.100.8' });
  direct.ip = '198.51.100.8';
  assert.strictEqual(auth.clientIp(direct), '198.51.100.8');

  const noCf = { ip: '203.0.113.10', headers: { 'x-forwarded-for': '203.0.113.10, 104.22.1.1' } };
  assert.strictEqual(auth.clientIp(noCf), '203.0.113.10');

  const plain = { ip: '203.0.113.10', headers: {} };
  assert.strictEqual(auth.clientIp(plain), '203.0.113.10');

  const badCf = proxyReq({ cf: 'not-an-ip', edge: '104.22.15.8' });
  assert.strictEqual(auth.clientIp(badCf), '104.22.15.8');
});

test('fingerprint is browser and OS family plus IPv4 /24 or IPv6 /64', () => {
  const home = auth.clientFingerprint({ ip: '203.0.113.10', headers: { 'user-agent': MAC_CHROME_120 } });
  const moved = auth.clientFingerprint({ ip: '203.0.113.250', headers: { 'user-agent': MAC_CHROME_122 } });
  const otherNet = auth.clientFingerprint({ ip: '203.0.114.10', headers: { 'user-agent': MAC_CHROME_122 } });
  const firefox = auth.clientFingerprint({ ip: '203.0.113.10', headers: { 'user-agent': WIN_FIREFOX } });
  assert.strictEqual(home.hash, moved.hash);
  assert.strictEqual(home.network, '203.0.113.0');
  assert.strictEqual(moved.ip, '203.0.113.250');
  assert.notStrictEqual(home.hash, otherNet.hash);
  assert.notStrictEqual(home.hash, firefox.hash);
  assert.ok(!home.hash.includes('203.0.113'));

  const v6a = auth.clientFingerprint({
    ip: '2001:db8:1:2::1',
    headers: { 'user-agent': MAC_CHROME_120 },
  });
  const v6b = auth.clientFingerprint({
    ip: '2001:db8:1:2::abcd',
    headers: { 'user-agent': MAC_CHROME_120 },
  });
  const v6c = auth.clientFingerprint({
    ip: '2001:db8:1:3::1',
    headers: { 'user-agent': MAC_CHROME_120 },
  });
  assert.strictEqual(v6a.hash, v6b.hash);
  assert.notStrictEqual(v6a.hash, v6c.hash);
  assert.strictEqual(v6a.network, '2001:0db8:0001:0002');
});

test('a changing Cloudflare edge does not alert or replace the visitor IP', async () => {
  const first = proxyReq({ cf: '203.0.113.44', edge: '104.22.15.8' });
  const user = await auth.signup({
    email: 'edge@example.com', password: 'password123', name: 'Edge',
  }, first);
  await auth.login({ email: 'edge@example.com', password: 'password123' }, first);
  const session = getDb().prepare('SELECT ip, user_agent FROM sessions WHERE user_id=?').get(user.id);
  assert.strictEqual(session.ip, '203.0.113.44');
  assert.ok(session.user_agent.includes('Chrome'));

  const loginCount = () => getDb().prepare("SELECT COUNT(*) AS c FROM emails WHERE user_id=? AND kind='login'").get(user.id).c;
  await auth.login({ email: 'edge@example.com', password: 'password123' }, proxyReq({ cf: '203.0.113.44', edge: '172.68.10.4' }));
  assert.strictEqual(loginCount(), 0, 'same visitor through a different edge stays quiet');
  await auth.login({ email: 'edge@example.com', password: 'password123' }, proxyReq({ cf: '203.0.113.90', edge: '104.23.8.8' }));
  assert.strictEqual(loginCount(), 0, 'same /24 stays quiet');

  await auth.login({ email: 'edge@example.com', password: 'password123' }, proxyReq({
    cf: '198.51.100.20', edge: '104.23.1.1', ua: MAC_CHROME_122,
  }));
  assert.strictEqual(loginCount(), 1);
  const alert = getDb().prepare("SELECT body_text FROM emails WHERE user_id=? AND kind='login'").get(user.id);
  assert.ok(alert.body_text.includes('198.51.100.20'), alert.body_text);
  assert.ok(!alert.body_text.includes('104.23.1.1'));
  assert.ok(!alert.body_text.includes('172.68.'));
  assert.ok(alert.body_text.includes('Chrome') && alert.body_text.includes('macOS'));

  const ips = getDb().prepare('SELECT ip FROM sessions WHERE user_id=? ORDER BY rowid').all(user.id).map((row) => row.ip);
  assert.deepStrictEqual(ips, ['203.0.113.44', '203.0.113.44', '203.0.113.90', '198.51.100.20']);
});

test('rate limit key follows the visitor, so edge addresses share a bucket', async () => {
  assert.strictEqual(auth.rateLimitKey(proxyReq({ cf: '203.0.113.10', edge: '104.22.1.1' })), '203.0.113.10');
  assert.strictEqual(auth.rateLimitKey(proxyReq({ cf: '203.0.113.10', edge: '172.68.4.4' })), '203.0.113.10');
  assert.strictEqual(auth.rateLimitKey({ ip: '203.0.113.10', headers: {} }), '203.0.113.10');

  const express = require('express');
  const rateLimit = require('express-rate-limit');
  const app = express();
  app.set('trust proxy', 1);
  app.use(rateLimit({
    windowMs: 60 * 1000,
    max: 2,
    legacyHeaders: false,
    standardHeaders: false,
    keyGenerator: (req) => auth.rateLimitKey(req),
  }));
  app.get('/', (_req, res) => res.end('ok'));
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const port = server.address().port;
  async function status(cf, edge) {
    const res = await fetch(`http://127.0.0.1:${port}/`, {
      headers: { 'cf-connecting-ip': cf, 'x-forwarded-for': edge },
    });
    await res.arrayBuffer();
    return res.status;
  }
  try {
    assert.strictEqual(await status('203.0.113.10', '104.22.1.1'), 200);
    assert.strictEqual(await status('203.0.113.10', '172.68.4.4'), 200);
    assert.strictEqual(await status('203.0.113.10', '104.23.8.8'), 429);
    assert.strictEqual(await status('198.51.100.20', '104.22.1.1'), 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('account-closed email points at support, not forgot-password', async () => {
  const mail = TEMPLATES.accountClosed('Closing');
  assert.ok(mail.text.includes("If you didn't close your account, contact support@jobfinda.app"));
  assert.ok(mail.text.includes('Contact support: mailto:support@jobfinda.app'));
  assert.ok(mail.html.includes('mailto:support@jobfinda.app'));
  assert.ok(mail.html.includes('Contact support'));
  assert.ok(!mail.text.includes('/forgot-password'));
  assert.ok(!mail.html.includes('/forgot-password'));
  assert.ok(!mail.html.includes('Reset your password'));

  const user = await auth.signup({ email: 'closed@example.com', password: 'password123', name: 'Closing' });
  await auth.closeAccount(user.id, 'password123');
  const stored = getDb().prepare("SELECT body_text, body_html FROM emails WHERE user_id=? AND kind='account_closed'").get(user.id);
  assert.ok(stored.body_text.includes('mailto:support@jobfinda.app'));
  assert.ok(stored.body_html.includes('mailto:support@jobfinda.app'));
  assert.ok(!stored.body_html.includes('/forgot-password'));
});
