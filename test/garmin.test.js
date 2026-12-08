import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { Encoder, Profile } from '@garmin/fitsdk';
import { decodeFit } from '../js/fitdecode.js';
import { cyclingActivities, samplesFrom, rideFromActivity, skipReason, fromIntentio, namesFromSummary, nameAt, packSamples, unpackSamples, hrTss, overlaps } from '../js/garmin.js';
import { listZip, entryBytes, entryBlob } from '../js/unzip.js';
import { encodeFit } from '../js/fit.js';
import { rideShard } from '../js/sync.js';

const SEMI = 2 ** 31 / 180;
const T0 = new Date(Date.UTC(2025, 5, 14, 13, 0, 0));

/** An outdoor ride from Garmin's own encoder: smart recording gaps, a café stop, GPS. */
function garminRide({ start = T0, minutes = 30, sport = 'cycling', subSport = 'road', power = true, productName, extraSessions = [] } = {}) {
  const enc = new Encoder();
  enc.onMesg(Profile.MesgNum.FILE_ID, { type: 'activity', manufacturer: 'garmin', product: 3121, serialNumber: 1234, timeCreated: start, ...(productName ? { productName } : {}) });
  const at = (s) => new Date(start.getTime() + s * 1000);
  let dist = 0, t = 0;
  const secs = minutes * 60;
  while (t < secs) {
    const watts = t >= 600 && t < 900 ? 300 : 180; // a 5 minute effort at 300 W
    enc.onMesg(Profile.MesgNum.RECORD, {
      timestamp: at(t), heartRate: 140, cadence: 88, distance: dist, speed: 8.5, enhancedAltitude: 200 + t * 0.05,
      positionLat: Math.round((44.28 + t * 0.00001) * SEMI), positionLong: Math.round((-73.98 + t * 0.00001) * SEMI),
      ...(power ? { power: watts } : {}),
    });
    const step = t % 7 === 0 ? 3 : 1; // smart recording: some 3 s gaps
    dist += 8.5 * step;
    t += step;
    if (t === 1200) t += 600; // 10 minute café stop
  }
  enc.onMesg(Profile.MesgNum.SESSION, {
    timestamp: at(t), startTime: start, sport, subSport, totalElapsedTime: t, totalTimerTime: t - 600,
    totalDistance: dist, totalAscent: 90, avgHeartRate: 140, totalCalories: 600, thresholdPower: 250,
  });
  for (const s of extraSessions) enc.onMesg(Profile.MesgNum.SESSION, s);
  return enc.close();
}

