import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMomentTracker, momentText } from '../js/moments.js';

function fakeView() {
  const view = { shots: 0, snapshot: async () => { view.shots++; return { type: 'image/jpeg', n: view.shots }; } };
  return view;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('photographs peak 5 s power and top speed after the warm-up', async () => {
  const view = fakeView();
  const tr = createMomentTracker(() => view);
  for (let t = 1; t <= 60; t++) { tr.sample({ t, power: t > 40 && t < 47 ? 600 : 200, speed: t > 40 && t < 47 ? 48 : 32 }); await tick(); }
  const { moments, photos } = await tr.result();
  const power = moments.find((m) => m.kind === 'power');
  assert.equal(power.value, 600);
  assert.equal(power.t, 45);
  assert.equal(moments.find((m) => m.kind === 'speed').value, 48);
  assert.ok(photos.power && photos.speed);
  assert.equal(moments.some((m) => m.kind === 'climb'), false); // flat ride
});

test('a long ramp is not photographed every second', async () => {
  const view = fakeView();
  const tr = createMomentTracker(() => view, { kinds: ['power'] });
  for (let t = 1; t <= 600; t++) { tr.sample({ t, power: 100 + t * 0.5, speed: 30 }); await tick(); }
  const { moments } = await tr.result();
  assert.ok(view.shots < 40, `took ${view.shots} photos`);
  assert.equal(moments[0].value, 399); // the number is still the true best
});

test('no World on screen: no moments', async () => {
  const tr = createMomentTracker(() => null);
  for (let t = 1; t <= 60; t++) tr.sample({ t, power: 300, speed: 35, grade: 6 });
  assert.deepEqual((await tr.result()).moments, []);
});

test('steepest climb and finish', async () => {
  const view = fakeView();
  const tr = createMomentTracker(() => view);
  for (let t = 1; t <= 20; t++) { tr.sample({ t, power: 250, speed: 14, grade: t === 10 ? 9.4 : 4 }); await tick(); }
  tr.finish({ t: 20, title: 'Course complete' });
  const { moments } = await tr.result();
  assert.deepEqual(moments.map((m) => m.kind), ['climb', 'finish']);
  assert.equal(moments[0].value, 9.4);
  assert.equal(momentText(moments[0], { units: 'mi' }).value, '9.4%');
  assert.equal(momentText(moments[1]).value, 'Course complete');
});

test('moment text', () => {
  assert.match(momentText({ kind: 'power', value: 812, t: 125 }, { weight: 75 }).sub, /10\.8 W\/kg · at 2:05/);
  assert.equal(momentText({ kind: 'speed', value: 50, t: 1 }, { units: 'km' }).value, '50.0 km/h');
});
