// Garmin history import, the pure part: turns decoded FIT activities into
// Intentio rides, decides which ones are new, and packs the second-by-second
// data compactly. The browser side (reading the export zip, saving) is in
// garminimport.js. Unit tested.
import { fromFitTime } from './fitdecode.js?v=1796819012';
import { summarize } from './rides.js?v=1796819012';
import { powerBests } from './progress.js?v=1796819012';
import { CURVE } from './ftpdetect.js?v=1796819012';
import { hrZoneRanges, timeInZones, hrEfficiency, effectiveLthr } from './zones.js?v=1796819012';
import { hrDrift } from './drift.js?v=1796819012';

const SPORT_CYCLING = 2;
// sub_sport values (FIT profile)
const SUB = { 6: 'indoor', 7: 'road', 8: 'mountain', 11: 'track', 13: 'trainer', 19: 'spin', 46: 'gravel', 48: 'cyclocross', 58: 'virtual' };
const INDOOR = new Set([6, 13, 19, 58]);
const EBIKE = new Set([28, 47]); // e-bike fitness / e-bike mountain: motor watts, not yours
const MAX_FILL = 5; // seconds: Garmin "smart recording" gaps we fill; longer gaps are stops
const SEMI = 180 / 2 ** 31;

const KIND_NAME = { indoor: 'Indoor ride', trainer: 'Indoor ride', spin: 'Spin ride', virtual: 'Virtual ride', mountain: 'Mountain bike ride', gravel: 'Gravel ride', cyclocross: 'Cyclocross ride', track: 'Track ride' };

/** Was this file written by Intentio (a ride you exported to Garmin)? */
export const fromIntentio = (fit) => /intentio/i.test(fit.fileId?.productName ?? '')
  || fit.sports.some((s) => /^intentio/i.test(s.name ?? '')) || fit.sessions.some((s) => /^intentio/i.test(s.sportProfileName ?? ''));

/**
 * The cycling activities in a decoded FIT file: one per cycling session, so the
 * bike leg of a triathlon comes out on its own.
 * Returns [{ start, end, subSport, kind, indoor, profileName, session, records }] (times in ms).
 */
export function cyclingActivities(fit) {
  const recs = fit.records.filter((r) => r.timestamp !== undefined);
  let sessions = fit.sessions.filter((s) => s.startTime !== undefined);
  if (!sessions.length && recs.length) {
    // No session message (a cut-short file): use the sport message if it says cycling.
    const sp = fit.sports[0];
    if (sp?.sport !== SPORT_CYCLING) return [];
    sessions = [{ sport: SPORT_CYCLING, subSport: sp.subSport, startTime: recs[0].timestamp, timestamp: recs[recs.length - 1].timestamp, sportProfileName: sp.name }];
  }
  const out = [];
  for (const s of sessions) {
    if (s.sport !== SPORT_CYCLING || EBIKE.has(s.subSport)) continue;
    const from = s.startTime;
    const to = s.elapsed ? from + Math.ceil(s.elapsed) : s.timestamp ?? Infinity;
    const records = recs.filter((r) => r.timestamp >= from && r.timestamp <= to + 1);
    if (records.length < 60) continue; // under a minute of data
    const kind = SUB[s.subSport] ?? 'road';
    out.push({
      start: fromFitTime(from), end: fromFitTime(records[records.length - 1].timestamp),
      subSport: s.subSport, kind, indoor: INDOOR.has(s.subSport),
      profileName: s.sportProfileName ?? fit.sports[0]?.name, session: s, records,
    });
  }
  return out;
}

/**
 * One sample per riding second, like an Intentio ride. Short recording gaps
 * (smart recording) are filled by holding the last values; longer gaps are
 * stops and are left out, as Intentio does when you pause.
 * Also returns `curve`: power with stops as zeros (capped), for fair bests.
 */
