import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCourse } from '../js/course.js';
import { treePoints, markerPoints, pxPerMeter } from '../js/scenery.js';

// A 5 km course that heads north, then turns back south 30 m to the east (a hairpin).
function course() {
  const points = [];
  for (let i = 0; i <= 25; i++) points.push({ lat: 45 + i * 0.0009, lon: -75, ele: 100 });
  for (let i = 25; i >= 0; i--) points.push({ lat: 45 + i * 0.0009, lon: -75 + 0.0004, ele: 100 });
  return { ...buildCourse({ name: 'Hairpin', points }), id: 'c1' };
}

test('trees are deterministic, spread out and kept off the road', () => {
  const c = course();
  const a = treePoints(c), b = treePoints(c);
  assert.deepEqual(a, b);
  assert.ok(a.features.length > 200, `only ${a.features.length} trees`);
  const kx = 111320 * Math.cos(45 * Math.PI / 180);
  for (const f of a.features) {
    const [lon, lat] = f.geometry.coordinates;
    // Nothing within 6 m of any point of the road (sampled every 2 m).
    let near = Infinity;
    for (let i = 0; i < c.lat.length - 1; i++) {
      for (let t = 0; t < 1; t += 0.2) {
        const rl = c.lat[i] + (c.lat[i + 1] - c.lat[i]) * t, ro = c.lon[i] + (c.lon[i + 1] - c.lon[i]) * t;
        near = Math.min(near, Math.hypot((lon - ro) * kx, (lat - rl) * 111320));
      }
    }
    assert.ok(near > 6, `tree ${near.toFixed(1)} m from the road`);
    assert.ok(['pine', 'oak', 'birch', 'bush'].includes(f.properties.kind));
    assert.ok(f.properties.s > 1 && f.properties.s < 25);
  }
});

test('long courses are thinned to a cap', () => {
  const c = course();
  assert.ok(treePoints(c, { max: 100 }).features.length < treePoints(c).features.length / 3);
});

test('distance posts every mile or km', () => {
  const c = course(); // ~5 km
  assert.deepEqual(markerPoints(c, 'km').features.map((f) => f.properties.label), ['1 km', '2 km', '3 km', '4 km']);
  assert.deepEqual(markerPoints(c, 'mi').features.map((f) => f.properties.label), ['1 mi', '2 mi']);
});

test('meters to pixels doubles per zoom level', () => {
  assert.ok(Math.abs(pxPerMeter(18, 0) / pxPerMeter(17, 0) - 2) < 1e-9);
  assert.ok(Math.abs(pxPerMeter(17, 0) - 1.6746) < 0.01);
});
