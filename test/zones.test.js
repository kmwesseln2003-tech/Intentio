import test from 'node:test';
import assert from 'node:assert/strict';
import { hrZoneRanges, hrZone, timeInZones, hrEfficiency, HrTargetController, effectiveLthr } from '../js/zones.js';

const profile = { lthr: 160 };

test('zone ranges from LTHR', () => {
  assert.deepEqual(hrZoneRanges(profile).map((r) => [r.low, r.high]), [[0, 130], [130, 144], [144, 150], [150, 160], [160, null]]);
  assert.equal(hrZone(120, profile), 1);
  assert.equal(hrZone(130, profile), 2);
  assert.equal(hrZone(159, profile), 4);
  assert.equal(hrZone(175, profile), 5);
  assert.equal(hrZone(0, profile), null);
});

test('LTHR falls back to 88% of max HR, else no zones', () => {
  assert.equal(effectiveLthr({ maxHr: 185 }), 163);
  assert.equal(hrZoneRanges({}), null);
  assert.equal(hrZone(140, {}), null);
});

test('time in zones', () => {
  const s = [120, 120, 135, 165, 0].map((heartRate) => ({ heartRate }));
  assert.deepEqual(timeInZones(s, profile), [2, 1, 0, 0, 1]);
});

test('efficiency and decoupling', () => {
  const steady = Array.from({ length: 3600 }, (_, i) => ({ power: 200, heartRate: i < 2100 ? 140 : 150 }));
  const r = hrEfficiency(steady);
  assert.ok(r.ef > 1.3 && r.ef < 1.45);
  assert.ok(r.decoupling > 3 && r.decoupling < 7, `decoupling ${r.decoupling}`);
  assert.equal(hrEfficiency(steady.slice(0, 900)), null);
});

test('HR controller raises power when HR is low and lowers it when high', () => {
  const c = new HrTargetController({ low: 130, high: 144, startWatts: 170, every: 20 });
  for (let i = 0; i < 19; i++) assert.equal(c.update(120), 170, 'waits before acting');
  assert.equal(c.update(120), 180, 'well below zone: +10');
  for (let i = 0; i < 20; i++) c.update(152);
  assert.equal(c.watts, 170, 'well above zone: -10');
  for (let i = 0; i < 20; i++) c.update(137);
  assert.equal(c.watts, 170, 'in the middle: hold');
  for (let i = 0; i < 20; i++) c.update(0);
  assert.equal(c.watts, 170, 'no HR: hold');
});

import { efTrend } from '../js/zones.js';
test('EF trend compares recent rides to earlier ones', () => {
  assert.equal(efTrend([{ at: 1, ef: 1.4 }, { at: 2, ef: 1.4 }]), null);
  const t = efTrend([1.40, 1.42, 1.41, 1.50, 1.52, 1.51].map((ef, i) => ({ at: i, ef })));
  assert.equal(t.count, 6);
  assert.ok(Math.abs(t.before - 1.41) < 1e-9 && Math.abs(t.after - 1.51) < 1e-9);
  assert.equal(t.pct, 7.1);
});
