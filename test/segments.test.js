import { test } from 'node:test';
import assert from 'node:assert/strict';
import { courseSegments, segmentTime, segmentBoard, liveGap, segmentResult, timeAt } from '../js/segments.js';

// 5 km course: flat 1 km, 1 km at 6%, then flat.
const step = 10;
const ele = [];
for (let d = 0; d <= 5000; d += step) ele.push(d < 1000 ? 100 : d < 2000 ? 100 + (d - 1000) * 0.06 : 160);
const course = { id: 'c1', name: 'Test', step, ele, distance: 5000, gain: 60 };

// A ride at constant speed v (m/s), plus extra seconds spent on the climb.
function rideAt(id, v, climbSlow = 1) {
  const samples = [];
  let d = 0, t = 0;
  while (d < 5000) {
    t += 1;
    d = Math.min(5000, d + (d >= 1000 && d < 2000 ? v / climbSlow : v));
    samples.push({ t, distance: d });
  }
  return { id, course: 'c1', name: 'Test', startedAt: t, samples };
}

test('climb and full course segments', () => {
  const segs = courseSegments(course);
  assert.equal(segs.length, 2);
  assert.equal(segs[0].kind, 'climb');
  assert.ok(Math.abs(segs[0].start - 1000) <= 60 && Math.abs(segs[0].end - 2000) <= 60, `${segs[0].start}-${segs[0].end}`);
  assert.equal(segs[1].id, 'course');
});

test('segment times and board order', () => {
  const segs = courseSegments(course);
  const fast = rideAt('fast', 10, 2), slow = rideAt('slow', 10, 3);
  assert.ok(Math.abs(segmentTime(fast.samples, segs[1]) - 600) <= 2);
  const board = segmentBoard([slow, fast, { id: 'other', course: 'x', name: 'Other', samples: fast.samples }], course, segs);
  assert.deepEqual(board[segs[0].id].map((e) => e.rideId), ['fast', 'slow']);
  assert.equal(segmentBoard([fast], course, segs, { exclude: 'fast' })[segs[0].id].length, 0);
  // Unfinished ride counts for climbs it finished, not the full course.
  const part = { ...fast, id: 'part', samples: fast.samples.filter((s) => s.distance <= 2500) };
  const b2 = segmentBoard([part], course, segs);
  assert.equal(b2[segs[0].id].length, 1);
  assert.equal(b2.course.length, 0);
  assert.equal(timeAt(part.samples, 3000), null);
});

test('live gap: slower than PB is positive', () => {
  const segs = courseSegments(course);
  const pb = rideAt('pb', 10, 2);
  const me = rideAt('me', 10, 3);
  const climb = segs[0];
  const mid = (climb.start + climb.end) / 2;
  const i = me.samples.findIndex((s) => s.distance >= mid);
  const gap = liveGap({ samples: pb.samples }, climb, me.samples.slice(0, i + 1), me.samples[i].distance, me.samples[i].t);
  assert.ok(gap > 10, String(gap));
});

test('segment result: PB and rank', () => {
  const others = [{ seconds: 100 }, { seconds: 120 }];
  assert.deepEqual(segmentResult(95, others), { seconds: 95, rank: 1, of: 3, pb: true, previousBest: 100, delta: -5 });
  assert.equal(segmentResult(110, others).rank, 2);
  assert.equal(segmentResult(110, others).pb, false);
  assert.equal(segmentResult(80, []).pb, true);
});
