import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curveBests, fitCriticalPower, estimateFtpFrom, ftpSuggestion } from '../js/ftpdetect.js';

const DAY = 86400000;
const now = new Date(2026, 11, 8, 12).getTime();
const ride = (id, daysAgo, bests) => ({ id, name: id, startedAt: now - daysAgo * DAY, bests });

test('critical power fit recovers CP and W′', () => {
  const cp = 250, w = 20000;
  const pts = [180, 300, 720, 1200].map((t) => ({ t, watts: cp + w / t }));
  const fit = fitCriticalPower(pts);
  assert.ok(Math.abs(fit.cp - cp) < 0.5);
  assert.ok(Math.abs(fit.wPrime - w) < 50);
  assert.ok(fit.r2 > 0.999);
});

test('curve bests ignore old rides', () => {
  const b = curveBests([ride('a', 50, { 1200: 300 }), ride('b', 5, { 1200: 260 })], { since: now - 42 * DAY });
  assert.equal(b[1200].watts, 260);
  assert.equal(b[1200].rideId, 'b');
});

test('estimate takes the highest credible method', () => {
  const cp = 260, w = 18000;
  const bests = Object.fromEntries([180, 300, 480, 720, 1200].map((t) => [t, Math.round(cp + w / t)]));
  const est = estimateFtpFrom([ride('hard', 2, bests)], { now });
  // 20-min rule: (260 + 15) × 0.95 = 261; CP: 260 × 0.96 = 250.
  assert.equal(est.method, '20min');
  assert.equal(est.ftp, Math.round(bests[1200] * 0.95));
  assert.ok(est.estimates.some((e) => e.method === 'cp'));
  const withHour = estimateFtpFrom([ride('hard', 2, bests), ride('long', 1, { 3600: 270 })], { now });
  assert.equal(withHour.method, 'hour');
  assert.equal(withHour.ftp, 270);
  assert.equal(withHour.source.rideId, 'long');
});

test('no estimate without efforts', () => {
  assert.equal(estimateFtpFrom([ride('easy', 1, { 5: 600, 60: 300 })], { now }), null);
});

test('suggestion only for a real, new, undismissed increase', () => {
  const est = { ftp: 260, source: { at: now - DAY } };
  assert.equal(ftpSuggestion(est, { ftp: 258 }), null); // too small
  assert.equal(ftpSuggestion(est, { ftp: 270 }), null); // lower
  assert.equal(ftpSuggestion(est, { ftp: 250 }).gain, 10);
  assert.equal(ftpSuggestion(est, { ftp: 250, lastChangeAt: now }), null); // effort before last FTP change
  assert.equal(ftpSuggestion(est, { ftp: 250, dismissed: { ftp: 259 } }), null);
  assert.ok(ftpSuggestion(est, { ftp: 250, dismissed: { ftp: 255 } }));
});
