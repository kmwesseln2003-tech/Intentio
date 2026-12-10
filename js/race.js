// Course racing helpers: climb detection, pacing targets, finish-time
// prediction, and ghost riders from earlier rides. Pure functions, no DOM.

import { G, ROAD } from './speed.js?v=1796909026';

// ---- Climbs ----

// Grade (%) at step i, measured over ±halfSteps.
function stepGrade(course, i, halfSteps = 5) {
  const n = course.ele.length;
  const a = Math.max(0, i - halfSteps), b = Math.min(n - 1, i + halfSteps);
  if (b === a) return 0;
  return ((course.ele[b] - course.ele[a]) / ((b - a) * course.step)) * 100;
}

/**
 * Find the climbs on a course. A climb is a stretch that keeps going up
 * (short dips allowed) for at least `minLength` m and `minGain` m of gain.
 * Returns [{ index, start, end, length, gain, avgGrade, maxGrade, category }]
 * in metres, ordered along the course.
 */
export function detectClimbs(course, { minLength = 400, minGain = 20, minGrade = 2.5 } = {}) {
  const { ele, step } = course;
  const n = ele.length;
  if (n < 3) return [];
  const up = Array.from({ length: n }, (_, i) => stepGrade(course, i) >= 2);
  // Runs of climbing steps.
  let runs = [];
  for (let i = 0; i < n; i++) {
    if (!up[i]) continue;
    let j = i;
    while (j + 1 < n && up[j + 1]) j++;
    runs.push([i, j]);
    i = j;
  }
  // Merge runs split by a short flat or dip (≤ 300 m and ≤ 10 m lost).
  const merged = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last) {
      const gap = r[0] - last[1];
      let lowest = Infinity;
      for (let k = last[1]; k <= r[0]; k++) lowest = Math.min(lowest, ele[k]);
      if (gap * step <= 300 && ele[last[1]] - lowest <= 10) { last[1] = r[1]; continue; }
    }
    merged.push([...r]);
  }
  const climbs = [];
  for (let [a, b] of merged) {
    // Start at the lowest point near the start, end at the highest point.
    let lo = a; for (let k = Math.max(0, a - 5); k <= a; k++) if (ele[k] < ele[lo]) lo = k;
    let hi = b; for (let k = a; k <= Math.min(n - 1, b + 5); k++) if (ele[k] > ele[hi]) hi = k;
    a = lo; b = hi;
    const length = (b - a) * step;
    const gain = ele[b] - ele[a];
    const avgGrade = length > 0 ? (gain / length) * 100 : 0;
    if (length < minLength || gain < minGain || avgGrade < minGrade) continue;
    let maxGrade = 0;
    for (let k = a; k <= b; k++) maxGrade = Math.max(maxGrade, stepGrade(course, k, 10));
    climbs.push({ start: a * step, end: b * step, length, gain, avgGrade, maxGrade, category: climbCategory(length, avgGrade) });
  }
  return climbs.map((c, i) => ({ index: i, ...c }));
}

// Rough Tour-style category from length × grade (score in m·%): 4 easiest, 1 hardest, 0 = HC.
export function climbCategory(length, avgGrade) {
  const score = length * avgGrade;
  if (score >= 64000) return 0;
  if (score >= 32000) return 1;
  if (score >= 16000) return 2;
  if (score >= 8000) return 3;
  return 4;
}

/**
 * Where you are relative to the climbs at distance d.
 * { climb, number, total, toTop, done (0–1) } when on a climb,
 * { next, number, total, until } when one is ahead, or null.
 */
export function climbStatus(climbs, d) {
  const total = climbs.length;
  for (const c of climbs) {
    if (d >= c.start && d < c.end) return { climb: c, number: c.index + 1, total, toTop: c.end - d, done: (d - c.start) / (c.end - c.start) };
    if (d < c.start) return { next: c, number: c.index + 1, total, until: c.start - d };
  }
  return null;
}

// ---- Pacing ----

/**
 * Target watts for a grade when pacing a race at `base` watts on the flat:
 * push a little harder uphill (+3% per 1%, capped at +15%) and back off on
 * descents (−8% per 1% below −1%, down to 50%) where speed comes free.
 */
export function pacingWatts(base, grade) {
  let f = 1;
  if (grade > 0.5) f = 1 + Math.min(0.15, 0.03 * grade);
  else if (grade < -1) f = Math.max(0.5, 1 + 0.08 * (grade + 1));
  return Math.round(base * f);
}

