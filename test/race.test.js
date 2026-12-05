import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseGpx, buildCourse } from '../js/course.js';
import { detectClimbs, climbStatus, pacingWatts, speedForPower, predictTime, ghostDistanceAt, ghostTimeAt, pickGhost, climbCategory } from '../js/race.js';

// 10 m steps: 2 km flat, 1 km at 6%, 2 km flat, 600 m at 4%, 1 km flat.
function hillyCourse() {
  const ele = [];
  let e = 100;
  const add = (m, g) => { for (let i = 0; i < m / 10; i++) { ele.push(e); e += (g / 100) * 10; } };
  add(2000, 0); add(1000, 6); add(2000, 0); add(600, 4); add(1000, 0);
  ele.push(e);
  return { name: 'Hilly', id: 'h', step: 10, ele, distance: (ele.length - 1) * 10, gain: 84 };
}

test('detects two climbs with sensible stats', () => {
  const climbs = detectClimbs(hillyCourse());
  assert.equal(climbs.length, 2);
  assert.ok(Math.abs(climbs[0].start - 2000) <= 80, `start ${climbs[0].start}`);
  assert.ok(Math.abs(climbs[0].length - 1000) <= 150, `length ${climbs[0].length}`);
  assert.ok(Math.abs(climbs[0].avgGrade - 6) < 0.8, `grade ${climbs[0].avgGrade}`);
  assert.ok(Math.abs(climbs[1].gain - 24) < 4);
  assert.equal(climbs[1].index, 1);
});

test('climb status: before, on, and after climbs', () => {
  const climbs = detectClimbs(hillyCourse());
  const before = climbStatus(climbs, 1500);
  assert.equal(before.number, 1); assert.ok(before.until > 400);
  const on = climbStatus(climbs, 2500);
  assert.equal(on.climb.index, 0); assert.ok(on.toTop > 300 && on.done > 0.3);
  assert.equal(climbStatus(climbs, 6500), null);
});

test('flat course has no climbs', () => {
  const ele = Array(500).fill(50);
  assert.deepEqual(detectClimbs({ step: 10, ele, distance: 4990 }), []);
});

test('real courses have a plausible number of climbs', () => {
  for (const f of fs.readdirSync('courses').filter((n) => n.endsWith('.gpx'))) {
    const course = buildCourse(parseGpx(fs.readFileSync(`courses/${f}`, 'utf8')));
    const climbs = detectClimbs(course);
    assert.ok(climbs.length >= 3 && climbs.length <= 40, `${f}: ${climbs.length} climbs`);
    for (const c of climbs) assert.ok(c.end > c.start && c.gain >= 20);
  }
});

test('categories get harder with length and grade', () => {
  assert.equal(climbCategory(500, 4), 4);
  assert.ok(climbCategory(5000, 7) < climbCategory(2000, 4));
});

test('pacing pushes uphill, eases downhill, holds on flat', () => {
  assert.equal(pacingWatts(200, 0), 200);
  assert.equal(pacingWatts(200, 3), 218);
  assert.equal(pacingWatts(200, 10), 230); // capped at +15%
  assert.ok(pacingWatts(200, -4) < 170);
  assert.equal(pacingWatts(200, -20), 100); // floor 50%
});

test('speed from power is realistic', () => {
  const flat = speedForPower(200, 0) * 3.6;
  assert.ok(flat > 32 && flat < 38, `flat ${flat}`);
  const climb = speedForPower(250, 8) * 3.6;
  assert.ok(climb > 9 && climb < 15, `climb ${climb}`);
  const descent = speedForPower(0, -6) * 3.6;
  assert.ok(descent > 40 && descent <= 80, `descent ${descent}`);
});

test('predicted finish for a 70.3 course at 180 W is 2.5–3.5 h', () => {
  const f = fs.readdirSync('courses').find((n) => n.includes('Oceanside'));
  const course = buildCourse(parseGpx(fs.readFileSync(`courses/${f}`, 'utf8')));
  const t = predictTime(course, 180);
  assert.ok(t > 2.5 * 3600 && t < 3.5 * 3600, `${(t / 3600).toFixed(2)} h`);
  assert.ok(predictTime(course, 180, { from: course.distance / 2 }) < t * 0.7);
  assert.ok(predictTime(course, 250) < t);
});

test('ghost lookups interpolate by time and distance', () => {
  const samples = Array.from({ length: 101 }, (_, i) => ({ t: i, distance: i * 10 }));
  assert.equal(ghostDistanceAt(samples, 50.5), 505);
  assert.equal(ghostDistanceAt(samples, 500), 1000);
  assert.equal(ghostTimeAt(samples, 255), 25.5);
  assert.equal(ghostTimeAt(samples, 2000), null);
});

test('picks the fastest finished ride of the same course', () => {
  const course = { id: 'c', name: 'C', distance: 1000 };
  const ride = (id, secs, dist, extra = {}) => ({ id, course: 'c', samples: Array.from({ length: secs + 1 }, (_, i) => ({ t: i, distance: (dist * i) / secs })), ...extra });
  const slow = ride('slow', 200, 1000), fast = ride('fast', 120, 1000), partial = ride('part', 100, 600), other = ride('o', 61, 1000, { course: 'x', name: 'X' });
  assert.equal(pickGhost([slow, fast, partial, other], course).id, 'fast');
  assert.equal(pickGhost([partial], course).id, 'part');
  assert.equal(pickGhost([other], course), null);
});
