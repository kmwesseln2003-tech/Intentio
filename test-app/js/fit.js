// Minimal FIT activity file encoder: just what Garmin Connect, Strava and
// others need for an indoor ride (file_id, events, 1 Hz records, laps,
// session, activity). Pure code, unit tested against Garmin's FIT SDK.

const FIT_EPOCH_MS = Date.UTC(1989, 11, 31, 0, 0, 0);
export const fitTime = (ms) => Math.round((ms - FIT_EPOCH_MS) / 1000);

// Base types: [id, size, invalid value]
const T = {
  enum: [0x00, 1, 0xff],
  uint8: [0x02, 1, 0xff],
  uint16: [0x84, 2, 0xffff],
  uint32: [0x86, 4, 0xffffffff],
  uint32z: [0x8c, 4, 0],
  sint32: [0x85, 4, 0x7fffffff],
  string16: [0x07, 16, 0],
  string48: [0x07, 48, 0],
};

const CRC_TABLE = [
  0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401,
  0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400,
];
export function crc16(bytes, crc = 0) {
  for (const b of bytes) {
    let tmp = CRC_TABLE[crc & 0xf];
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[b & 0xf];
    tmp = CRC_TABLE[crc & 0xf];
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[(b >> 4) & 0xf];
  }
  return crc;
}

// Global message numbers and the fields we write: [fieldNum, type, key]
const MESGS = {
  file_id: [0, [[0, 'enum', 'type'], [1, 'uint16', 'manufacturer'], [2, 'uint16', 'product'], [3, 'uint32z', 'serial'], [4, 'uint32', 'timeCreated'], [8, 'string16', 'productName']]],
  device_info: [23, [[253, 'uint32', 'timestamp'], [0, 'uint8', 'deviceIndex'], [2, 'uint16', 'manufacturer'], [4, 'uint16', 'product'], [5, 'uint16', 'softwareVersion'], [27, 'string16', 'productName']]],
  workout: [26, [[4, 'enum', 'sport'], [11, 'enum', 'subSport'], [8, 'string48', 'name']]],
  // The activity profile name: what Garmin devices write when you rename a profile,
  // and what Garmin Connect can use for the activity's name.
  sport: [12, [[0, 'enum', 'sport'], [1, 'enum', 'subSport'], [3, 'string48', 'name']]],
  event: [21, [[253, 'uint32', 'timestamp'], [0, 'enum', 'event'], [1, 'enum', 'eventType']]],
  record: [20, [[253, 'uint32', 'timestamp'], [0, 'sint32', 'lat'], [1, 'sint32', 'lon'], [7, 'uint16', 'power'], [4, 'uint8', 'cadence'], [3, 'uint8', 'heartRate'], [6, 'uint16', 'speed'], [5, 'uint32', 'distance'], [2, 'uint16', 'altitude']]],
  // Rider settings, so Garmin can work out zones / Training Effect the way it would for its own devices.
  user_profile: [3, [[4, 'uint16', 'weight']]],
  zones_target: [7, [[1, 'uint8', 'maxHeartRate'], [2, 'uint8', 'thresholdHeartRate'], [3, 'uint16', 'ftp'], [5, 'enum', 'hrCalcType'], [7, 'enum', 'pwrCalcType']]],
  lap: [19, [[253, 'uint32', 'timestamp'], [254, 'uint16', 'index'], [0, 'enum', 'event'], [1, 'enum', 'eventType'], [2, 'uint32', 'startTime'],
    [7, 'uint32', 'elapsed'], [8, 'uint32', 'timer'], [9, 'uint32', 'distance'], [25, 'enum', 'sport'], [39, 'enum', 'subSport'],
    [19, 'uint16', 'avgPower'], [20, 'uint16', 'maxPower'], [15, 'uint8', 'avgHeartRate'], [16, 'uint8', 'maxHeartRate'], [17, 'uint8', 'avgCadence'], [18, 'uint8', 'maxCadence'],
    [11, 'uint16', 'calories'], [13, 'uint16', 'avgSpeed'], [14, 'uint16', 'maxSpeed'], [21, 'uint16', 'ascent'], [22, 'uint16', 'descent'],
    [33, 'uint16', 'np'], [41, 'uint32', 'work'], [43, 'uint16', 'maxAlt'], [62, 'uint16', 'minAlt'], [52, 'uint32', 'moving']]],
  session: [18, [[253, 'uint32', 'timestamp'], [254, 'uint16', 'index'], [0, 'enum', 'event'], [1, 'enum', 'eventType'], [2, 'uint32', 'startTime'],
    [7, 'uint32', 'elapsed'], [8, 'uint32', 'timer'], [9, 'uint32', 'distance'], [5, 'enum', 'sport'], [6, 'enum', 'subSport'],
    [25, 'uint16', 'firstLapIndex'], [26, 'uint16', 'numLaps'], [22, 'uint16', 'totalAscent'],
    [20, 'uint16', 'avgPower'], [21, 'uint16', 'maxPower'], [16, 'uint8', 'avgHeartRate'], [17, 'uint8', 'maxHeartRate'], [18, 'uint8', 'avgCadence'], [19, 'uint8', 'maxCadence'],
    [110, 'string48', 'sportProfileName'],
    [11, 'uint16', 'calories'], [14, 'uint16', 'avgSpeed'], [15, 'uint16', 'maxSpeed'], [23, 'uint16', 'descent'],
    [34, 'uint16', 'np'], [35, 'uint16', 'tss'], [36, 'uint16', 'if'], [45, 'uint16', 'thresholdPower'], [48, 'uint32', 'work'],
    [50, 'uint16', 'maxAlt'], [71, 'uint16', 'minAlt'], [59, 'uint32', 'moving']]],
  activity: [34, [[253, 'uint32', 'timestamp'], [0, 'uint32', 'timer'], [1, 'uint16', 'numSessions'], [2, 'enum', 'type'], [3, 'enum', 'event'], [4, 'enum', 'eventType'], [5, 'uint32', 'localTimestamp']]],
};

