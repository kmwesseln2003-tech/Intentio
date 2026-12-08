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
  assert.equal(messages.sportMesgs[0].subSport, 'virtualActivity');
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
  assert.equal(session.subSport, 'virtualActivity'); // "Virtual Ride", like Zwift
  assert.equal(session.totalTimerTime, 120);
  assert.equal(session.numLaps, 2);
  assert.equal(session.maxPower, 209);
  assert.equal(session.avgHeartRate, 140);
  assert.ok(Math.abs(session.totalDistance - 1000) < 1, `distance ${session.totalDistance}`);
  assert.equal(messages.activityMesgs[0].numSessions, 1);
  assert.equal(messages.recordMesgs[20].altitude, 110);
  assert.equal(session.totalAscent, 60);
});

test('session and laps carry the numbers Garmin shows for a Zwift ride, plus GPS', () => {
  const ride = { ...makeRide(), ftp: 250 };
  const bytes = encodeFit(ride, {
    profile: { weight: 75, maxHr: 190, lthr: 170 },
    positionAt: (d) => ({ lat: 47.3 + d / 1e6, lon: -122.1 - d / 1e6 }),
  });
  const { messages, errors } = new Decoder(Stream.fromByteArray(bytes)).read();
  assert.deepEqual(errors, []);
  const s = messages.sessionMesgs[0];
  const kj = ride.samples.reduce((a, x) => a + x.power, 0) / 1000;
  assert.equal(s.totalWork, Math.round(kj * 1000));
  assert.equal(s.totalCalories, Math.round(kj / (0.24 * 4.184)));
  assert.ok(s.normalizedPower >= 200 && s.normalizedPower <= 209, `np ${s.normalizedPower}`);
  assert.equal(s.thresholdPower, 250);
  assert.ok(s.intensityFactor > 0.8 && s.intensityFactor < 0.84, `if ${s.intensityFactor}`);
  assert.ok(s.trainingStressScore > 1 && s.trainingStressScore < 3, `tss ${s.trainingStressScore}`);
  assert.ok(Math.abs(s.avgSpeed - 30 / 3.6) < 0.01, `avg speed ${s.avgSpeed}`);
  assert.ok(Math.abs(s.maxSpeed - 30 / 3.6) < 0.01);
  assert.equal(s.totalMovingTime, 120);
  assert.equal(s.totalDescent, 0);
  assert.ok(Math.abs(s.maxAltitude - 159.5) <= 0.2);
  assert.equal(s.minAltitude, 100);
  assert.equal(s.sportProfileName, 'Intentio - Sweet spot 3×10');
  const lap = messages.lapMesgs[1];
  assert.ok(lap.totalCalories > 0 && lap.normalizedPower > 0 && lap.avgSpeed > 8);
  assert.ok(Math.abs(lap.totalAscent - 30) <= 1, `lap ascent ${lap.totalAscent}`);
  const r = messages.recordMesgs[50];
  assert.ok(Math.abs(r.positionLat * 180 / 2 ** 31 - (47.3 + ride.samples[50].distance / 1e6)) < 1e-6);
  assert.ok(r.positionLong < 0, 'western longitude stays negative');
  assert.equal(messages.zonesTargetMesgs[0].functionalThresholdPower, 250);
  assert.equal(messages.zonesTargetMesgs[0].maxHeartRate, 190);
  assert.equal(messages.userProfileMesgs[0].weight, 75);
});

test('encodeFit refuses an empty ride', () => {
  assert.throws(() => encodeFit({ startedAt: Date.now(), samples: [] }), /no data/);
});

test('a pause in the ride becomes timer stop/start events', () => {
  const ride = makeRide();
  ride.samples = ride.samples.map((x, i) => (i >= 60 ? { ...x, at: x.at + 30000 } : x)); // 30 s paused after a minute
  const { messages, errors } = new Decoder(Stream.fromByteArray(encodeFit(ride))).read();
  assert.deepEqual(errors, []);
  const timer = messages.eventMesgs.filter((e) => e.event === 'timer').map((e) => e.eventType);
  assert.deepEqual(timer, ['start', 'stopAll', 'start', 'stopAll']);
  assert.equal(messages.sessionMesgs[0].totalTimerTime, 120);
  assert.equal(messages.sessionMesgs[0].totalElapsedTime, 150);
});
