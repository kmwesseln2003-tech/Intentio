import test from 'node:test';
import assert from 'node:assert/strict';
import { airDensity, flatSpeed, splitTime, positions, virtualRoad, AERO_DEFAULTS } from '../js/aero.js';
import { VirtualBike } from '../js/speed.js';

const A = { ...AERO_DEFAULTS, tri: 0.24, road: 0.32 };

test('air density: sea level 15 °C is the standard 1.225', () => {
  assert.ok(Math.abs(airDensity(15, 0) - 1.225) < 0.002);
  assert.ok(airDensity(20, 2000) < airDensity(20, 0));
  assert.ok(airDensity(35, 0) < airDensity(5, 0));
});

test('flat speed: lower CdA is faster, more watts is faster', () => {
  const tri = flatSpeed(200, A.tri, A, 75), road = flatSpeed(200, A.road, A, 75);
  assert.ok(tri > road);
  assert.ok(flatSpeed(250, A.tri, A, 75) > tri);
  assert.equal(flatSpeed(0, A.tri, A, 75), 0);
  // Known ballpark: ~200 W at CdA 0.24 is about 37–38 km/h on a flat road.
  assert.ok(tri > 36 && tri < 39.5, `tri ${tri}`);
  assert.ok(road > 32 && road < 35.5, `road ${road}`);
});

test('flat speed: power balances drag + rolling at that speed', () => {
  const kmh = flatSpeed(220, 0.26, A, 70), v = kmh / 3.6;
  const rho = airDensity(A.tempC, A.elevM);
  const need = v * (70 + A.bikeKg) * 9.80665 * A.crr + 0.5 * rho * 0.26 * v ** 3; // trainer (hub) watts: no drivetrain loss
  assert.ok(Math.abs(need - 220) < 0.5, `need ${need}`);
});

test('split time: distance over speed', () => {
  const t = splitTime(180.2, 180, A.tri, A, 75);
  assert.ok(Math.abs(t - (180.2 / flatSpeed(180, A.tri, A, 75)) * 3600) < 1e-6);
});

test('positions only lists the CdAs you entered', () => {
  assert.deepEqual(positions({ ...A, tri: null }).map((p) => p.key), ['road']);
  assert.deepEqual(positions(A).map((p) => p.name), ['Tri', 'Road']);
});

test('indoor virtual speed can ride in your tri position', () => {
  const settle = (opts) => { const b = new VirtualBike(); for (let i = 0; i < 600; i++) b.update(200, 1, opts); return b.kmh; };
  const std = settle({ mass: 84, ...virtualRoad(A) });
  const tri = settle({ mass: 84, ...virtualRoad({ ...A, rideCda: 'tri' }) });
  assert.ok(tri > std + 2);
  assert.ok(Math.abs(tri - flatSpeed(200, 0.24, A, 84 - A.bikeKg)) < 0.3);
});
