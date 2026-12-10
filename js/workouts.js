// Workout definitions, .zwo import and the timing engine. Pure code, no
// browser APIs, so it can be unit tested in Node.
//
// A workout, once loaded, is a flat list of intervals:
//   { duration: seconds, from: fraction of FTP, to: fraction of FTP, label }
// Steady intervals have from === to; ramps differ. A free ride interval has
// from = to = null, which turns ERG off for that interval.
//
// Intentio's own JSON format (easy to write by hand):
// {
//   "name": "Sweet spot 3x10",
//   "description": "optional",
//   "steps": [
//     { "minutes": 10, "from": 45, "to": 75, "label": "Warm up" },  // ramp, % FTP
//     { "repeat": 3, "steps": [
//         { "minutes": 10, "power": 90 },
//         { "minutes": 5, "power": 55, "label": "Recover" } ] },
//     { "seconds": 30, "free": true },                                // ERG off
//     { "minutes": 30, "hrZone": 2 }                                  // hold heart rate in zone 2
//   ]
// }

import { hrZoneRanges, HrTargetController, HR_ZONE_POWER_GUESS, HR_ZONES } from './zones.js?v=1796907567';

const pct = (v) => (v > 3 ? v / 100 : v); // accept 90 or 0.9

export function fromJson(obj) {
  const out = [];
  const walk = (steps) => {
    for (const s of steps) {
      if (s.repeat) { for (let i = 0; i < s.repeat; i++) walk(s.steps); continue; }
      const duration = (s.seconds ?? 0) + (s.minutes ?? 0) * 60 + (s.duration ?? 0);
      if (!(duration > 0)) throw new Error('Every step needs a length (minutes or seconds)');
      if (s.free) { out.push({ duration, from: null, to: null, label: s.label ?? 'Free ride' }); continue; }
      if (s.hrZone !== undefined) {
        const z = Math.round(Number(s.hrZone));
        if (!(z >= 1 && z <= 5)) throw new Error('Heart rate zone must be 1 to 5');
        const g = HR_ZONE_POWER_GUESS[z];
        out.push({ duration, from: g, to: g, hrZone: z, label: s.label ?? `HR zone ${z} (${HR_ZONES[z - 1].name})` });
        continue;
      }
      const from = pct(s.power ?? s.from);
      const to = pct(s.power ?? s.to ?? s.from);
      if (!(from >= 0) || !(to >= 0)) throw new Error('Every step needs a power (% of FTP)');
      const iv = { duration, from, to, label: s.label ?? defaultLabel(from, to) };
      if (s.hrCap) iv.hrCap = Number(s.hrCap); // % of max HR: ease power off if HR goes above
      out.push(iv);
    }
  };
  walk(obj.steps ?? []);
  if (!out.length) throw new Error('Workout has no steps');
  const w = { name: obj.name ?? 'Workout', description: obj.description ?? '', intervals: out };
  if (obj.test) w.test = obj.test;
  if (obj.race) w.race = { distance: Number(obj.race.distance) };
  if (obj.source) w.source = obj.source;
  return w;
}

function defaultLabel(from, to) {
  if (from !== to) return to > from ? 'Ramp up' : 'Ramp down';
  if (from < 0.6) return 'Recovery';
  if (from < 0.76) return 'Endurance';
  if (from < 0.88) return 'Tempo';
  if (from < 0.95) return 'Sweet spot';
  if (from < 1.06) return 'Threshold';
  if (from < 1.21) return 'VO2 max';
  return 'Anaerobic';
}

// ---- Zwift .zwo import ----

function attrs(text) {
  const a = {};
  for (const m of text.matchAll(/([A-Za-z_]+)\s*=\s*"([^"]*)"/g)) a[m[1].toLowerCase()] = m[2];
  return a;
}
const num = (v) => (v === undefined ? undefined : Number(v));

const decode = (t) => t
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&amp;/g, '&').trim();

export function fromZwo(xml) {
  const name = decode(xml.match(/<name>([\s\S]*?)<\/name>/i)?.[1] ?? '') || 'Imported workout';
  const description = decode(xml.match(/<description>([\s\S]*?)<\/description>/i)?.[1] ?? '');
  const body = xml.match(/<workout>([\s\S]*?)<\/workout>/i)?.[1];
  if (!body) throw new Error('No <workout> section found in this file');

  const out = [];
  const tagRe = /<(Warmup|Cooldown|SteadyState|Ramp|IntervalsT|FreeRide|MaxEffort|SolidState)\b([^>]*)>/gi;
  for (const m of body.matchAll(tagRe)) {
    const tag = m[1].toLowerCase();
    const a = attrs(m[2]);
    const duration = num(a.duration);
    switch (tag) {
      case 'warmup':
      case 'cooldown':
      case 'ramp': {
        const lo = num(a.powerlow ?? a.power), hi = num(a.powerhigh ?? a.power);
        const label = tag === 'warmup' ? 'Warm up' : tag === 'cooldown' ? 'Cool down' : (hi >= lo ? 'Ramp up' : 'Ramp down');
        out.push({ duration, from: lo, to: hi, label });
        break;
      }
      case 'steadystate':
      case 'solidstate': {
        const p = num(a.power ?? a.powerlow);
        out.push({ duration, from: p, to: p, label: defaultLabel(p, p) });
        break;
      }
      case 'intervalst': {
        const reps = num(a.repeat) || 1;
        const on = num(a.onpower ?? a.poweronhigh ?? a.poweronlow);
        const off = num(a.offpower ?? a.poweroffhigh ?? a.powerofflow);
        for (let i = 0; i < reps; i++) {
          out.push({ duration: num(a.onduration), from: on, to: on, label: `Interval ${i + 1}/${reps}` });
          out.push({ duration: num(a.offduration), from: off, to: off, label: `Recover ${i + 1}/${reps}` });
        }
        break;
      }
      case 'freeride':
      case 'maxeffort':
        out.push({ duration, from: null, to: null, label: tag === 'maxeffort' ? 'Max effort' : 'Free ride' });
        break;
    }
  }
  const intervals = out.filter((i) => i.duration > 0);
  if (!intervals.length) throw new Error('No intervals found in this .zwo file');
  return { name, description, intervals };
}