const EVENT = { timer: 0, session: 8, lap: 9, activity: 26 };
const EVENT_TYPE = { start: 0, stop: 1, stopAll: 4 };
const SPORT_CYCLING = 2;
const SUB_SPORT_VIRTUAL = 58; // "Virtual Ride" in Garmin Connect and Strava, like Zwift

class Writer {
  constructor() { this.bytes = []; this.locals = new Map(); }
  u8(v) { this.bytes.push(v & 0xff); }
  u16(v) { this.u8(v); this.u8(v >> 8); }
  u32(v) { this.u16(v & 0xffff); this.u16((v >>> 16) & 0xffff); }
  value(type, v) {
    const [, size, invalid] = T[type];
    if (type.startsWith('string')) {
      // UTF-8, cut to fit with room for the terminating zero, zero-padded.
      let bytes = new TextEncoder().encode(v ?? '');
      while (bytes.length > size - 1) bytes = new TextEncoder().encode(new TextDecoder().decode(bytes.slice(0, bytes.length - 1)).replace(/\uFFFD$/, ''));
      for (let i = 0; i < size; i++) this.u8(bytes[i] ?? 0);
      return;
    }
    if (type === 'sint32') {
      const n = v === undefined || v === null || Number.isNaN(v) ? invalid : Math.round(v);
      this.u32(n >>> 0);
      return;
    }
    const n = v === undefined || v === null || Number.isNaN(v) ? invalid : Math.max(0, Math.min(invalid - (invalid ? 1 : 0) || 0xffffffff, Math.round(v)));
    if (size === 1) this.u8(n); else if (size === 2) this.u16(n); else this.u32(n);
  }
  mesg(name, values) {
    const [global, fields] = MESGS[name];
    if (!this.locals.has(name)) {
      const local = this.locals.size;
      this.locals.set(name, local);
      this.u8(0x40 | local); this.u8(0); this.u8(0); this.u16(global); this.u8(fields.length);
      for (const [num, type] of fields) { this.u8(num); this.u8(T[type][1]); this.u8(T[type][0]); }
    }
    this.u8(this.locals.get(name));
    for (const [, type, key] of fields) this.value(type, values[key]);
  }
}

const KCAL_PER_KJ = 1 / (0.24 * 4.184); // same rule as the app (workouts.js kcalFromKj)
const alt = (m) => (m === undefined ? undefined : (m + 500) * 5);