/**
 * Steady speed (m/s) for a power on a grade. Same physics as the live virtual
 * speed (speed.js): rolling resistance, gravity and air drag, with trainer
 * (hub) watts, so no drivetrain loss. mass = rider + bike in kg.
 */
export function speedForPower(watts, grade, { mass = 85, cda = ROAD.cda, crr = ROAD.crr, rho = ROAD.rho, maxKmh = 80 } = {}) {
  const theta = Math.atan(grade / 100);
  const resist = mass * G * (Math.sin(theta) + crr * Math.cos(theta));
  const p = Math.max(0, watts || 0);
  const power = (v) => v * resist + 0.5 * rho * cda * v ** 3;
  let lo = 0, hi = maxKmh / 3.6;
  if (power(hi) <= p) return hi;
  // On steep descents even zero power keeps you rolling: find v where power(v) = p.
  for (let k = 0; k < 50; k++) {
    const mid = (lo + hi) / 2;
    if (power(mid) < p) lo = mid; else hi = mid;
  }
  return Math.max(lo, 0.5);
}

/**
 * Predicted time (s) to ride the course from distance `from`, pacing at `base`
 * watts with pacingWatts(). The pacing plan sees grades scaled by `difficulty`
 * (as the ride does), but speed always comes from the real road grade, like the
 * live virtual speed. `road` = { cda, crr, rho } (aero.js virtualRoad());
 * rhoAt(elevationM), if given, sets the air density for each piece's altitude.
 * Works in 100 m pieces.
 */
export function predictTime(course, base, { from = 0, difficulty = 1, mass = 85, road = {}, rhoAt = null } = {}) {
  const piece = 100;
  let t = 0;
  for (let d = from; d < course.distance; d += piece) {
    const len = Math.min(piece, course.distance - d);
    const i0 = Math.min(course.ele.length - 1, Math.floor(d / course.step));
    const i1 = Math.min(course.ele.length - 1, Math.floor((d + len) / course.step));
    const grade = i1 > i0 ? ((course.ele[i1] - course.ele[i0]) / ((i1 - i0) * course.step)) * 100 : 0;
    const watts = pacingWatts(base, grade * difficulty);
    const rho = rhoAt ? rhoAt(course.ele[i0]) : road.rho;
    t += len / speedForPower(watts, grade, { ...road, rho, mass });
  }
  return t;
}

// ---- Ghost rider ----

/** Distance (m) an earlier ride had covered `t` seconds in. */
export function ghostDistanceAt(samples, t) {
  if (!samples?.length) return 0;
  let lo = 0, hi = samples.length - 1;
  if (t <= samples[0].t) return samples[0].distance ?? 0;
  if (t >= samples[hi].t) return samples[hi].distance ?? 0;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= t) lo = mid; else hi = mid;
  }
  const a = samples[lo], b = samples[hi];
  const f = (t - a.t) / (b.t - a.t || 1);
  return (a.distance ?? 0) + ((b.distance ?? 0) - (a.distance ?? 0)) * f;
}

/** Seconds the earlier ride took to reach distance d (null if it never did). */
export function ghostTimeAt(samples, d) {
  if (!samples?.length || (samples[samples.length - 1].distance ?? 0) < d) return null;
  let lo = 0, hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((samples[mid].distance ?? 0) < d) lo = mid; else hi = mid;
  }
  const a = samples[lo], b = samples[hi];
  const span = (b.distance ?? 0) - (a.distance ?? 0);
  return span > 0 ? a.t + ((d - (a.distance ?? 0)) / span) * (b.t - a.t) : b.t;
}

/**
 * Pick the ride to race against: the fastest finished ride of this course,
 * else the one that got furthest. Matches by course id or name.
 */
export function pickGhost(rides, course) {
  const same = rides.filter((r) => r.samples?.length > 60 && (r.course === course.id || r.name === course.name)
    && r.samples[r.samples.length - 1].distance !== undefined);
  if (!same.length) return null;
  const finished = same.filter((r) => r.samples[r.samples.length - 1].distance >= course.distance - 50);
  if (finished.length) return finished.reduce((a, b) => (b.samples[b.samples.length - 1].t < a.samples[a.samples.length - 1].t ? b : a));
  return same.reduce((a, b) => (b.samples[b.samples.length - 1].distance > a.samples[a.samples.length - 1].distance ? b : a));
}
