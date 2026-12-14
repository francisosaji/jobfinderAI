'use strict';
/**
 * Jobfinda AI — Stripe (test mode first).
 * Packs are PLACEHOLDERS until real prices are set — never presented as real:
 *   Starter 50 credits / $19, Pro 150 / $49, Max 400 / $99.
 * Use env price IDs (STRIPE_PRICE_STARTER/PRO/MAX) when created in Stripe;
 * otherwise Checkout is built from the fallback amounts below.
 * Env: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_*,
 * APP_URL (for success/cancel redirects).
 * NO credits are granted without a confirmed payment (webhook
 * checkout.session.completed, verified by signature, idempotent).
 */
const { getDb, uid, nowIso } = require('./db');
const { addCredits } = require('./credits');
const { sendEmail, notify, TEMPLATES } = require('./email');
const { assertEmailVerified } = require('./auth');

const PACKS = {
  starter: { name: 'Starter', credits: 50, amountCents: 1900, priceEnv: 'STRIPE_PRICE_STARTER' },
  pro: { name: 'Pro', credits: 150, amountCents: 4900, priceEnv: 'STRIPE_PRICE_PRO' },
  max: { name: 'Max', credits: 400, amountCents: 9900, priceEnv: 'STRIPE_PRICE_MAX' },
};

function stripeSecret() {
  const key = (process.env.STRIPE_SECRET_KEY || '').trim();
  if (key.startsWith('sk_live_') || key.startsWith('sk_test_')) return key;
  return '';
}

function stripeMode() {
  const key = stripeSecret();
  if (key.startsWith('sk_live_')) return 'live';
  if (key.startsWith('sk_test_')) return 'test';
  return 'unset';
}

function getStripe() {
  const key = stripeSecret();
  if (!key) return null;
  // eslint-disable-next-line global-require
  const Stripe = require('stripe');
  return new Stripe(key);
}

const NOT_READY = "Credit packs aren't available yet.";

async function createCheckoutSession(user, packId) {
  assertEmailVerified(user && user.id, 'buy');
  const pack = PACKS[packId];
  if (!pack) throw Object.assign(new Error('unknown credit pack'), { status: 400 });
  const stripe = getStripe();
  if (!stripe) throw Object.assign(new Error(NOT_READY), { status: 503 });
  const d = getDb();
  const paymentId = uid('pay_');
  d.prepare(`INSERT INTO payments (id, user_id, pack, credits, amount_cents, status)
             VALUES (?,?,?,?,?,'pending')`).run(paymentId, user.id, packId, pack.credits, pack.amountCents);
  const priceId = process.env[pack.priceEnv];
  const lineItems = priceId
    ? [{ price: priceId, quantity: 1 }]
    : [{ price_data: { currency: 'usd', unit_amount: pack.amountCents, product_data: { name: `Jobfinda AI ${pack.name} — ${pack.credits} credits` } }, quantity: 1 }];
  const base = (process.env.PUBLIC_URL || process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: lineItems,
    success_url: `${base}/dashboard/credits?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/dashboard/credits?checkout=cancelled`,
    client_reference_id: user.id,
    metadata: { user_id: user.id, payment_id: paymentId, pack: packId, credits: String(pack.credits) },
  });
  d.prepare('UPDATE payments SET stripe_session_id=? WHERE id=?').run(session.id, paymentId);
  return { url: session.url, sessionId: session.id, paymentId };
}

/** Verify a pending payment directly with Stripe (no webhook yet). */
async function verifyPayment(userId, sessionId) {
  const stripe = getStripe();
  if (!stripe) throw Object.assign(new Error(NOT_READY), { status: 503 });
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  const d = getDb();
  const payment = d.prepare('SELECT * FROM payments WHERE stripe_session_id=?').get(sessionId);
  if (!payment) throw Object.assign(new Error('payment not found'), { status: 404 });
  if (payment.user_id !== userId) throw Object.assign(new Error('forbidden'), { status: 403 });
  if (session.payment_status === 'paid') {
    await fulfillPayment(payment, session.payment_intent);
    return { status: 'paid', credits: payment.credits };
  }
  return { status: session.payment_status || payment.status, credits: 0 };
}

/** Idempotent fulfilment: credits only once per payment row. */
async function fulfillPayment(payment, paymentIntentId) {
  const d = getDb();
  const current = d.prepare('SELECT * FROM payments WHERE id=?').get(payment.id);
  if (!current) return { fulfilled: false };
  if (current.status === 'paid') return { fulfilled: false, already: true };
  d.prepare(`UPDATE payments SET status='paid', stripe_payment_intent_id=?, paid_at=? WHERE id=?`)
    .run(paymentIntentId || null, nowIso(), payment.id);
  const balance = addCredits(payment.user_id, payment.credits, 'stripe_purchase', payment.id, { email: true });
  const user = d.prepare('SELECT * FROM users WHERE id=?').get(payment.user_id);
  if (user) {
    const t = TEMPLATES.creditsAdded(user.name, payment.credits, balance);
    await sendEmail({ userId: user.id, to: user.email, subject: t.subject, text: t.text, html: t.html, kind: 'credits_added' }).catch(() => {});
    notify(d, user.id, 'credits_added', `+${payment.credits} credits purchased`, `Your balance is now ${balance} credits.`);
  }
  return { fulfilled: true, balance };
}

/** Raw-body webhook handler (route must use express.raw for this path). */
async function handleWebhook(req, res) {
  const stripe = getStripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripe || !secret) return res.status(503).json({ error: 'Stripe webhook not configured' });
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], secret);
  } catch (err) {
    return res.status(400).json({ error: 'invalid webhook signature: ' + err.message });
  }
  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const d = getDb();
    const payment = d.prepare('SELECT * FROM payments WHERE stripe_session_id=?').get(session.id)
      || d.prepare('SELECT * FROM payments WHERE id=?').get(session.metadata?.payment_id);
    if (payment && session.payment_status === 'paid') {
      await fulfillPayment(payment, session.payment_intent);
    }
  }
  return res.json({ received: true });
}

module.exports = { PACKS, getStripe, stripeMode, createCheckoutSession, verifyPayment, fulfillPayment, handleWebhook };
