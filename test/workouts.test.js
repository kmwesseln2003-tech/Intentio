import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fromJson, fromZwo, parseWorkoutFile, positionAt, totalDuration,
  targetWatts, WorkoutRun, formatTime,
} from '../js/workouts.js';
import { LIBRARY } from '../js/library.js';

test('JSON workout: repeats, ramps, percent or fraction power', () => {
  const w = fromJson({ name: 'T', steps: [
    { minutes: 1, from: 50, to: 70 },
    { repeat: 2, steps: [{ seconds: 30, power: 1.2 }, { seconds: 30, power: 50, label: 'Easy' }] },
    { seconds: 10, free: true },
  ] });
  assert.equal(w.intervals.length, 6);
  assert.deepEqual(w.intervals[0], { duration: 60, from: 0.5, to: 0.7, label: 'Ramp up' });
  assert.equal(w.intervals[1].from, 1.2);
  assert.equal(w.intervals[2].label, 'Easy');
  assert.equal(w.intervals[5].from, null);
  assert.equal(totalDuration(w), 190);
});

test('JSON workout errors are readable', () => {
  assert.throws(() => fromJson({ steps: [{ power: 50 }] }), /length/);
  assert.throws(() => fromJson({ steps: [{ minutes: 1 }] }), /power/);
  assert.throws(() => fromJson({ steps: [] }), /no steps/);
});

const ZWO = `<?xml version="1.0"?>
<workout_file>
  <author>me</author>
  <name>Test &amp; stuff</name>
  <description>desc</description>
  <sportType>bike</sportType>
  <workout>
    <Warmup Duration="600" PowerLow="0.25" PowerHigh="0.75"/>
    <SteadyState Duration="300" Power="0.88" pace="0">
      <textevent timeoffset="10" message="Go"/>
    </SteadyState>
    <IntervalsT Repeat="3" OnDuration="60" OffDuration="30" OnPower="1.2" OffPower="0.5"/>
    <FreeRide Duration="120" FlatRoad="1"/>
    <Ramp Duration="60" PowerLow="0.6" PowerHigh="0.9"/>
    <Cooldown Duration="300" PowerLow="0.7" PowerHigh="0.3"/>
  </workout>
</workout_file>`;

test('.zwo import', () => {
  const w = fromZwo(ZWO);
  assert.equal(w.name, 'Test & stuff');
  assert.equal(w.intervals.length, 1 + 1 + 6 + 1 + 1 + 1);
  assert.deepEqual(w.intervals[0], { duration: 600, from: 0.25, to: 0.75, label: 'Warm up' });
  assert.deepEqual(w.intervals[1], { duration: 300, from: 0.88, to: 0.88, label: 'Sweet spot' });
  assert.deepEqual(w.intervals[2], { duration: 60, from: 1.2, to: 1.2, label: 'Interval 1/3' });
  assert.deepEqual(w.intervals[3], { duration: 30, from: 0.5, to: 0.5, label: 'Recover 1/3' });
  assert.equal(w.intervals[8].from, null);
  assert.deepEqual(w.intervals[10], { duration: 300, from: 0.7, to: 0.3, label: 'Cool down' });
  assert.equal(parseWorkoutFile('x.zwo', ZWO).intervals.length, 11);
});

test('.zwo without workout section fails clearly', () => {
  assert.throws(() => fromZwo('<workout_file></workout_file>'), /No <workout>/);
});

test('position and target, including ramps', () => {
  const w = fromJson({ steps: [{ seconds: 100, from: 50, to: 100 }, { seconds: 50, power: 80 }] });
  const p = positionAt(w, 50);
  assert.equal(p.index, 0);
  assert.equal(p.remaining, 50);
  assert.equal(targetWatts(p.fraction, 200), 150);
  assert.equal(positionAt(w, 120).index, 1);
  assert.equal(positionAt(w, 150).done, true);
  assert.equal(targetWatts(null, 200), null);
});

