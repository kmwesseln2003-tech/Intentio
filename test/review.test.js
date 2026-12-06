import { test } from 'node:test';
import assert from 'node:assert/strict';
import { targetCompliance, climbEfforts, indexAtDistance } from '../js/review.js';

test('target compliance splits inside, under and over', () => {
  const s = [
    ...Array(6).fill({ power: 200, target: 200 }),
    ...Array(2).fill({ power: 150, target: 200 }),
    ...Array(2).fill({ power: 260, target: 200 }),
    { power: 100 }, // no target, ignored
  ];
  assert.deepEqual(targetCompliance(s), { seconds: 10, inside: 60, under: 20, over: 20 });
  assert.equal(targetCompliance([{ power: 100 }]), null);
  assert.equal(targetCompliance(s, { from: 0, to: 5 }).inside, 100);
});

test('climb efforts use the samples between climb start and end', () => {
  const samples = Array.from({ length: 600 }, (_, t) => ({ t, distance: t * 5, power: t >= 100 && t <= 300 ? 250 : 150, heartRate: 140 }));
  const [e] = climbEfforts(samples, [{ start: 500, end: 1500, gain: 60 }]);
  assert.equal(e.ridden, true);
  assert.equal(e.seconds, 201);
  assert.equal(e.avgPower, 250);
  assert.equal(e.avgHeartRate, 140);
  assert.equal(e.startIndex, 100);
  const [missed] = climbEfforts(samples, [{ start: 9000, end: 9900, gain: 50 }]);
  assert.equal(missed.ridden, false);
  assert.equal(indexAtDistance(samples, 1001), 201);
});
