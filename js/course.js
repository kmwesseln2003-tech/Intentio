// GPX courses: parsing, elevation smoothing, grade, and riding a course.
// Pure code, unit tested in Node.
import { pacingWatts } from './race.js?v=1796909026';
import { pushSamples } from './workouts.js?v=1796909026';

const R = 6371000; // earth radius, m
function haversine(a, b) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const decode = (t) => t.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();

// Returns { name, points: [{ lat, lon, ele }] } from a GPX track or route.
export function parseGpx(xml) {
  const points = [];
  const re = /<(trkpt|rtept)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/g;
  for (const m of xml.matchAll(re)) {
    const lat = Number(m[2].match(/lat\s*=\s*"([^"]+)"/)?.[1]);
    const lon = Number(m[2].match(/lon\s*=\s*"([^"]+)"/)?.[1]);
    const ele = Number(m[4]?.match(/<ele>([^<]+)<\/ele>/)?.[1]);
    if (Number.isFinite(lat) && Number.isFinite(lon)) points.push({ lat, lon, ele: Number.isFinite(ele) ? ele : null });
  }
  if (points.length < 2) throw new Error('No track points found in this GPX file');
  if (points.every((p) => p.ele === null)) throw new Error('This GPX file has no elevation data');
  const name = decode(xml.match(/<(?:trk|rte|metadata)>[\s\S]*?<name>([\s\S]*?)<\/name>/)?.[1] ?? '') || 'Imported course';
  return { name, points };
}

export const STEP_M = 10; // resample spacing

// Distance-resampled, smoothed elevation profile.
// Returns { name, step, ele: [...] (m, one per STEP_M), distance (m), gain (m) }
export function buildCourse({ name, points }, { smoothM = 100 } = {}) {
  // fill missing elevations from neighbours
  let last = points.find((p) => p.ele !== null).ele;
  const pts = points.map((p) => ({ ...p, ele: p.ele ?? last })).map((p) => (last = p.ele, p));
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + haversine(pts[i - 1], pts[i]));
  const total = cum[cum.length - 1];
  if (total < 100) throw new Error('Course is shorter than 100 m');

  // linear resample (elevation, and the position for maps)
  const raw = [], lat = [], lon = [];
  let j = 0;
  for (let d = 0; d <= total; d += STEP_M) {
    while (j < cum.length - 2 && cum[j + 1] < d) j++;
    const span = cum[j + 1] - cum[j] || 1;
    const t = Math.min(1, Math.max(0, (d - cum[j]) / span));
    raw.push(pts[j].ele + (pts[j + 1].ele - pts[j].ele) * t);
    lat.push(Math.round((pts[j].lat + (pts[j + 1].lat - pts[j].lat) * t) * 1e6) / 1e6);
    lon.push(Math.round((pts[j].lon + (pts[j + 1].lon - pts[j].lon) * t) * 1e6) / 1e6);
  }

  // GPS / barometric elevation has spikes (a bridge, a tunnel, one bad fix). A
  // 50 m running median drops those first, so the average below can't smear one
  // spike into a fake 100 m ramp up and down. Then a centred moving average.
  const med = medianFilter(raw, 2);
  const half = Math.max(1, Math.round(smoothM / STEP_M / 2));
  const ele = med.map((_, i) => {
    let s = 0, n = 0;
    for (let k = Math.max(0, i - half); k <= Math.min(med.length - 1, i + half); k++) { s += med[k]; n++; }
    return Math.round((s / n) * 10) / 10;
  });

  return { name, step: STEP_M, ele, lat, lon, distance: Math.round(total), gain: Math.round(gainOf(ele)) };
}

// Running median over ±half samples (window shrinks at the ends).
export function medianFilter(values, half) {
  return values.map((_, i) => {
    const w = values.slice(Math.max(0, i - half), Math.min(values.length, i + half + 1)).sort((a, b) => a - b);
    return w.length % 2 ? w[(w.length - 1) / 2] : (w[w.length / 2 - 1] + w[w.length / 2]) / 2;
  });
}

function gainOf(ele, from = 0, to = ele.length - 1) {
  let g = 0;
  for (let i = from + 1; i <= to; i++) if (ele[i] > ele[i - 1]) g += ele[i] - ele[i - 1];
  return g;
}

export function elevationAt(course, d) {
  const x = Math.min(Math.max(0, d), course.distance) / course.step;
  const i = Math.min(course.ele.length - 1, Math.floor(x));
  const k = Math.min(course.ele.length - 1, i + 1);
  return course.ele[i] + (course.ele[k] - course.ele[i]) * (x - i);
}

// Grade in % at distance d, measured over +/- 25 m, clamped to a sane range.
export function gradeAt(course, d, span = 25) {
  const a = Math.max(0, d - span), b = Math.min(course.distance, d + span);
  if (b - a < 1) return 0;
  const g = ((elevationAt(course, b) - elevationAt(course, a)) / (b - a)) * 100;
  return Math.max(-20, Math.min(25, Math.round(g * 10) / 10));
}

export function gainUpTo(course, d) {
  const i = Math.min(course.ele.length - 1, Math.floor(d / course.step));
  return gainOf(course.ele, 0, i);
}

