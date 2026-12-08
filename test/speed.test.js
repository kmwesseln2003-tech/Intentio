import test from 'node:test';
import assert from 'node:assert/strict';
import { VirtualBike } from '../js/speed.js';

const settle = (watts, opts) => { const b = new VirtualBike(); for (let i = 0; i < 600; i++) b.update(watts, 1, opts); return b.kmh; };

test('about 21 mph at 203 W on the flat for an 84 kg rider and bike', () => {
  const mph = settle(203, { mass: 84 }) / 1.609344;
  assert.ok(mph > 20.5 && mph < 22, `got ${mph.toFixed(1)} mph`);
});

test('climbing is slower, and heavier riders climb slower', () => {
  assert.ok(settle(250, { grade: 6, mass: 84 }) < 18);
  assert.ok(settle(250, { grade: 6, mass: 100 }) < settle(250, { grade: 6, mass: 70 }));
});

test('speed builds and fades with inertia', () => {
  const b = new VirtualBike();
  b.update(300, 1);
  assert.ok(b.kmh > 0 && b.kmh < 15, 'no instant jump to full speed');
  for (let i = 0; i < 300; i++) b.update(200, 1);
  const cruising = b.kmh;
  b.update(0, 1);
  assert.ok(b.kmh < cruising && b.kmh > cruising - 5, 'coasts down gradually');
  for (let i = 0; i < 300; i++) b.update(0, 1);
  assert.equal(b.kmh, 0);
});