// Summary numbers for a lap or the whole ride, in FIT units.
function stats(samples, prevSample) {
  const pick = (k) => samples.map((s) => s[k]).filter((v) => v !== undefined && v !== null);
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : undefined);
  const max = (a) => (a.length ? Math.max(...a) : undefined);
  const min = (a) => (a.length ? Math.min(...a) : undefined);
  const power = pick('power'), hr = pick('heartRate').filter((v) => v > 0), cad = pick('cadence');
  const speed = pick('speed'), alts = pick('altitude');
  const joules = power.reduce((a, p) => a + Math.max(0, p), 0); // one sample a second
  let ascent = 0, descent = 0;
  for (let i = 1; i < alts.length; i++) { const d = alts[i] - alts[i - 1]; if (d > 0) ascent += d; else descent -= d; }
  const d0 = prevSample?.distance ?? 0, d1 = samples[samples.length - 1]?.distance;
  return {
    avgPower: avg(power), maxPower: max(power),
    avgHeartRate: avg(hr), maxHeartRate: max(hr),
    avgCadence: avg(cad.filter((v) => v > 0)), maxCadence: max(cad),
    np: normalizedPower(power),
    work: power.length ? joules : undefined,
    calories: power.length ? (joules / 1000) * KCAL_PER_KJ : undefined,
    // Average speed is distance over moving time, as Garmin does.
    avgSpeed: d1 !== undefined && samples.length ? ((d1 - d0) / samples.length) * 1000 : (speed.length ? (avg(speed) / 3.6) * 1000 : undefined),
    maxSpeed: speed.length ? (max(speed) / 3.6) * 1000 : undefined,
    moving: samples.filter((s) => (s.speed ?? 0) > 1 || (s.power ?? 0) > 0).length * 1000,
    ascent: alts.length ? ascent : undefined, descent: alts.length ? descent : undefined,
    maxAlt: alt(max(alts)), minAlt: alt(min(alts)),
  };
}

function normalizedPower(powers) {
  if (powers.length < 30) return undefined;
  let sum = 0, acc = 0, k = 0;
  for (let i = 0; i < powers.length; i++) {
    sum += powers[i];
    if (i >= 30) sum -= powers[i - 30];
    if (i >= 29) { acc += (sum / 30) ** 4; k++; }
  }
  return (acc / k) ** 0.25;
}

// ride: { startedAt (ms), samples: [{ at (ms), power, cadence, heartRate, speed (km/h), distance (m) }],
//         laps: [{ startIndex, endIndex }] (indexes into samples; optional) }
// "Intentio - Sweet spot 3×10": the name written into the file for Garmin Connect / Strava.
export const fitTitle = (ride) => (ride.name ? `Intentio - ${ride.name}` : 'Intentio');

// opts.positionAt(distanceM) -> { lat, lon } | null: GPS for course rides, so Garmin draws the map.
// opts.profile: { weight (kg), maxHr, lthr } for Garmin's zones and Training Effect.
const SEMI = 2 ** 31 / 180; // degrees -> FIT semicircles

