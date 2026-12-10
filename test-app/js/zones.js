// Heart rate zones, time in zone, and HR-based ride stats. Pure code.
//
// Zones use bike lactate threshold heart rate (LTHR), Joe Friel's cycling
// zones collapsed to five. Without an LTHR we estimate it as 88% of max HR.

export const DEFAULT_PROFILE = { ftp: 200, lthr: null, maxHr: null, restHr: null, units: 'mi', weight: null, audio: true };

export const HR_ZONES = [
  { zone: 1, name: 'Recovery', upTo: 0.81 },
  { zone: 2, name: 'Endurance', upTo: 0.9 },
  { zone: 3, name: 'Tempo', upTo: 0.94 },
  { zone: 4, name: 'Threshold', upTo: 1.0 },
  { zone: 5, name: 'VO2 max+', upTo: Infinity },
];

export function effectiveLthr(profile) {
  if (profile.lthr) return profile.lthr;
  if (profile.maxHr) return Math.round(profile.maxHr * 0.88);
  return null;
}

// [{ zone, name, low, high }] in bpm (high exclusive; zone 5 has high = null)
export function hrZoneRanges(profile) {
  const lthr = effectiveLthr(profile);
  if (!lthr) return null;
  let low = 0;
  return HR_ZONES.map((z) => {
    const high = z.upTo === Infinity ? null : Math.round(lthr * z.upTo);
    const r = { zone: z.zone, name: z.name, low, high };
    low = high;
    return r;
  });
}

export function hrZone(hr, profile) {
  const ranges = hrZoneRanges(profile);
  if (!ranges || !(hr > 0)) return null;
  return ranges.find((r) => r.high === null || hr < r.high).zone;
}

// Seconds in each zone (samples are 1 per second).
export function timeInZones(samples, profile) {
  const out = [0, 0, 0, 0, 0];
  for (const s of samples) {
    const z = hrZone(s.heartRate, profile);
    if (z) out[z - 1] += 1;
  }
  return out;
}

// Efficiency factor (avg power / avg HR) and aerobic decoupling (EF drop from
// first to second half). Skips the first 10 minutes as warm-up, like Iron.
export function hrEfficiency(samples, { skip = 600, minSeconds = 1200 } = {}) {
  const s = samples.slice(skip).filter((x) => x.heartRate > 0 && x.power > 0);
  if (s.length < minSeconds) return null;
  const ef = (part) => {
    const p = part.reduce((a, x) => a + x.power, 0) / part.length;
    const h = part.reduce((a, x) => a + x.heartRate, 0) / part.length;
    return p / h;
  };
  const half = Math.floor(s.length / 2);
  const first = ef(s.slice(0, half)), second = ef(s.slice(half));
  return {
    ef: Math.round(ef(s) * 100) / 100,
    decoupling: Math.round(((first - second) / first) * 1000) / 10, // %
  };
}

// ---- HR-target intervals ----
// Starting power guess (fraction of FTP) for each HR zone.
export const HR_ZONE_POWER_GUESS = { 1: 0.5, 2: 0.65, 3: 0.78, 4: 0.88, 5: 0.95 };

// Nudges ERG power to keep heart rate inside a zone. HR lags power by a
// minute or more, so it only acts every `every` seconds and in small steps.
export class HrTargetController {
  constructor({ low, high, startWatts, every = 20, step = 5, min = 50, max = 600 }) {
    Object.assign(this, { low, high, watts: startWatts, every, step, min, max });
    this.sinceChange = 0;
  }

  update(hr, dt = 1) {
    this.sinceChange += dt;
    if (!(hr > 0) || this.sinceChange < this.every) return this.watts;
    const mid = this.high === null ? this.low + 5 : (this.low + this.high) / 2;
    let delta = 0;
    if (hr < this.low) delta = this.step * (this.low - hr > 8 ? 2 : 1);
    else if (this.high !== null && hr >= this.high) delta = -this.step * (hr - this.high > 5 ? 2 : 1);
    else if (Math.abs(hr - mid) > 3) delta = hr < mid ? 2 : -2; // drift toward the middle
    if (delta) {
      this.watts = Math.min(this.max, Math.max(this.min, this.watts + delta));
      this.sinceChange = 0;
    }
    return this.watts;
  }
}

// Compare the average EF of the most recent rides to the ones before them.
// rides: [{ at, ef }]. Needs at least 4 rides.
export function efTrend(rides, span = 3) {
  const sorted = [...rides].sort((a, b) => a.at - b.at);
  if (sorted.length < 4) return null;
  const n = Math.min(span, Math.floor(sorted.length / 2));
  const avg = (a) => a.reduce((x, r) => x + r.ef, 0) / a.length;
  const after = avg(sorted.slice(-n));
  const before = avg(sorted.slice(-2 * n, -n));
  return { before, after, pct: Math.round(((after - before) / before) * 1000) / 10, count: 2 * n };
}

/**
 * How hard you're working right now, 1 (easy) to 5 (all out), for the World rider's
 * look: heart-rate zone if we know it, else power as a share of FTP.
 */
export function effortZone(profile, { heartRate, power } = {}) {
  const z = hrZone(heartRate, profile);
  if (z) return Math.max(1, Math.min(5, typeof z === 'object' ? z.zone : z));
  if (!(power > 0) || !(profile?.ftp > 0)) return 1;
  const f = power / profile.ftp;
  return f < 0.6 ? 1 : f < 0.8 ? 2 : f < 0.95 ? 3 : f < 1.1 ? 4 : 5;
}
