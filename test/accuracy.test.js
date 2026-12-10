// Accuracy of power, speed and grade: sampling, physics, and what the trainer is sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PowerLog, cleanPower, cleanCadence } from '../js/parsers.js';
import { ftmsFlatRoad } from '../js/control.js';
import { trainerRoad, virtualRoad, airDensity, AERO_DEFAULTS } from '../js/aero.js';
import { VirtualBike, G } from '../js/speed.js';
import { speedForPower, predictTime } from '../js/race.js';
import { buildCourse, medianFilter, gradeAt } from '../js/course.js';

test('power over a second is time-weighted, not the last reading', () => {
  const log = new PowerLog();
  // 4 Hz trainer: 100, 100, 100, 500 W. The last reading alone would say 500.
  [100, 100, 100, 500].forEach((p, i) => log.add(p, 1000 + i * 250));
  assert.equal(log.mean(2000, 1000), 200);
  // 1 Hz trainer: the previous reading held for most of the window.
  const slow = new PowerLog();
  slow.add(200, 0); slow.add(300, 1000);
  assert.equal(slow.mean(1000, 1000), 200);
  assert.equal(slow.mean(1500, 1000), 250);
  // A dropout keeps the last value instead of going blank.
  assert.equal(slow.mean(10000, 1000), 300);
  assert.equal(new PowerLog().mean(0), undefined);
});

test('bad readings: negative watts are 0, glitches are dropped', () => {
  assert.equal(cleanPower(-12), 0);
  assert.equal(cleanPower(250), 250);
  assert.equal(cleanPower(32000), undefined);
  assert.equal(cleanPower(NaN), undefined);
  assert.equal(cleanCadence(90), 90);
  assert.equal(cleanCadence(400), undefined);
});

test('trainer power is hub power: speed balances the forces with no drivetrain loss', () => {
  const b = new VirtualBike();
  for (let i = 0; i < 900; i++) b.update(200, 1, { mass: 84 });
  const v = b.kmh / 3.6;
  const need = v * 84 * G * 0.004 + 0.5 * 1.2 * 0.32 * v ** 3;
  assert.ok(Math.abs(need - 200) < 1, `need ${need.toFixed(1)} W`);
  // The steady-state solver agrees with the live simulation.
  assert.ok(Math.abs(speedForPower(200, 0, { mass: 84 }) - v) < 0.02);
});

test('thin air: the same watts go faster at altitude', () => {
  const sea = speedForPower(250, 0, { rho: airDensity(20, 0) });
  const high = speedForPower(250, 0, { rho: airDensity(20, 2000) });
  assert.ok(high > sea * 1.05, `${(sea * 3.6).toFixed(1)} vs ${(high * 3.6).toFixed(1)} km/h`);
  assert.ok(virtualRoad(AERO_DEFAULTS, 2000).rho < virtualRoad(AERO_DEFAULTS).rho);
});

test('simulation sends your rolling and wind resistance (Cw = CdA × air density)', () => {
  const r = trainerRoad({ cda: 0.3, crr: 0.005, rho: 1.2 });
  assert.equal(r.crr, 0.005);
  assert.ok(Math.abs(r.cw - 0.36) < 1e-9);
  assert.deepEqual(Array.from(ftmsFlatRoad({ grade: 4, ...r })), [0x11, 0, 0, 0x90, 0x01, 50, 36]);
  // Defaults when nothing's set: the road CdA of 0.32 at 1.2 kg/m³.
  assert.ok(Math.abs(trainerRoad({}).cw - 0.384) < 1e-9);
  // Out-of-range values are clamped, never wrapped round.
  assert.deepEqual(Array.from(ftmsFlatRoad({ grade: 0, crr: 0.05, cw: 4 })).slice(5), [255, 255]);
  assert.deepEqual(Array.from(ftmsFlatRoad({ grade: 0, crr: -1, cw: NaN })).slice(5), [0, 51]);
});

test('an elevation spike does not become a fake climb', () => {
  assert.deepEqual(medianFilter([1, 1, 9, 1, 1], 2), [1, 1, 1, 1, 1]);
  // 2 km flat road at 100 m with one 40 m GPS spike in the middle.
  const points = [];
  for (let i = 0; i <= 200; i++) points.push({ lat: 45 + i * 0.00009, lon: 7, ele: i === 100 ? 140 : 100 });
  const c = buildCourse({ name: 'spike', points });
  for (let d = 900; d <= 1100; d += 10) assert.ok(Math.abs(gradeAt(c, d)) < 0.5, `grade ${gradeAt(c, d)} at ${d}`);
  assert.ok(c.gain < 2, `gain ${c.gain}`);
});

test('predicted time: difficulty changes the pacing plan, not the physics', () => {
  // 5 km at a steady 6%.
  const ele = Array.from({ length: 501 }, (_, i) => 100 + i * 0.6);
  const course = { step: 10, ele, distance: 5000 };
  const full = predictTime(course, 250, { difficulty: 1 });
  const half = predictTime(course, 250, { difficulty: 0.5 });
  // Less difficulty means pacing asks for slightly fewer watts on the climb, so a
  // little slower; it never makes the climb itself half as steep.
  assert.ok(half >= full && half < full * 1.1, `${full.toFixed(0)} vs ${half.toFixed(0)} s`);
  const flat = predictTime({ step: 10, ele: ele.map(() => 100), distance: 5000 }, 250);
  assert.ok(full > flat * 1.8);
});