// "ERG by grade": steady effort that gets harder uphill and easier downhill.
export function ergWattsForGrade(grade, baseWatts) {
  const f = grade >= 0 ? 1 + 0.06 * grade : 1 + 0.08 * grade; // +6%/1% up, -8%/1% down
  return Math.round(baseWatts * Math.max(0.55, Math.min(1.5, f)));
}

// Downhills on the trainer. A wheel-off trainer in simulation sets resistance from the
// grade and your flywheel speed (your gear), so a steep virtual descent unloads it
// until even the hardest gear spins out. These settings soften what the trainer is
// sent for negative grades only; climbs, virtual speed and pacing still use the road.
export const DESCENTS = {
  gentle: { label: 'Gentle: half as steep, never past −2%', scale: 0.5, floor: -2 },
  real: { label: 'Like the road (difficulty %)', scale: 1, floor: -20 },
  flat: { label: 'Flat: downhills feel like a flat road', scale: 0, floor: 0 },
};
export const DESCENT_DEFAULT = 'gentle';

/** Grade (%) to send the trainer: difficulty scales it; downhills follow the descent setting. */
export function trainerGrade(grade, difficulty = 1, descent = DESCENT_DEFAULT) {
  const g = grade * difficulty;
  if (g >= 0) return Math.round(g * 10) / 10;
  const d = DESCENTS[descent] ?? DESCENTS[DESCENT_DEFAULT];
  return Math.round(Math.max(d.floor, g * d.scale) * 10) / 10 || 0;
}

export const LAP_M = { km: 10000, mi: 8046.72 }; // auto laps every 10 km or 5 mi

// Rides a course: distance from the trainer's speed, grade at that position.
export class CourseRun {
  constructor(course, { difficulty = 0.5, mode = 'sim', ftp = 200, effort = 0.7, units = 'km', pace = null, descent = DESCENT_DEFAULT } = {}) {
    Object.assign(this, { course, difficulty, mode, ftp, effort, units, pace, descent: DESCENTS[descent] ? descent : DESCENT_DEFAULT });
    this.distance = 0;
    this.elapsed = 0;
    this.paused = false;
    this.samples = [];
    this.lapM = LAP_M[units] ?? LAP_M.km;
  }

  get done() { return this.distance >= this.course.distance; }
  get grade() { return gradeAt(this.course, this.distance); }
  get effectiveGrade() { return Math.round(this.grade * this.difficulty * 10) / 10; }
  // What the trainer is sent in simulation: like effectiveGrade, with softer downhills.
  get trainerGrade() { return trainerGrade(this.grade, this.difficulty, this.descent); }
  get remaining() { return Math.max(0, this.course.distance - this.distance); }
  get climbed() { return gainUpTo(this.course, this.distance); }
  get altitude() { return elevationAt(this.course, this.distance); }
  // Race pacing: watts to aim for here (null when pacing is off).
  get paceTarget() { return this.pace ? pacingWatts(this.pace, this.effectiveGrade) : null; }
  // ERG target: the pacing plan if set, else the effort-by-grade rule.
  get target() {
    if (this.mode !== 'erg') return null;
    return this.paceTarget ?? ergWattsForGrade(this.effectiveGrade, this.ftp * this.effort);
  }

  tick(dt, reading = {}) {
    if (this.paused || this.done) return;
    const speed = reading.speed ?? 0; // km/h
    const d0 = this.distance, t0 = this.elapsed;
    this.distance = Math.min(this.course.distance, this.distance + (speed / 3.6) * dt);
    this.elapsed += dt;
    const { distance: _ignored, ...rest } = reading;
    // One sample per second ridden, even if this tick came late (see workouts.js pushSamples).
    pushSamples(this, dt, rest, (f) => {
      const d = d0 + (this.distance - d0) * f;
      return {
        t: t0 + dt * f, iv: Math.floor(d / this.lapM), target: this.target ?? this.paceTarget ?? undefined,
        grade: this.effectiveGrade, altitude: Math.round(elevationAt(this.course, d) * 10) / 10, distance: d,
      };
    });
  }

  adjustDifficulty(delta) {
    this.difficulty = Math.max(0, Math.min(1, Math.round((this.difficulty + delta) * 100) / 100));
  }
}

// Position at distance d: { lat, lon }, or null for courses without coordinates.
export function positionAt(course, d) {
  if (!course.lat) return null;
  const x = Math.min(Math.max(0, d), course.distance) / course.step;
  const i = Math.min(course.lat.length - 1, Math.floor(x));
  const k = Math.min(course.lat.length - 1, i + 1);
  const t = x - i;
  return { lat: course.lat[i] + (course.lat[k] - course.lat[i]) * t, lon: course.lon[i] + (course.lon[k] - course.lon[i]) * t };
}

// Compass heading (degrees) of the road around distance d, looking `ahead` m.
export function headingAt(course, d, ahead = 60) {
  const a = positionAt(course, Math.max(0, d - ahead / 3));
  const b = positionAt(course, Math.min(course.distance, d + ahead));
  if (!a || !b) return 0;
  const toRad = (v) => (v * Math.PI) / 180;
  const y = Math.sin(toRad(b.lon - a.lon)) * Math.cos(toRad(b.lat));
  const x = Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) - Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lon - a.lon));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