export function samplesFrom(records) {
  const recs = [...records].sort((a, b) => a.timestamp - b.timestamp);
  const samples = [], curve = [], track = [];
  const d0 = recs.find((r) => r.distance !== undefined)?.distance ?? 0;
  let prev = null;
  for (const r of recs) {
    if (prev && r.timestamp <= prev.timestamp) continue; // duplicate second
    const s = {
      at: fromFitTime(r.timestamp),
      power: r.power, heartRate: r.heartRate, cadence: r.cadence,
      speed: (r.enhancedSpeed ?? r.speed) !== undefined ? Math.round((r.enhancedSpeed ?? r.speed) * 3.6 * 100) / 100 : undefined,
      distance: r.distance !== undefined ? Math.round((r.distance - d0) * 10) / 10 : undefined,
      altitude: r.enhancedAltitude ?? r.altitude,
    };
    if (prev) {
      const gap = r.timestamp - prev.timestamp;
      if (gap > 1 && gap <= MAX_FILL) {
        const last = samples[samples.length - 1];
        for (let k = 1; k < gap; k++) { samples.push({ ...last, at: last.at + k * 1000 }); curve.push(last.power ?? 0); }
      } else if (gap > MAX_FILL) {
        for (let k = 1; k < Math.min(gap, 3601); k++) curve.push(0);
      }
    }
    samples.push(s);
    curve.push(s.power ?? 0);
    if (r.lat !== undefined && r.lon !== undefined && (!track.length || s.at - track.lastAt >= 5000)) {
      track.push([Math.round(r.lat * SEMI * 1e6) / 1e6, Math.round(r.lon * SEMI * 1e6) / 1e6, s.altitude !== undefined ? Math.round(s.altitude * 10) / 10 : null]);
      track.lastAt = s.at;
    }
    prev = r;
  }
  delete track.lastAt;
  return { samples, curve, track };
}

/** Rough TSS from heart rate when there's no power: hours × (avg HR / LTHR)² × 100. */
export function hrTss(seconds, avgHr, lthr) {
  if (!(avgHr > 0) || !(lthr > 0)) return undefined;
  return Math.round((seconds / 3600) * (avgHr / lthr) ** 2 * 100);
}

/**
 * Build the ride (what syncs: summary, power curve, no samples) and the stream
 * (second-by-second data and GPS track, kept on this device only).
 * opts: { profile, name, user }
 */
export function rideFromActivity(act, { profile = {}, name = null } = {}) {
  const { samples, curve, track } = samplesFrom(act.records);
  const s = act.session;
  const hasPower = samples.some((x) => x.power > 0);
  const hasHr = samples.some((x) => x.heartRate > 0);
  const ftp = Math.round(s.thresholdPower || profile.ftp || 200);
  const summary = summarize(samples, ftp);
  if (!hasPower) {
    Object.assign(summary, { avgPower: undefined, maxPower: undefined, kilojoules: undefined, normalizedPower: undefined });
    summary.kcal = s.calories || undefined;
    summary.tss = s.tss ? Math.round(s.tss) : hrTss(samples.length, summary.avgHeartRate, effectiveLthr(profile));
    summary.tssFromHr = !s.tss && summary.tss !== undefined;
  }
  if (!summary.distanceKm && s.distance) summary.distanceKm = Math.round(s.distance / 100) / 10;
  summary.timeInZones = hasHr && hrZoneRanges(profile) ? timeInZones(samples, profile) : null;
  summary.hrEfficiency = hasPower && hasHr && act.indoor ? hrEfficiency(samples) : null;
  const bests = hasPower ? powerBests(curve.map((power) => ({ power })), CURVE) : undefined;
  const id = `garmin-${act.start}`;
  const ride = {
    id, name: name || act.profileName || KIND_NAME[act.kind] || 'Outdoor ride',
    startedAt: act.start, endedAt: act.end, ftp, source: 'garmin', kind: act.kind, indoor: act.indoor,
    summary, bests, hasPower, hasStream: true,
  };
  if (s.ascent) ride.ascent = Math.round(s.ascent);
  const drift = hasPower && hasHr && samples.length >= 50 * 60 ? hrDrift(samples) : null;
  if (drift) ride.drift = drift;
  if (track.length > 20) ride.hasTrack = true;
  return { ride, stream: { id, ...packSamples(samples), track: track.length > 20 ? track : null } };
}

/** How long a saved ride lasted (ms window), for overlap checks. */
export function rideWindow(r) {
  const end = r.endedAt ?? r.startedAt + (r.summary?.duration ?? 0) * 1000;
  return [r.startedAt, Math.max(end, r.startedAt + 1000)];
}

