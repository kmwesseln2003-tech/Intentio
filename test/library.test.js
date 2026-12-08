import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIBRARY } from '../js/library.js';
import { NORWEGIAN } from '../js/library-norwegian.js';
import { TRI } from '../js/library-tri.js';
import { fromJson, totalDuration } from '../js/workouts.js';

test('every built-in workout parses, has a unique id and a sane length', () => {
  const all = [...LIBRARY, ...TRI, ...NORWEGIAN];
  const ids = new Set();
  for (const def of all) {
    assert.ok(!ids.has(def.id), `duplicate id ${def.id}`); ids.add(def.id);
    const w = fromJson(def);
    const min = totalDuration(w) / 60;
    if (!def.race) assert.ok(min >= 4 && min <= 245, `${def.name}: ${min} min`); // races run until the finish line
    for (const iv of w.intervals) if (iv.from !== null) assert.ok(iv.from > 0.2 && iv.from < 2.2, `${def.name}: ${iv.from}`);
  }
});

test('sourced groups link to their source', () => {
  for (const def of [...TRI, ...NORWEGIAN]) {
    assert.match(def.source?.url ?? '', /^https:\/\//, def.name);
    assert.ok(def.group);
  }
});

test('ramp test is flagged and climbs past 150% FTP', () => {
  const ramp = fromJson(LIBRARY.find((d) => d.id === 'ramp-test'));
  assert.equal(ramp.test, 'ramp');
  assert.ok(Math.max(...ramp.intervals.map((i) => i.from)) >= 1.5);
});