export function encodeFit(ride, { positionAt = null, profile = {} } = {}) {
  const s = ride.samples;
  if (!s.length) throw new Error('Ride has no data');
  const w = new Writer();
  const start = fitTime(ride.startedAt);
  const end = fitTime(s[s.length - 1].at);
  const timer = s.length; // one sample per riding second

  w.mesg('file_id', { type: 4, manufacturer: 255, product: 0, serial: (ride.startedAt / 1000) >>> 0, timeCreated: start, productName: 'Intentio' });
  w.mesg('device_info', { timestamp: start, deviceIndex: 0, manufacturer: 255, product: 0, softwareVersion: 100, productName: 'Intentio' });
  if (profile.weight) w.mesg('user_profile', { weight: profile.weight * 10 });
  const ftp = ride.ftp || profile.ftp;
  w.mesg('zones_target', { maxHeartRate: profile.maxHr, thresholdHeartRate: profile.lthr, ftp, hrCalcType: profile.maxHr ? 1 : undefined, pwrCalcType: ftp ? 1 : undefined });
  const title = fitTitle(ride);
  w.mesg('sport', { sport: SPORT_CYCLING, subSport: SUB_SPORT_VIRTUAL, name: title });
  if (ride.name) w.mesg('workout', { sport: SPORT_CYCLING, subSport: SUB_SPORT_VIRTUAL, name: title });
  w.mesg('event', { timestamp: start, event: EVENT.timer, eventType: EVENT_TYPE.start });
  let prevAt = null;
  for (const r of s) {
    // A pause (no samples for a while): timer stop/start events, so Garmin and Strava
    // count it as stopped time rather than riding at zero watts.
    if (prevAt !== null && r.at - prevAt > 2500) {
      w.mesg('event', { timestamp: fitTime(prevAt), event: EVENT.timer, eventType: EVENT_TYPE.stopAll });
      w.mesg('event', { timestamp: fitTime(r.at) - 1, event: EVENT.timer, eventType: EVENT_TYPE.start });
    }
    prevAt = r.at;
    const pos = positionAt && r.distance !== undefined ? positionAt(r.distance) : null;
    w.mesg('record', {
      timestamp: fitTime(r.at),
      lat: pos ? pos.lat * SEMI : undefined, lon: pos ? pos.lon * SEMI : undefined,
      power: r.power, cadence: r.cadence, heartRate: r.heartRate > 0 ? r.heartRate : undefined,
      speed: r.speed === undefined ? undefined : (r.speed / 3.6) * 1000,
      distance: r.distance === undefined ? undefined : r.distance * 100,
      altitude: r.altitude === undefined ? undefined : (r.altitude + 500) * 5,
    });
  }
  w.mesg('event', { timestamp: end, event: EVENT.timer, eventType: EVENT_TYPE.stopAll });

  const laps = ride.laps?.length ? ride.laps : [{ startIndex: 0, endIndex: s.length - 1 }];
  laps.forEach((lap, index) => {
    const part = s.slice(lap.startIndex, lap.endIndex + 1);
    if (!part.length) return;
    const first = part[0], last = part[part.length - 1];
    const prevDist = lap.startIndex > 0 ? s[lap.startIndex - 1].distance ?? 0 : 0;
    w.mesg('lap', {
      timestamp: fitTime(last.at), index, event: EVENT.lap, eventType: EVENT_TYPE.stop,
      startTime: fitTime(first.at) - 1,
      elapsed: (last.at - first.at + 1000), timer: part.length * 1000,
      distance: last.distance === undefined ? undefined : (last.distance - prevDist) * 100,
      sport: SPORT_CYCLING, subSport: SUB_SPORT_VIRTUAL, ...stats(part, s[lap.startIndex - 1]),
    });
  });

  const lastDist = s[s.length - 1].distance;
  const all = stats(s);
  const IF = all.np && ftp ? all.np / ftp : null;
  w.mesg('session', {
    timestamp: end, index: 0, event: EVENT.session, eventType: EVENT_TYPE.stop, startTime: start,
    elapsed: (end - start) * 1000, timer: timer * 1000,
    distance: lastDist === undefined ? undefined : lastDist * 100,
    sport: SPORT_CYCLING, subSport: SUB_SPORT_VIRTUAL, firstLapIndex: 0, numLaps: laps.length, ...all,
    totalAscent: ride.ascent ?? all.ascent, sportProfileName: title,
    thresholdPower: ftp, if: IF ? IF * 1000 : undefined,
    tss: IF ? ((timer * all.np * IF) / (ftp * 3600)) * 100 * 10 : undefined,
  });
  const tzOffset = -new Date(ride.startedAt).getTimezoneOffset() * 60;
  w.mesg('activity', {
    timestamp: end, timer: timer * 1000, numSessions: 1, type: 0,
    event: EVENT.activity, eventType: EVENT_TYPE.stop, localTimestamp: end + tzOffset,
  });

  const data = Uint8Array.from(w.bytes);
  const header = new Uint8Array(14);
  const hv = new DataView(header.buffer);
  hv.setUint8(0, 14); hv.setUint8(1, 0x20); hv.setUint16(2, 2132, true); hv.setUint32(4, data.length, true);
  header.set([0x2e, 0x46, 0x49, 0x54], 8); // ".FIT"
  hv.setUint16(12, crc16(header.subarray(0, 12)), true);

  const out = new Uint8Array(14 + data.length + 2);
  out.set(header, 0); out.set(data, 14);
  const crc = crc16(out.subarray(0, 14 + data.length));
  out[out.length - 2] = crc & 0xff; out[out.length - 1] = crc >> 8;
  return out;
}
