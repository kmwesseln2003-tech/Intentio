import { test } from 'node:test';
import assert from 'node:assert/strict';
import { powerProfile, riderType, WORKOUTS } from '../js/powerprofile.js';
import { LIBRARY } from '../js/library.js';
import { NORWEGIAN } from '../js/library-norwegian.js';
import { TRI } from '../js/library-tri.js';

test('scores, levels and limiter', () => {
  // 75 kg: sprint 900 W (12 W/kg), 1 min 480 (6.4), 5 min 330 (4.4), 20 min 300 → FT 285 (3.8)
  const p = powerProfile({ 5: 900, 60: 480, 300: 330, 1200: 300 }, { weight: 75 });
  const by = Object.fromEntries(p.dims.map((d) => [d.key, d]));
  assert.equal(by.threshold.watts, 285);
  assert.ok(by.sprint.score < by.threshold.score);
  assert.equal(p.weakness, 'sprint');
  assert.equal(p.strength, 'threshold');
  assert.equal(p.type.name, 'Time trialist');
  assert.ok(p.dims.every((d) => d.level));
});

test('no weight: watts but no scores', () => {
  const p = powerProfile({ 5: 900 }, { ftp: 250 });
  assert.equal(p.type, null);
  const th = p.dims.find((d) => d.key === 'threshold');
  assert.equal(th.watts, 250);
  assert.ok(th.fromSetting);
});

test('even profile is an all-rounder', () => {
  assert.equal(riderType([{ key: 'sprint', score: 50 }, { key: 'anaerobic', score: 52 }, { key: 'vo2', score: 48 }, { key: 'threshold', score: 55 }]).name, 'All-rounder');
});

test('suggested workouts exist', () => {
  const ids = new Set([...LIBRARY, ...TRI, ...NORWEGIAN].map((d) => d.id));
  for (const list of Object.values(WORKOUTS)) for (const id of list) assert.ok(ids.has(id), id);
});