test('workout run: tick, pause, skip, back, intensity', () => {
  const w = fromJson({ steps: [{ seconds: 60, power: 50 }, { seconds: 60, power: 100 }, { seconds: 60, power: 60 }] });
  const r = new WorkoutRun(w, { ftp: 250 });
  r.tick(1, { power: 120 });
  assert.equal(r.elapsed, 1);
  assert.deepEqual(r.samples[0], { t: 1, iv: 0, target: 125, power: 120 });
  r.paused = true; r.tick(1);
  assert.equal(r.elapsed, 1);
  r.paused = false;
  r.skip();
  assert.equal(r.elapsed, 60);
  assert.equal(r.target, 250);
  r.adjustIntensity(0.05);
  assert.equal(r.target, 263);
  r.tick(10);
  r.back();
  assert.equal(r.elapsed, 60, 'back restarts current interval');
  r.back();
  assert.equal(r.elapsed, 0, 'back again goes to previous interval');
  for (let i = 0; i < 200; i++) r.tick(1);
  assert.equal(r.done, true);
  assert.equal(r.elapsed, 180);
});

test('every built-in workout loads', () => {
  for (const def of LIBRARY) {
    const w = fromJson(def);
    assert.ok(totalDuration(w) > 0, def.id);
  }
  assert.equal(totalDuration(fromJson(LIBRARY.find((d) => d.id === 'sweet-spot-3x10'))), 60 * 60);
});

test('formatTime', () => {
  assert.equal(formatTime(5), '0:05');
  assert.equal(formatTime(605), '10:05');
  assert.equal(formatTime(3725), '1:02:05');
});

import { RAMP_SECONDS } from '../js/workouts.js';

test('HR zone steps load with a power guess', () => {
  const w = fromJson({ steps: [{ minutes: 10, hrZone: 2 }] });
  assert.deepEqual(w.intervals[0], { duration: 600, from: 0.65, to: 0.65, hrZone: 2, label: 'HR zone 2 (Endurance)' });
  assert.throws(() => fromJson({ steps: [{ minutes: 1, hrZone: 7 }] }), /zone/);
});

test('HR interval adjusts power toward the zone', () => {
  const w = fromJson({ steps: [{ minutes: 10, hrZone: 2 }] });
  const r = new WorkoutRun(w, { ftp: 200, profile: { lthr: 160 } }); // zone 2 = 130-143
  assert.equal(r.target, 130, 'starts at 65% FTP');
  for (let i = 0; i < 60; i++) r.tick(1, { heartRate: 120, cadence: 90 });
  assert.ok(r.target > 130, `rises when HR is low: ${r.target}`);
  assert.deepEqual([r.hrRange.low, r.hrRange.high], [130, 144]);
});

test('HR interval without zones holds the guessed power', () => {
  const r = new WorkoutRun(fromJson({ steps: [{ minutes: 10, hrZone: 3 }] }), { ftp: 200 });
  for (let i = 0; i < 60; i++) r.tick(1, { heartRate: 120 });
  assert.equal(r.target, 156);
  assert.equal(r.hrRange, null);
});

test('resume ramps power back in', () => {
  const r = new WorkoutRun(fromJson({ steps: [{ minutes: 10, power: 100 }] }), { ftp: 200 });
  r.tick(1);
  r.pause(); r.resume();
  assert.equal(r.target, 120, 'starts at 60%');
  for (let i = 0; i < RAMP_SECONDS / 2; i++) r.tick(1);
  assert.ok(r.target > 120 && r.target < 200);
  for (let i = 0; i < RAMP_SECONDS; i++) r.tick(1);
  assert.equal(r.target, 200);
});

test('low cadence halves the target, then ramps back', () => {
  const r = new WorkoutRun(fromJson({ steps: [{ minutes: 10, power: 100 }] }), { ftp: 200 });
  for (let i = 0; i < 3; i++) r.tick(1, { cadence: 40 });
  assert.equal(r.lowCadence, true);
  assert.equal(r.target, 100);
  r.tick(1, { cadence: 80 }); r.tick(1, { cadence: 80 });
  assert.equal(r.lowCadence, false);
  assert.ok(r.target > 100 && r.target < 200, 'ramping back');
});

