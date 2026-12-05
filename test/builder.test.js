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
  assert.equal(w.intervals[1].label, 'On');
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