export function parseWorkoutFile(filename, text) {
  if (/\.zwo$/i.test(filename) || /<workout_file/i.test(text)) return fromZwo(text);
  return fromJson(JSON.parse(text));
}

// ---- Engine ----

export function totalDuration(workout) {
  return workout.intervals.reduce((s, i) => s + i.duration, 0);
}

// Where are we at `elapsed` seconds into the workout?
export function positionAt(workout, elapsed) {
  let start = 0;
  for (let index = 0; index < workout.intervals.length; index++) {
    const iv = workout.intervals[index];
    if (elapsed < start + iv.duration) {
      const into = elapsed - start;
      const fraction = iv.from === null ? null : iv.from + (iv.to - iv.from) * (into / iv.duration);
      return { index, interval: iv, start, into, remaining: iv.duration - into, fraction, done: false };
    }
    start += iv.duration;
  }
  return { index: workout.intervals.length, interval: null, start, into: 0, remaining: 0, fraction: null, done: true };
}

export function targetWatts(fraction, ftp, intensity = 1) {
  return fraction === null ? null : Math.round(fraction * ftp * intensity);
}

// Runs a workout against a clock. Call tick(seconds, reading) regularly; it
// does nothing while paused. Records one sample per tick for saving the ride.
//
// Smarter ERG lives here too:
// - HR intervals: a controller nudges power to keep heart rate in the zone.
// - Resume ramp: after a pause, power comes back over RAMP_SECONDS, from 60%.
// - Low cadence: if cadence drops below LOW_CADENCE for 3 s (the ERG "spiral"),
//   the target halves until you spin back above RECOVER_CADENCE, then ramps back.
export const RAMP_SECONDS = 15;
export const LOW_CADENCE = 50;
export const RECOVER_CADENCE = 70;

// Rides are stored as exactly one sample per second ridden, whatever the timer
// does. On a busy iPad the 1 s timer can fire late (1.3 s, or much later while
// the screen is off), so a late tick adds the missing seconds, each with the
// latest reading and timestamps 1 s apart. Without this, .fit files showed
// fewer seconds than really ridden (Garmin) next to gaps (Strava).
// make(f) gives the per-sample fields, f = how far through dt (0..1].
export const MAX_FILL_S = 60; // longer gaps (laptop asleep) aren't filled
export function pushSamples(run, dt, reading, make) {
  run.sampleClock = (run.sampleClock ?? 0) + Math.min(Math.max(dt, 0), MAX_FILL_S);
  const n = Math.floor(run.sampleClock + 1e-6);
  run.sampleClock -= n;
  for (let k = 0; k < n; k++) {
    const sample = { ...make((k + 1) / n), ...reading };
    if (reading.at !== undefined) sample.at = reading.at - (n - 1 - k) * 1000;
    run.samples.push(sample);
  }
}

export class WorkoutRun {
  constructor(workout, { ftp, profile = {} }) {
    this.workout = workout;
    this.ftp = ftp;
    this.profile = profile;
    this.intensity = 1;
    this.elapsed = 0;
    this.paused = false;
    this.samples = [];
    this.total = totalDuration(workout);
    this.rampLeft = 0;
    this.lowCadenceFor = 0;
    this.recoverFor = 0;
    this.lowCadence = false;
    this.hr = null; // { index, controller }
    // HR cap ("lactate control" without a lactate meter): power eases off while
    // HR sits above the step's cap, and creeps back when it drops below.
    this.capFactor = 1;
    this.overFor = 0;
    this.underFor = 0;
    const p = profile;
    this.maxHr = p.maxHr ?? (p.lthr ? Math.round(p.lthr / 0.88) : null);
  }

  // Bpm cap for this step, if it has one and max HR is known.
  get hrCapBpm() {
    const iv = this.position.interval;
    return iv?.hrCap && this.maxHr ? Math.round((this.maxHr * iv.hrCap) / 100) : null;
  }
  get capped() { return this.capFactor < 0.995 && this.hrCapBpm !== null; }

  get position() { return positionAt(this.workout, this.elapsed); }
  get done() { return this.elapsed >= this.total; }

