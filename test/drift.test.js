import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hrDrift } from '../js/drift.js';

const ride = (minutes, power, hrStart, hrEnd, jitter = 0) => Array.from({ length: minutes * 60 }, (_, t) => ({
  t, power: power + (jitter ? (t % 60 < 30 ? jitter : -jitter) : 0),
  heartRate: hrStart + ((hrEnd - hrStart) * t) / (minutes * 60),
}));

test('steady ride with little HR rise is good', () => {
  const d = hrDrift(ride(75, 180, 130, 134));
  assert.ok(d.decoupling > 0 && d.decoupling < 5, `${d.decoupling}`);
  assert.equal(d.verdict.level, 'good');
  assert.equal(d.minutes, 60);
  assert.equal(d.avgPower, 180);
});

test('HR climbing at the same watts shows big drift', () => {
  const d = hrDrift(ride(90, 200, 125, 170));
  assert.ok(d.decoupling > 10, `${d.decoupling}`);
  assert.equal(d.verdict.level, 'high');
  assert.ok(d.second.hr > d.first.hr);
});

test('needs a long, steady ride with heart rate', () => {
  assert.equal(hrDrift(ride(40, 180, 130, 135)), null); // too short after warm-up/cool-down
  assert.equal(hrDrift(ride(90, 150, 130, 135, 120)), null); // on/off intervals, not steady
  assert.equal(hrDrift(ride(90, 180, 0, 0)), null); // no HR
});
