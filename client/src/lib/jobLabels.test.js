import test from 'node:test';
import assert from 'node:assert/strict';
import { statusLabel, formatHistoryDate, formatHistoryDay, parseHistoryDate } from './jobLabels.js';

test('statusLabel uses one vocabulary and never leaks a raw status', () => {
  assert.equal(statusLabel({ status: 'submitted' }), 'Applied');
  assert.equal(statusLabel({ status: 'needs_account' }), 'Needs your account');
  assert.equal(statusLabel({ status: 'needs_click' }), 'Ready — needs your click');
  assert.equal(statusLabel({ status: 'needs_captcha' }), 'Solve the captcha');
  assert.equal(statusLabel({ status: 'needs_live' }), 'Finish in JobFinda');
  assert.equal(statusLabel({ status: 'in_review' }), 'Ready');
  assert.equal(statusLabel({ status: 'failed' }), 'Failed');
  assert.equal(statusLabel('draft'), 'Draft');
  assert.equal(statusLabel({}), 'Ready');
  assert.equal(statusLabel(null), 'Ready');
});

test('history dates parse SQLite UTC timestamps and show a zone abbreviation', () => {
  const d = parseHistoryDate('2026-12-14 15:23:00');
  assert.ok(d instanceof Date);
  assert.equal(d.toISOString(), '2026-12-14T15:23:00.000Z');
  assert.equal(parseHistoryDate(''), null);
  assert.equal(parseHistoryDate('not a date'), null);
  assert.equal(formatHistoryDate(''), '—');
  assert.equal(formatHistoryDay(''), '—');

  // The rendered string must carry a timezone abbreviation so a time can
  // never look future-dated without explanation.
  const rendered = formatHistoryDate('2026-12-14 15:23:00');
  assert.match(rendered, /Dec 14, 2026/);
  assert.match(rendered, /\b(EST|EDT|GMT|UTC|[A-Z]{3,5})$/);
  assert.match(formatHistoryDay('2026-12-14 15:23:00'), /Dec 14, 2026/);
});