  // Power the workout asks for right now, before smoothing.
  get baseTarget() {
    const p = this.position;
    if (p.done) return null;
    if (p.interval.hrZone && this.hr?.index === p.index) return Math.round(this.hr.controller.watts * this.intensity);
    const w = targetWatts(p.fraction, this.ftp, this.intensity);
    return this.hrCapBpm ? Math.round(w * this.capFactor) : w;
  }

  // What to send to the trainer.
  get target() {
    const base = this.baseTarget;
    if (base === null) return null;
    if (this.lowCadence) return Math.round(base * 0.5);
    if (this.rampLeft > 0) return Math.round(base * (1 - 0.4 * (this.rampLeft / RAMP_SECONDS)));
    return base;
  }

  // Bpm range for the current HR interval, if any.
  get hrRange() {
    const iv = this.position.interval;
    if (!iv?.hrZone) return null;
    return hrZoneRanges(this.profile)?.[iv.hrZone - 1] ?? null;
  }

  pause() { this.paused = true; }
  resume() { this.paused = false; this.rampLeft = RAMP_SECONDS; }

  tick(dt, reading = {}) {
    if (this.paused || this.done) return;
    this.updateHr(dt, reading.heartRate);
    this.updateHrCap(dt, reading.heartRate);
    if (this.workout.test !== 'ramp') this.updateCadence(dt, reading.cadence); // a ramp test ends when you can't hold it
    const iv = this.position.index;
    const target = this.target;
    const from = this.elapsed;
    this.elapsed = Math.min(this.total, this.elapsed + dt);
    if (this.rampLeft > 0) this.rampLeft = Math.max(0, this.rampLeft - dt);
    pushSamples(this, dt, reading, (f) => ({ t: from + (this.elapsed - from) * f, iv, target }));
  }

  updateHr(dt, heartRate) {
    const p = this.position;
    if (!p.interval?.hrZone) { this.hr = null; return; }
    const range = this.hrRange;
    if (!range) return; // no zones set: hold the guessed power
    if (this.hr?.index !== p.index) {
      // Carry power over from a previous HR interval in the same zone.
      const start = this.hr?.zone === p.interval.hrZone ? this.hr.controller.watts : Math.round(p.interval.from * this.ftp);
      this.hr = { index: p.index, zone: p.interval.hrZone, controller: new HrTargetController({ low: range.low, high: range.high, startWatts: start }) };
    }
    this.hr.controller.update(heartRate, dt);
  }

  updateHrCap(dt, heartRate) {
    const cap = this.hrCapBpm;
    if (!cap) { if (!this.position.interval?.hrCap) this.capFactor = 1; return; }
    if (!(heartRate > 0)) return;
    if (heartRate > cap) {
      this.underFor = 0; this.overFor += dt;
      if (this.overFor >= 10) { this.capFactor = Math.max(0.8, this.capFactor - 0.02); this.overFor = 0; }
    } else if (heartRate < cap - 3) {
      this.overFor = 0; this.underFor += dt;
      if (this.underFor >= 20) { this.capFactor = Math.min(1, this.capFactor + 0.01); this.underFor = 0; }
    } else { this.overFor = 0; this.underFor = 0; }
  }

  updateCadence(dt, cadence) {
    if (cadence === undefined || this.baseTarget === null) { this.lowCadence = false; return; }
    if (!this.lowCadence) {
      this.lowCadenceFor = cadence < LOW_CADENCE ? this.lowCadenceFor + dt : 0;
      if (this.lowCadenceFor >= 3) { this.lowCadence = true; this.recoverFor = 0; }
    } else {
      this.recoverFor = cadence > RECOVER_CADENCE ? this.recoverFor + dt : 0;
      if (this.recoverFor >= 2) { this.lowCadence = false; this.lowCadenceFor = 0; this.rampLeft = RAMP_SECONDS; }
    }
  }

  skip() {
    const p = this.position;
    if (!p.done) this.elapsed = p.start + p.interval.duration;
  }

  back() {
    // Restart the current interval, or go to the previous one if we just started it.
    const p = this.position;
    if (p.into > 3 || p.index === 0) { this.elapsed = p.start; return; }
    this.elapsed = p.start - this.workout.intervals[p.index - 1].duration;
  }

  adjustIntensity(delta) {
    this.intensity = Math.min(1.5, Math.max(0.5, Math.round((this.intensity + delta) * 100) / 100));
  }
}

// Calories burned from work done: 1 kJ at the pedals at ~24% gross efficiency
// costs about 1 kcal of food energy (1 / (0.24 × 4.184) ≈ 1.0), the usual
// rule of thumb for power-meter calories.
export const kcalFromKj = (kj) => Math.round(kj / (0.24 * 4.184));

// kJ and kcal so far from 1 Hz samples.
export function energyOf(samples) {
  let j = 0;
  for (const s of samples) j += s.power > 0 ? s.power : 0;
  return { kj: Math.round(j / 1000), kcal: kcalFromKj(j / 1000) };
}

export function formatTime(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? h + ':' : ''}${mm}:${String(sec).padStart(2, '0')}`;
}
