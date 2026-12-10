// Pure parsers for Bluetooth GATT characteristic values.
// Each takes a DataView and returns a plain object. No browser APIs here,
// so they can be unit tested in Node.

// Heart Rate Measurement (0x2A37)
export function parseHeartRate(view) {
  const flags = view.getUint8(0);
  const is16Bit = flags & 0x01;
  const bpm = is16Bit ? view.getUint16(1, true) : view.getUint8(1);
  return { heartRate: bpm };
}

// FTMS Indoor Bike Data (0x2AD2)
export function parseIndoorBikeData(view) {
  const flags = view.getUint16(0, true);
  let o = 2;
  const out = {};
  // Bit 0 is "More Data": when 0, instantaneous speed IS present.
  if ((flags & 0x0001) === 0) { out.speed = view.getUint16(o, true) / 100; o += 2; } // km/h
  if (flags & 0x0002) o += 2; // average speed
  if (flags & 0x0004) { out.cadence = view.getUint16(o, true) / 2; o += 2; } // rpm
  if (flags & 0x0008) o += 2; // average cadence
  if (flags & 0x0010) o += 3; // total distance
  if (flags & 0x0020) o += 2; // resistance level
  if (flags & 0x0040) { out.power = view.getInt16(o, true); o += 2; } // watts
  if (flags & 0x0080) o += 2; // average power
  if (flags & 0x0100) o += 5; // expended energy
  if (flags & 0x0200) { out.heartRate = view.getUint8(o); o += 1; }
  return out;
}

// Cycling Power Measurement (0x2A63). Returns raw cumulative counters;
// use RevolutionTracker to turn them into cadence / speed.
export function parseCyclingPower(view) {
  const flags = view.getUint16(0, true);
  let o = 2;
  const out = { power: view.getInt16(o, true) };
  o += 2;
  if (flags & 0x0001) o += 1; // pedal power balance
  if (flags & 0x0004) o += 2; // accumulated torque
  if (flags & 0x0010) {
    out.wheelRevs = view.getUint32(o, true);
    out.wheelTime = view.getUint16(o + 4, true); // 1/2048 s
    o += 6;
  }
  if (flags & 0x0020) {
    out.crankRevs = view.getUint16(o, true);
    out.crankTime = view.getUint16(o + 2, true); // 1/1024 s
    o += 4;
  }
  return out;
}

// Turns cumulative revolution counters + event times into a rate,
// handling counter rollover and "no new events" (coasting).
export class RevolutionTracker {
  constructor({ revMax, timeMax = 65536, timeUnit, staleMs = 3000 }) {
    Object.assign(this, { revMax, timeMax, timeUnit, staleMs });
    this.last = null;
    this.lastChangeAt = 0;
    this.rate = 0; // revolutions per minute
  }
  update(revs, time, now = Date.now()) {
    if (this.last) {
      const dRevs = (revs - this.last.revs + this.revMax) % this.revMax;
      const dTime = (time - this.last.time + this.timeMax) % this.timeMax;
      if (dRevs > 0 && dTime > 0) {
        this.rate = (dRevs / (dTime / this.timeUnit)) * 60;
        this.lastChangeAt = now;
      } else if (now - this.lastChangeAt > this.staleMs) {
        this.rate = 0;
      }
    } else {
      this.lastChangeAt = now;
    }
    this.last = { revs, time };
    return this.rate;
  }
}

export const WHEEL_CIRCUMFERENCE_M = 2.105; // 700x25c

export function wheelRpmToKmh(rpm, circumference = WHEEL_CIRCUMFERENCE_M) {
  return (rpm * circumference * 60) / 1000;
}

// Power arrives as instantaneous readings, one to four a second depending on the
// trainer. A ride records one sample a second; taking whatever single reading
// came last would skip the others (and a reading late in the second counts for
// the whole of it). PowerLog keeps a few seconds of readings and gives the
// time-weighted mean over the last `windowMs`: each reading holds until the
// next one, the way power meters and head units average.
export class PowerLog {
  constructor({ keepMs = 5000, staleMs = 3000 } = {}) {
    Object.assign(this, { keepMs, staleMs });
    this.log = []; // [{ at, power }], oldest first
  }
  add(power, at = Date.now()) {
    this.log.push({ at, power });
    while (this.log.length > 2 && at - this.log[1].at > this.keepMs) this.log.shift();
  }
  clear() { this.log = []; }
  mean(now = Date.now(), windowMs = 1000) {
    const n = this.log.length;
    if (!n) return undefined;
    const last = this.log[n - 1];
    // Nothing new for a while (dropout): keep showing the last reading, as before.
    if (now - last.at > this.staleMs) return last.power;
    const from = now - windowMs;
    let sum = 0, span = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.max(from, this.log[i].at);
      const b = i + 1 < n ? Math.min(now, this.log[i + 1].at) : now;
      if (b > a) { sum += this.log[i].power * (b - a); span += b - a; }
    }
    return span > 0 ? sum / span : last.power;
  }
}

// Drop readings no real rider makes: negative watts (some trainers report a
// little when you back-pedal or coast) count as 0, and Bluetooth glitches far
// beyond any human output are ignored. Returns the clean value or undefined.
export function cleanPower(p, max = 3000) {
  if (!Number.isFinite(p) || p > max) return undefined;
  return Math.max(0, p);
}
export function cleanCadence(c, max = 250) {
  if (!Number.isFinite(c) || c > max) return undefined;
  return Math.max(0, c);
}
