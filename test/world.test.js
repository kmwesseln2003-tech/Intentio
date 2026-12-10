import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCourse } from '../js/course.js';
import { buildPath, pathPoint, roadIndex, terrain, scatter, noiseForest, tileXY, terrarium, curvatureAt, ROAD_HALF, TURN_R } from '../js/world.js';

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

// Out 2 km north, a GPS U-turn on the spot, back 2 km south a couple of metres over.
function outAndBack() {
  const points = [];
  for (let i = 0; i <= 200; i++) points.push({ lat: 45 + i * 0.00009, lon: -75, ele: 100 + i * 0.1 });
  for (let i = 200; i >= 0; i--) points.push({ lat: 45 + i * 0.00009, lon: -75 + 0.00003, ele: 100 + i * 0.1 + 0.8 });
  return { ...buildCourse({ name: 'Out and back', points }), id: 'oab' };
}

test('a U-turn becomes a round turnaround loop, and the way back is the same road', () => {
  const c = outAndBack();
  const p = buildPath(c);
  assert.equal(p.turns.length, 1);
  const t = p.turns[0];
  assert.ok(Math.abs(t.i * p.step - c.distance / 2) < 60, `turn at ${t.i * p.step} m`);
  // The rider's heading turns smoothly through the loop: no flip in one step.
  for (let s = t.s0 * p.step; s < t.s1 * p.step; s += 2) {
    const a = pathPoint(p, s), b = pathPoint(p, s + 2);
    assert.ok(a.tx * b.tx + a.tz * b.tz > 0.3, `heading jumps at ${s} m`);
  }
  // The loop stays within the turnaround's size, and the rider (on the right) never meets the centre island.
  for (let s = t.s0 * p.step; s <= t.s1 * p.step; s += 2) {
    const q = pathPoint(p, s, 1.7);
    assert.ok(Math.hypot(q.x - t.x, q.z - t.z) < TURN_R * 4, `loop point ${s} m strays`);
  }
  // On the way back the road lies on the way out: not drawn twice, same height.
  const back = Math.round((c.distance - 800) / p.step), out = Math.round(800 / p.step);
  assert.equal(p.dup[back], 1);
  assert.equal(p.dup[out], 0);
  assert.ok(Math.abs(p.x[back] - p.x[out]) < 0.3 && Math.abs(p.z[back] - p.z[out]) < 6, 'on the same line'); // road runs north
  assert.ok(Math.abs(p.y[back] - p.y[out]) < 0.3);
  // The rider is on the other side of the same road on the way back.
  const go = pathPoint(p, 800, 1.7), ret = pathPoint(p, c.distance - 800, 1.7);
  assert.ok(Math.hypot(go.x - ret.x, go.z - ret.z) > 2.5 && Math.hypot(go.x - ret.x, go.z - ret.z) < 4.5);
});

test('a second lap is laid on the first; roads that only cross are left alone', () => {
  const points = [];
  // Two laps of a 1 km x 1 km square, the second a metre off, then a road straight across it.
  const sq = [[0, 0], [0.009, 0], [0.009, 0.0127], [0, 0.0127]];
  for (let lap = 0; lap < 2; lap++) for (let k = 0; k < 4; k++) {
    const [a, b] = [sq[k], sq[(k + 1) % 4]];
    for (let i = 0; i < 50; i++) points.push({ lat: 45 + a[0] + (b[0] - a[0]) * i / 50 + lap * 0.00001, lon: -75 + a[1] + (b[1] - a[1]) * i / 50, ele: 100 });
  }
  const p = buildPath({ ...buildCourse({ name: 'Laps', points }), id: 'laps' });
  const lapN = Math.round(p.n / 2);
  let dup2 = 0, dup1 = 0;
  for (let i = 0; i < lapN - 5; i++) dup1 += p.dup[i] > 0.5;
  for (let i = lapN + 20; i < p.n - 5; i++) dup2 += p.dup[i] > 0.5;
  assert.equal(dup1, 0);
  assert.ok(dup2 > (p.n - lapN - 25) * 0.9, `second lap merged: ${dup2}`);
  assert.equal(p.turns.length, 0);
  const cross = buildPath(geoCourse());
  assert.equal(cross.dup.reduce((s, v) => s + v, 0), 0);
});