import { summarize } from '../js/rides.js';
test('skipped time is not recorded as ridden', () => {
  const w = fromJson({ steps: [{ minutes: 1, power: 50 }, { minutes: 1, power: 80 }, { minutes: 1, power: 100 }] });
  const r = new WorkoutRun(w, { ftp: 200 });
  for (let i = 0; i < 10; i++) r.tick(1, { power: 100 });
  r.skip(); r.skip(); // jump over the rest of interval 1 and all of interval 2
  for (let i = 0; i < 20; i++) r.tick(1, { power: 200 });
  assert.equal(r.samples.length, 30, 'only ridden seconds are recorded');
  assert.deepEqual([...new Set(r.samples.map((s) => s.iv))], [0, 2], 'no samples for the skipped interval');
  const sum = summarize(r.samples, 200);
  assert.equal(sum.duration, 30);
  assert.equal(sum.kilojoules, Math.round((10 * 100 + 20 * 200) / 1000));
});

test('HR cap eases power while heart rate is above it, then recovers', async () => {
  const { fromJson, WorkoutRun } = await import('../js/workouts.js');
  const w = fromJson({ steps: [{ minutes: 20, power: 85, hrCap: 84 }, { minutes: 5, power: 50 }] });
  const run = new WorkoutRun(w, { ftp: 300, profile: { maxHr: 190 } });
  assert.equal(run.hrCapBpm, 160);
  assert.equal(run.target, 255);
  for (let i = 0; i < 60; i++) run.tick(1, { heartRate: 168, cadence: 90 });
  assert.ok(run.target < 255 && run.target >= 255 * 0.8, `eased to ${run.target}`);
  assert.ok(run.capped);
  const eased = run.target;
  for (let i = 0; i < 120; i++) run.tick(1, { heartRate: 150, cadence: 90 });
  assert.ok(run.target > eased, 'creeps back up');
  run.elapsed = 20 * 60;
  assert.equal(run.target, 150); // next step has no cap
});

test('no HR cap without max HR; ramp test ignores low cadence', async () => {
  const { fromJson, WorkoutRun } = await import('../js/workouts.js');
  const capped = new WorkoutRun(fromJson({ steps: [{ minutes: 5, power: 85, hrCap: 84 }] }), { ftp: 200, profile: {} });
  for (let i = 0; i < 30; i++) capped.tick(1, { heartRate: 190 });
  assert.equal(capped.target, 170);
  const ramp = new WorkoutRun(fromJson({ test: 'ramp', steps: [{ minutes: 5, power: 120 }] }), { ftp: 200 });
  for (let i = 0; i < 10; i++) ramp.tick(1, { cadence: 30, power: 100 });
  assert.equal(ramp.target, 240);
});

test('late timer ticks still give one sample per second ridden', async () => {
  const { WorkoutRun, fromJson, pushSamples } = await import('../js/workouts.js');
  const run = new WorkoutRun(fromJson({ steps: [{ minutes: 10, power: 80 }] }), { ftp: 200 });
  let at = 1_000_000;
  // 100 ticks that each arrive 1.37 s apart, as on a busy iPad
  for (let i = 0; i < 100; i++) { at += 1370; run.tick(1.37, { at, power: 200 }); }
  assert.equal(run.samples.length, 137);
  assert.ok(Math.abs(run.elapsed - 137) < 1e-6);
  // timestamps only go forwards and span the real time ridden
  for (let i = 1; i < run.samples.length; i++) assert.ok(run.samples[i].at > run.samples[i - 1].at);
  assert.ok(run.samples.at(-1).at - run.samples[0].at <= 137 * 1000);
  // a very long gap isn't filled forever
  const r2 = { samples: [] };
  pushSamples(r2, 3600, { at: 0 }, () => ({}));
  assert.equal(r2.samples.length, 60);
});
