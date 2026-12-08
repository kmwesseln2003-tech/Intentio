import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDuration, rowsToDef, defToRows, intervalsToRows } from '../js/builder.js';
import { fromJson, fromZwo, totalDuration } from '../js/workouts.js';

test('parseDuration', () => {
  assert.equal(parseDuration('5'), 300);
  assert.equal(parseDuration('2.5'), 150);
  assert.equal(parseDuration('5:30'), 330);
  assert.equal(parseDuration('0:45'), 45);
  assert.equal(parseDuration('1:02:00'), 3720);
  assert.ok(Number.isNaN(parseDuration('')));
  assert.ok(Number.isNaN(parseDuration('a:b')));
});

const rows = [
  { type: 'ramp', duration: '10:00', from: 45, to: 75, label: 'Warm up' },
  { type: 'intervals', repeat: 4, onDuration: '4:00', onPower: 105, offDuration: '4:00', offPower: 55, label: '' },
  { type: 'steady', duration: '20', power: '88', label: '' },
  { type: 'free', duration: '5:00', label: '' },
];

test('rows become a valid workout', () => {
  const def = rowsToDef(' My 4x4 ', '', rows);
  assert.equal(def.name, 'My 4x4');
  const w = fromJson(def);
  assert.equal(totalDuration(w), 600 + 4 * 480 + 1200 + 300);
  assert.equal(w.intervals.length, 1 + 8 + 1 + 1);
  assert.equal(w.intervals[1].from, 1.05);
  assert.equal(w.intervals[1].label, 'Threshold'); // unnamed intervals are named by zone
  assert.equal(w.intervals[10].from, null);
});

test('def -> rows -> def round trip', () => {
  const def = rowsToDef('x', 'd', rows);
  assert.deepEqual(rowsToDef('x', 'd', defToRows(def)), def);
});

test('invalid rows are rejected by fromJson', () => {
  assert.throws(() => fromJson(rowsToDef('x', '', [{ type: 'steady', duration: '', power: 80 }])));
  assert.throws(() => fromJson(rowsToDef('x', '', [{ type: 'steady', duration: '5', power: '' }])));
});

test('imported .zwo intervals can be edited', () => {
  const zwo = '<workout_file><name>Z</name><workout><Warmup Duration="300" PowerLow="0.4" PowerHigh="0.7"/><SteadyState Duration="60" Power="1.0"/><FreeRide Duration="30"/></workout></workout_file>';
  const r = intervalsToRows(fromZwo(zwo).intervals);
  assert.deepEqual(r.map((x) => x.type), ['ramp', 'steady', 'free']);
  assert.equal(r[1].power, 100);
  assert.equal(totalDuration(fromJson(rowsToDef('Z', '', r))), 390);
});

test('heart rate steps round trip through the builder', () => {
  const def = rowsToDef('HR', '', [{ type: 'hr', duration: '20:00', zone: '2', label: '' }]);
  assert.deepEqual(def.steps[0], { seconds: 1200, hrZone: 2 });
  assert.equal(fromJson(def).intervals[0].hrZone, 2);
  assert.deepEqual(defToRows(def)[0], { type: 'hr', duration: '20:00', zone: 2, label: '' });
});

test('every built-in workout copies into the builder without changing', async () => {
  const { LIBRARY } = await import('../js/library.js');
  const { TRI } = await import('../js/library-tri.js');
  const { NORWEGIAN } = await import('../js/library-norwegian.js');
  for (const def of [...LIBRARY, ...TRI, ...NORWEGIAN]) {
    if (def.race) continue;
    const original = fromJson(def).intervals;
    const copy = fromJson(rowsToDef(def.name, '', defToRows(def))).intervals;
    assert.equal(copy.length, original.length, def.name);
    copy.forEach((iv, i) => {
      const o = original[i];
      assert.equal(iv.duration, o.duration, `${def.name} #${i} time`);
      assert.equal(iv.from, o.from, `${def.name} #${i} from`);
      assert.equal(iv.to, o.to, `${def.name} #${i} to`);
      assert.equal(iv.hrZone, o.hrZone, `${def.name} #${i} hr zone`);
      assert.equal(iv.hrCap, o.hrCap, `${def.name} #${i} hr cap`);
      assert.equal(iv.label, o.label, `${def.name} #${i} label`);
    });
  }
});

test('rows show their watts at the rider FTP', async () => {
  const { rowWatts } = await import('../js/builder.js');
  assert.equal(rowWatts({ type: 'steady', power: 90 }, 250), '225 W');
  assert.equal(rowWatts({ type: 'ramp', from: 50, to: 80 }, 200), '100 → 160 W');
  assert.equal(rowWatts({ type: 'intervals', repeat: 4, onDuration: '4:00', onPower: 105, offDuration: '4:00', offPower: 55 }, 200), '210 / 110 W · 32:00');
  assert.equal(rowWatts({ type: 'steady', power: '' }, 200), '');
  assert.equal(rowWatts({ type: 'free' }, 200), 'ERG off');
});

test('workout estimate: an hour at FTP is TSS 100 and about kJ in kcal', async () => {
  const { estimate } = await import('../js/builder.js');
  const e = estimate(fromJson({ steps: [{ minutes: 60, power: 100 }] }), 250);
  assert.equal(e.tss, 100);
  assert.equal(e.kj, 900);
  assert.ok(Math.abs(e.kcal - 900) < 10);
});