/** Do two time windows overlap by more than half of the shorter one? */
export function overlaps([a0, a1], [b0, b1]) {
  const o = Math.min(a1, b1) - Math.max(a0, b0);
  return o > 0.5 * Math.min(a1 - a0, b1 - b0);
}

/**
 * Should this activity be imported? existing: rides already saved (light: no samples).
 * Returns null to import it, or a reason to skip:
 *   'already' (imported before), 'intentio' (a ride recorded in Intentio), 'better' (an
 *   overlapping recording with power is already there, e.g. Zwift and your watch),
 *   or { replace: id } when this one has power and the overlapping import doesn't.
 */
export function skipReason(act, existing, { hasPower = true } = {}) {
  const win = [act.start, act.end];
  let replace = null;
  if (existing.some((r) => r.id === `garmin-${act.start}`)) return 'already';
  for (const r of existing) {
    if (!overlaps(win, rideWindow(r))) continue;
    if (r.source !== 'garmin') return 'intentio';
    if (r.hasPower || !hasPower) return 'better';
    replace = r.id; // ours has power, the one saved doesn't: swap it
  }
  return replace ? { replace } : null;
}

/** Names from Garmin's summarizedActivities.json: { [start ms]: name }. */
export function namesFromSummary(json) {
  const out = new Map();
  const walk = (v) => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v.summarizedActivitiesExport)) { walk(v.summarizedActivitiesExport); return; }
    const t = v.startTimeGmt ?? v.beginTimestamp;
    if (typeof t === 'number' && typeof v.name === 'string' && v.name.trim()) out.set(Math.round(t / 1000) * 1000, v.name.trim());
  };
  walk(json);
  return out;
}

/** The Garmin Connect name for an activity starting at `start`, within a minute. */
export function nameAt(names, start) {
  if (!names?.size) return null;
  for (let d = 0; d <= 60000; d += 1000) {
    const n = names.get(start - d) ?? names.get(start + d);
    if (n) return n;
  }
  return null;
}

// ---- Compact stream storage: typed columns instead of thousands of objects ----

/** samples -> { start, t (s offsets), power, hr, cad, speed (km/h ×100), dist (m), alt (m ×2) } */
export function packSamples(samples) {
  const n = samples.length;
  const start = samples[0]?.at ?? 0;
  const col = (T) => new T(n);
  const t = col(Uint32Array), power = col(Uint16Array), hr = col(Uint8Array), cad = col(Uint8Array);
  const speed = col(Uint16Array), dist = col(Float32Array), alt = col(Int16Array);
  const NA16 = 0xffff;
  samples.forEach((s, i) => {
    t[i] = Math.round((s.at - start) / 1000);
    power[i] = s.power === undefined ? NA16 : Math.min(NA16 - 1, Math.round(s.power));
    hr[i] = s.heartRate > 0 ? Math.min(255, s.heartRate) : 0;
    cad[i] = s.cadence === undefined ? 255 : Math.min(254, s.cadence);
    speed[i] = s.speed === undefined ? NA16 : Math.min(NA16 - 1, Math.round(s.speed * 100));
    dist[i] = s.distance === undefined ? NaN : s.distance;
    alt[i] = s.altitude === undefined ? -32768 : Math.max(-32767, Math.min(32767, Math.round(s.altitude * 2)));
  });
  return { start, t, power, hr, cad, speed, dist, alt };
}

export function unpackSamples(p) {
  if (!p?.t) return [];
  const out = new Array(p.t.length);
  for (let i = 0; i < p.t.length; i++) {
    out[i] = {
      at: p.start + p.t[i] * 1000,
      power: p.power[i] === 0xffff ? undefined : p.power[i],
      heartRate: p.hr[i] || undefined,
      cadence: p.cad[i] === 255 ? undefined : p.cad[i],
      speed: p.speed[i] === 0xffff ? undefined : p.speed[i] / 100,
      distance: Number.isNaN(p.dist[i]) ? undefined : Math.round(p.dist[i] * 10) / 10,
      altitude: p.alt[i] === -32768 ? undefined : p.alt[i] / 2,
    };
  }
  return out;
}

/** GPS track [[lat, lon, ele]] -> points for buildCourse (re-ride it indoors). */
export const trackPoints = (track) => track.map(([lat, lon, ele]) => ({ lat, lon, ele }));
