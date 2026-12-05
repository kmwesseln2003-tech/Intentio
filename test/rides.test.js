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

import { powerZone, timeInPowerZones, lapStats } from '../js/rides.js';
test('power zones and lap stats', () => {
  assert.equal(powerZone(100, 200), 1);
  assert.equal(powerZone(200, 200), 4);
  assert.equal(powerZone(300, 200), 6);
  assert.equal(powerZone(0, 200), null);
  const s = [
    { iv: 0, power: 100, target: 100, heartRate: 120, cadence: 90 },
    { iv: 0, power: 110, target: 100, heartRate: 0, cadence: 0 },
    { iv: 1, power: 250, target: 240, heartRate: 150, cadence: 95 },
  ];
  assert.deepEqual(timeInPowerZones(s, 200), [2, 0, 0, 0, 0, 1]);
  const laps = lapStats(s, [{ startIndex: 0, endIndex: 1 }, { startIndex: 2, endIndex: 2 }]);
  assert.deepEqual(laps[0], { index: 1, iv: 0, duration: 2, avgPower: 105, avgTarget: 100, avgHeartRate: 120, maxHeartRate: 120, avgCadence: 90 });
  assert.equal(laps[1].avgPower, 250);
});
