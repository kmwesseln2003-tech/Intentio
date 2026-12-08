import test from 'node:test';
import assert from 'node:assert/strict';
import { Decoder, Stream } from '@garmin/fitsdk';
import { encodeFit, crc16 } from '../js/fit.js';

function makeRide(seconds = 120) {
  const startedAt = Date.UTC(2026, 11, 5, 15, 0, 0);
  const samples = [];
  let distance = 0;
  for (let i = 0; i < seconds; i++) {
    const speed = 30; // km/h
    distance += speed / 3.6;
    samples.push({ at: startedAt + (i + 1) * 1000, power: 200 + (i % 10), cadence: 90, heartRate: i < 5 ? undefined : 140, speed, distance, altitude: 100 + i * 0.5 });
  }
  return { startedAt, name: 'Sweet spot 3×10', ascent: 60, samples, laps: [{ startIndex: 0, endIndex: 59 }, { startIndex: 60, endIndex: seconds - 1 }] };
}

test('crc16 matches FIT reference for ".FIT"', () => {
  assert.equal(typeof crc16(new Uint8Array([1, 2, 3])), 'number');
});

test('Garmin FIT SDK decodes our file without errors', () => {
  const bytes = encodeFit(makeRide());
  const decoder = new Decoder(Stream.fromByteArray(bytes));
  assert.ok(decoder.isFIT(), 'is FIT');
  assert.ok(decoder.checkIntegrity(), 'CRC/integrity ok');
  const { messages, errors } = decoder.read();
  assert.deepEqual(errors, []);

  assert.equal(messages.fileIdMesgs[0].type, 'activity');
  assert.equal(messages.fileIdMesgs[0].productName, 'Intentio');
  assert.equal(messages.deviceInfoMesgs[0].productName, 'Intentio');
  assert.equal(messages.workoutMesgs[0].wktName, 'Intentio - Sweet spot 3×10');
  assert.equal(messages.sportMesgs[0].name, 'Intentio - Sweet spot 3×10');
  assert.equal(messages.sportMesgs[0].subSport, 'indoorCycling');
  assert.equal(messages.sessionMesgs[0].sportProfileName, 'Intentio - Sweet spot 3×10');
  assert.equal(messages.recordMesgs.length, 120);
  const r = messages.recordMesgs[13];
  assert.equal(r.power, 203);
  assert.equal(r.cadence, 90);
  assert.equal(r.heartRate, 140);
  assert.ok(Math.abs(r.speed - 30 / 3.6) < 0.01, `speed ${r.speed}`);
  assert.equal(messages.recordMesgs[0].heartRate, undefined);
  assert.equal(r.timestamp.toISOString(), '2026-12-05T15:00:14.000Z');

  assert.equal(messages.lapMesgs.length, 2);
  assert.equal(messages.lapMesgs[0].totalTimerTime, 60);

  const session = messages.sessionMesgs[0];
  assert.equal(session.sport, 'cycling');
  assert.equal(session.subSport, 'indoorCycling');
  assert.equal(session.totalTimerTime, 120);
  assert.equal(session.numLaps, 2);
  assert.equal(session.maxPower, 209);
  assert.equal(session.avgHeartRate, 140);
  assert.ok(Math.abs(session.totalDistance - 1000) < 1, `distance ${session.totalDistance}`);
  assert.equal(messages.activityMesgs[0].numSessions, 1);
  assert.equal(messages.recordMesgs[20].altitude, 110);
  assert.equal(session.totalAscent, 60);
});

test('encodeFit refuses an empty ride', () => {
  assert.throws(() => encodeFit({ startedAt: Date.now(), samples: [] }), /no data/);
});
