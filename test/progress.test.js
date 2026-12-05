import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rideTss, trainingLoad, weeklyTotals, weekStart, powerBests, bestsAcross, estimateFtp } from '../js/progress.js';

const DAY = 86400000;
const now = new Date(2026, 11, 5, 18).getTime(); // Sat 5 Dec 2026
const ride = (daysAgo, tss, extra = {}) => ({ id: `r${daysAgo}`, startedAt: now - daysAgo * DAY, ftp: 200, summary: { tss, duration: 3600 }, ...extra });

test('TSS from summary, or estimated from NP and FTP', () => {
  assert.equal(rideTss(ride(0, 55)), 55);
  assert.equal(rideTss({ ftp: 200, summary: { normalizedPower: 200, duration: 3600 } }), 100);
  assert.equal(rideTss({ summary: {} }), 0);
});

test('fitness rises with steady training and form goes negative', () => {
  const rides = Array.from({ length: 60 }, (_, i) => ride(i, 80));
  const load = trainingLoad(rides, { now, days: 60 });
  assert.equal(load.length, 60);
  const last = load[load.length - 1];
  assert.ok(last.ctl > 40 && last.ctl < 80, `ctl ${last.ctl}`);
  assert.ok(last.atl > last.ctl, 'fatigue above fitness while building');
  assert.ok(last.tsb < 0);
  // Days are consecutive midnights.
  for (let i = 1; i < load.length; i++) assert.ok(Math.abs(load[i].day - load[i - 1].day - DAY) <= 3600000);
});

test('rest raises form', () => {
  const rides = Array.from({ length: 40 }, (_, i) => ride(i + 10, 90));
  const load = trainingLoad(rides, { now, days: 50 });
  assert.ok(load[load.length - 1].tsb > 0);
});

test('weekly totals bucket by Monday-start weeks', () => {
  const ws = weekStart(now);
  assert.equal(new Date(ws).getDay(), 1);
  const weeks = weeklyTotals([ride(0, 50), ride(1, 30), ride(8, 70), ride(200, 99)], { now, weeks: 4 });
  assert.equal(weeks.length, 4);
  assert.equal(weeks[3].tss, 80);
  assert.equal(weeks[3].rides, 2);
  assert.equal(weeks[2].tss, 70);
  assert.equal(weeks.reduce((a, w) => a + w.tss, 0), 150);
});

test('power bests use rolling averages', () => {
  const samples = [...Array(600).fill(150), ...Array(300).fill(300), ...Array(10).fill(800), ...Array(600).fill(150)].map((power) => ({ power }));
  const b = powerBests(samples);
  assert.equal(b[5], 800);
  assert.equal(b[300], Math.round((290 * 300 + 10 * 800) / 300));
  assert.ok(b[1200] > 150 && b[1200] < b[300]);
  assert.equal(b[3600], undefined);
});

test('bests across rides and FTP estimate from recent 20 min', () => {
  const r1 = ride(100, 50, { bests: { 1200: 280, 60: 400 } });
  const r2 = ride(3, 50, { bests: { 1200: 250, 60: 450 } });
  const b = bestsAcross([r1, r2], { now });
  assert.equal(b[1200].all.watts, 280);
  assert.equal(b[1200].recent.watts, 250);
  assert.equal(b[60].all.rideId, 'r3');
  assert.equal(estimateFtp(b), 238);
});
