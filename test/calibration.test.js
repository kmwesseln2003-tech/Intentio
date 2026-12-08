import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calibrationDue, WarmTracker, agoText } from '../js/calibration.js';

const DAY = 86400000;
const now = Date.UTC(2026, 11, 8, 18);

test('due rules', () => {
  assert.equal(calibrationDue({ lastAt: null, everyDays: 7, now }), true);
  assert.equal(calibrationDue({ lastAt: now - 3 * DAY, everyDays: 7, now }), false);
  assert.equal(calibrationDue({ lastAt: now - 7 * DAY, everyDays: 7, now }), true);
  assert.equal(calibrationDue({ lastAt: now - 3 * 3600000, everyDays: 1, now }), false);
  assert.equal(calibrationDue({ lastAt: now - DAY, everyDays: 1, now }), true);
  assert.equal(calibrationDue({ lastAt: null, everyDays: 0, now }), false);
});

test('warm after 10 minutes of riding, cold after a long stop', () => {
  const w = new WarmTracker();
  for (let i = 0; i < 590; i++) w.tick(1, { power: 150 });
  assert.equal(w.warm, false);
  for (let i = 0; i < 60; i++) w.tick(1, { power: 0 }); // short stop keeps the warm-up
  for (let i = 0; i < 10; i++) w.tick(1, { power: 150 });
  assert.equal(w.warm, true);
  for (let i = 0; i < 600; i++) w.tick(1, {});
  assert.equal(w.warm, false);
});

test('ago text', () => {
  assert.equal(agoText(null, now), 'never');
  assert.equal(agoText(now - 1000, now), 'today');
  assert.equal(agoText(now - 3 * DAY, now), '3 days ago');
});
