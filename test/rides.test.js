import test from 'node:test';
import assert from 'node:assert/strict';
import { lapsFromSamples, normalizedPower, summarize, fitFilename } from '../js/rides.js';

test('laps split on interval changes', () => {
  const s = [0, 0, 0, 1, 1, 2].map((iv) => ({ iv }));
  assert.deepEqual(lapsFromSamples(s), [
    { startIndex: 0, endIndex: 2 }, { startIndex: 3, endIndex: 4 }, { startIndex: 5, endIndex: 5 },
  ]);
});

test('normalized power: steady equals average, surges raise it', () => {
  assert.equal(normalizedPower(Array(600).fill(200)), 200);
  const surgy = Array.from({ length: 600 }, (_, i) => (Math.floor(i / 60) % 2 ? 300 : 100));
  assert.ok(normalizedPower(surgy) > 200);
  assert.equal(normalizedPower([100, 200]), undefined);
});

test('summary: averages, kJ, TSS', () => {
  const samples = Array.from({ length: 3600 }, (_, i) => ({ power: 250, heartRate: i < 10 ? 0 : 150, cadence: 90, distance: (i + 1) * 9 }));
  const sum = summarize(samples, 250);
  assert.equal(sum.avgPower, 250);
  assert.equal(sum.normalizedPower, 250);
  assert.equal(sum.avgHeartRate, 150);
  assert.equal(sum.kilojoules, 900);
  assert.equal(sum.tss, 100, 'an hour at FTP is 100 TSS');
  assert.equal(sum.distanceKm, 32.4);
});

test('fit filename is safe', () => {
  const name = fitFilename({ startedAt: new Date(2026, 11, 5, 7, 5).getTime(), name: 'Sweet spot 3×10 / test' });
  assert.equal(name, 'Intentio_2026-12-05_0705_Sweet-spot-3-10-test.fit');
});