/** A plain zip (stored or deflated entries). */
function makeZip(files, deflate = true) {
  const locals = [], central = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const nameB = Buffer.from(name);
    const body = deflate ? zlib.deflateRawSync(data) : Buffer.from(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(deflate ? 8 : 0, 8);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameB.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(deflate ? 8 : 0, 10);
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nameB.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, nameB, body);
    central.push(ch, nameB);
    offset += 30 + nameB.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

test('decodes a Garmin FIT file: session and records, scaled', () => {
  const fit = decodeFit(garminRide());
  assert.equal(fit.sessions.length, 1);
  assert.equal(fit.sessions[0].sport, 2);
  assert.equal(fit.sessions[0].subSport, 7);
  assert.equal(fit.sessions[0].thresholdPower, 250);
  const r = fit.records[5];
  assert.equal(r.heartRate, 140);
  assert.ok(Math.abs((r.enhancedAltitude ?? r.altitude) - 200.25) < 0.3);
  assert.ok(fit.records.some((x) => x.power === 300));
});

test('reads our own exported files and spots them as Intentio rides', () => {
  const samples = Array.from({ length: 300 }, (_, i) => ({ at: T0.getTime() + (i + 1) * 1000, power: 200, cadence: 90, heartRate: 130, speed: 30, distance: i * 8 }));
  const bytes = encodeFit({ startedAt: T0.getTime(), name: 'Sweet spot', samples });
  const fit = decodeFit(bytes);
  assert.equal(fit.records.length, 300);
  assert.equal(fit.records[10].power, 200);
  assert.ok(fromIntentio(fit));
  assert.ok(!fromIntentio(decodeFit(garminRide())));
});

test('samples: smart recording gaps filled, stops left out, bests treat stops as zero', () => {
  const [act] = cyclingActivities(decodeFit(garminRide({ minutes: 40 })));
  const { samples, curve, track } = samplesFrom(act.records);
  // 40 minutes of clock time minus the 10 minute stop = 30 minutes of riding.
  assert.ok(Math.abs(samples.length - 1800) <= 3, `got ${samples.length}`);
  assert.ok(curve.length > samples.length);
  for (let i = 1; i < samples.length; i++) {
    const gap = samples[i].at - samples[i - 1].at;
    assert.ok(gap === 1000 || gap > 5000, `gap ${gap}`);
  }
  assert.ok(track.length > 100 && Math.abs(track[0][0] - 44.28) < 0.001);
});

test('ride from activity: summary, bests, TSS from the file FTP, outdoor kind', () => {
  const [act] = cyclingActivities(decodeFit(garminRide({ minutes: 30 })));
  const { ride, stream } = rideFromActivity(act, { profile: { ftp: 200, maxHr: 185 }, name: 'Lake Placid loop' });
  assert.equal(ride.id, `garmin-${T0.getTime()}`);
  assert.equal(ride.name, 'Lake Placid loop');
  assert.equal(ride.source, 'garmin');
  assert.equal(ride.indoor, false);
  assert.equal(ride.ftp, 250);
  assert.equal(ride.bests[300], 300);
  assert.ok(ride.bests[60] >= 300);
  assert.ok(ride.summary.tss > 0);
  assert.equal(ride.ascent, 90);
  assert.ok(ride.summary.timeInZones);
  assert.equal(ride.samples, undefined, 'samples stay out of the synced ride');
  const back = unpackSamples(stream);
  assert.equal(back.length, stream.t.length);
  assert.equal(back[0].power, 180);
  assert.equal(back[0].heartRate, 140);
});

test('no power meter: TSS from heart rate', () => {
  const [act] = cyclingActivities(decodeFit(garminRide({ power: false })));
  const { ride } = rideFromActivity(act, { profile: { ftp: 200, lthr: 160 } });
  assert.equal(ride.hasPower, false);
  assert.equal(ride.bests, undefined);
  assert.equal(ride.summary.avgPower, undefined);
  assert.equal(ride.summary.tss, hrTss(ride.summary.duration, 140, 160));
  assert.ok(ride.summary.tssFromHr);
});

test('runs are skipped; triathlon bike legs are kept', () => {
  assert.equal(cyclingActivities(decodeFit(garminRide({ sport: 'running', subSport: 'generic' }))).length, 0);
  const tri = decodeFit(garminRide({
    minutes: 40, extraSessions: [{ timestamp: new Date(T0.getTime() + 7200e3), startTime: new Date(T0.getTime() + 3600e3), sport: 'running', subSport: 'generic', totalElapsedTime: 3600 }],
  }));
  const acts = cyclingActivities(tri);
  assert.equal(acts.length, 1);
  assert.equal(acts[0].start, T0.getTime());
});

test('dedupe: already imported, Intentio rides, double recordings', () => {
  const act = { start: T0.getTime(), end: T0.getTime() + 3600e3 };
  assert.equal(skipReason(act, [{ id: `garmin-${T0.getTime()}`, startedAt: 0 }]), 'already');
  assert.equal(skipReason(act, [{ id: 'ride-1', startedAt: T0.getTime() + 60e3, summary: { duration: 3500 } }]), 'intentio');
  const imported = { id: 'garmin-1', source: 'garmin', startedAt: T0.getTime() + 30e3, endedAt: T0.getTime() + 3550e3 };
  assert.equal(skipReason(act, [{ ...imported, hasPower: true }]), 'better');
  assert.deepEqual(skipReason(act, [{ ...imported, hasPower: false }], { hasPower: true }), { replace: 'garmin-1' });
  assert.equal(skipReason(act, [{ id: 'ride-2', startedAt: T0.getTime() + 4000e3, summary: { duration: 600 } }]), null);
  assert.ok(!overlaps([0, 100], [90, 200]));
});

test('Garmin Connect names from summarizedActivities.json', () => {
  const names = namesFromSummary([{ summarizedActivitiesExport: [{ name: 'Lake Placid Cycling', startTimeGmt: T0.getTime() + 0.4 }, { name: 'Run', beginTimestamp: 5 }] }]);
  assert.equal(nameAt(names, T0.getTime()), 'Lake Placid Cycling');
  assert.equal(nameAt(names, T0.getTime() + 30e3), 'Lake Placid Cycling');
  assert.equal(nameAt(names, T0.getTime() + 300e3), null);
});

test('pack/unpack keeps missing values missing', () => {
  const s = [{ at: 1000, power: 250, heartRate: 150, cadence: 0, speed: 31.25, distance: 12.5, altitude: -3.5 }, { at: 2000 }];
  assert.deepEqual(unpackSamples(packSamples(s)), [
    { at: 1000, power: 250, heartRate: 150, cadence: 0, speed: 31.25, distance: 12.5, altitude: -3.5 },
    { at: 2000, power: undefined, heartRate: undefined, cadence: undefined, speed: undefined, distance: undefined, altitude: undefined },
  ]);
});

test('zip reader: nested zips (stored and deflated) like a Garmin export', async () => {
  const a = garminRide(), b = garminRide({ start: new Date(T0.getTime() + 86400e3) });
  const inner = makeZip({ 'me@example.com_101.fit': a, 'me@example.com_102.fit': b }, true);
  const outer = makeZip({ 'DI_CONNECT/DI-Connect-Uploaded-Files/UploadedFiles_0-_Part1.zip': inner, 'DI_CONNECT/readme.txt': new Uint8Array([104, 105]) }, false);
  const entries = await listZip(new Blob([outer]));
  assert.equal(entries.length, 2);
  const part = await entryBlob(new Blob([outer]), entries[0]);
  const fits = await listZip(part);
  assert.deepEqual(fits.map((e) => e.name), ['me@example.com_101.fit', 'me@example.com_102.fit']);
  const bytes = await entryBytes(part, fits[1]);
  assert.deepEqual(bytes, b);
});

test('imported rides sync in quarterly gists, Intentio rides monthly', () => {
  assert.equal(rideShard({ source: 'garmin', startedAt: Date.UTC(2024, 4, 3) }), 'garmin-2024-Q2');
  assert.equal(rideShard({ startedAt: Date.UTC(2024, 4, 3) }), '2024-05');
});
