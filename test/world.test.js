import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCourse } from '../js/course.js';
import { buildPath, pathPoint, roadIndex, terrain, scatter, noiseForest, tileXY, terrarium, curvatureAt, ROAD_HALF } from '../js/world.js';

function geoCourse() {
  const points = [];
  for (let i = 0; i <= 40; i++) points.push({ lat: 45 + i * 0.0009, lon: -75 + Math.sin(i / 6) * 0.002, ele: 100 + i * 2 });
  return { ...buildCourse({ name: 'Wiggle', points }), id: 'w1' };
}
function plainCourse() {
  const ele = [];
  for (let d = 0; d <= 8000; d += 10) ele.push(100 + 30 * Math.sin(d / 900));
  return { id: 'p1', name: 'Plain', step: 10, ele, distance: 8000 };
}

test('path follows the GPS shape and the course elevation', () => {
  const c = geoCourse();
  const p = buildPath(c);
  assert.equal(p.n, c.ele.length);
  assert.ok(p.geo);
  const end = pathPoint(p, c.distance);
  assert.ok(end.z < -3800 && end.z > -4100, `ends ${end.z} m north`);
  assert.ok(Math.abs(pathPoint(p, 2000).y - c.ele[200]) < 0.01);
  // Side offset lands on the right of travel (heading roughly north → east).
  const a = pathPoint(p, 100, 0), b = pathPoint(p, 100, 3);
  assert.ok(Math.abs(Math.hypot(b.x - a.x, b.z - a.z) - 3) < 1e-3);
});

test('courses without GPS get a winding road of the right length', () => {
  const p = buildPath(plainCourse());
  assert.ok(!p.geo);
  let len = 0;
  for (let i = 1; i < p.n; i++) len += Math.hypot(p.x[i] - p.x[i - 1], p.z[i] - p.z[i - 1]);
  assert.ok(Math.abs(len - 8000) < 20);
  const maxTurn = Math.max(...Array.from({ length: 70 }, (_, k) => Math.abs(curvatureAt(p, 100 + k * 100))));
  assert.ok(maxTurn > 0.0005, 'road bends somewhere');
  assert.equal(JSON.stringify(Array.from(buildPath(plainCourse()).x)), JSON.stringify(Array.from(p.x)));
});

test('ground is flat under the road and never covers it', () => {
  for (const c of [geoCourse(), plainCourse()]) {
    const p = buildPath(c), idx = roadIndex(p), t = terrain(p, idx);
    for (let s = 50; s < c.distance - 50; s += 137) {
      for (const side of [-ROAD_HALF + 0.5, 0, ROAD_HALF - 0.5]) {
        const q = pathPoint(p, s, side);
        const h = t.height(q.x, q.z);
        assert.ok(h <= q.y + 0.05, `ground ${h.toFixed(2)} above road ${q.y.toFixed(2)} at ${s}`);
        assert.ok(h > q.y - 1, 'and not far below');
      }
    }
    const nr = idx.near(pathPoint(p, 500, 20).x, pathPoint(p, 500, 20).z);
    assert.ok(nr && Math.abs(nr.d - 20) < 2);
  }
});

test('trees stay off the road and repeat for the same tile', () => {
  const c = geoCourse(), p = buildPath(c), idx = roadIndex(p);
  const opts = { index: idx, forest: noiseForest(p.seed), seed: p.seed };
  const a = scatter(-200, -1200, 400, opts);
  assert.deepEqual(a, scatter(-200, -1200, 400, opts));
  for (const tr of a) { const nr = idx.near(tr.x, tr.z, 20); assert.ok(!nr || nr.d >= 9); }
});

test('tile maths and terrarium decoding', () => {
  const [x, y] = tileXY(0, 0, 1);
  assert.equal(x, 1); assert.ok(Math.abs(y - 1) < 1e-9);
  assert.equal(terrarium(128, 0, 0), 0);
  assert.equal(terrarium(128, 100, 128), 100.5);
});

test('road edges never fold back, even on a hairpin with GPS jitter', () => {
  const points = [];
  for (let i = 0; i <= 30; i++) points.push({ lat: 45 + i * 0.0003 + (i % 2) * 0.00002, lon: -75, ele: 100 + i * 3 });
  for (let i = 30; i >= 0; i--) points.push({ lat: 45 + i * 0.0003, lon: -75 + 0.00025 + (i % 3) * 0.00002, ele: 190 + (30 - i) * 3 });
  const p = buildPath({ ...buildCourse({ name: 'Switchback', points }), id: 'sb' });
  for (const side of [-ROAD_HALF, ROAD_HALF]) {
    for (let i = 0; i < p.n - 1; i++) {
      const a = pathPoint(p, i * p.step, side), b = pathPoint(p, (i + 1) * p.step, side);
      const fwd = (b.x - a.x) * p.tx[i] + (b.z - a.z) * p.tz[i];
      assert.ok(fwd > -1, `edge folds back ${fwd.toFixed(2)} m at ${i * p.step} m`);
    }
  }
});

test('houses face the road, stay off it and keep trees out of their gardens', () => {
  const c = geoCourse(), p = buildPath(c), idx = roadIndex(p);
  const items = scatter(-200, -1200, 400, { index: idx, forest: () => 0.9, urban: () => 1, seed: p.seed });
  const houses = items.filter((i) => i.kind.startsWith('house'));
  assert.ok(houses.length > 5, `${houses.length} houses`);
  for (const h of houses) {
    const nr = idx.near(h.x, h.z, 100);
    assert.ok(nr && nr.d >= 14 && nr.d <= 90);
    for (const t of items) if (!t.kind.startsWith('house')) assert.ok(Math.hypot(t.x - h.x, t.z - h.z) >= 11);
  }
});
