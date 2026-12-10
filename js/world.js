// The ride world's layout: road path, terrain height and scenery placement.
// Pure math (no Three.js, no DOM), so it runs in Node tests too.
// World coordinates are meters: x = east, z = south (so north is -z), y = up,
// with the course start at x = z = 0.

export const M_PER_DEG = 111320;
const RAD = Math.PI / 180;

export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

// ---- Noise ----
function lattice(ix, iy, seed) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const fade = (t) => t * t * (3 - 2 * t);

/** Smooth value noise in [0, 1]. */
export function noise2(x, y, seed = 0) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = fade(x - ix), fy = fade(y - iy);
  const a = lattice(ix, iy, seed), b = lattice(ix + 1, iy, seed);
  const c = lattice(ix, iy + 1, seed), d = lattice(ix + 1, iy + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Fractal noise in about [0, 1]. */
export function fbm(x, y, seed = 0, octaves = 4) {
  let sum = 0, amp = 0.5, norm = 0, f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += noise2(x * f, y * f, seed + o * 17) * amp;
    norm += amp; amp *= 0.5; f *= 2.03;
  }
  return sum / norm;
}

export const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const lerp = (a, b, t) => a + (b - a) * t;

// ---- Geography ----
/** Flat local projection around the course start. */
export function projection(lat0, lon0) {
  const kx = M_PER_DEG * Math.cos(lat0 * RAD);
  return {
    lat0, lon0,
    toXZ: (lat, lon) => [(lon - lon0) * kx, -(lat - lat0) * M_PER_DEG],
    toLatLon: (x, z) => [lat0 - z / M_PER_DEG, lon0 + x / kx],
  };
}

/** Web Mercator: fractional tile coordinates of a point at zoom z. */
export function tileXY(lat, lon, z) {
  const n = 2 ** z;
  const x = ((lon + 180) / 360) * n;
  const s = Math.sin(lat * RAD);
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  return [x, y];
}

/** Terrarium-encoded elevation (AWS Terrain Tiles) from an RGB pixel. */
export const terrarium = (r, g, b) => r * 256 + g + b / 256 - 32768;

// ---- Road path ----
/**
 * The road's centre line, one point every `course.step` meters of course distance.
 * Real courses follow their GPS shape (lightly smoothed); courses without GPS points
 * get a gently winding made-up road. Height is the course's own elevation.
 */
export function buildPath(course) {
  const step = course.step;
  const n = course.ele.length;
  const x = new Float32Array(n), z = new Float32Array(n), y = new Float32Array(n);
  const geo = Boolean(course.lat?.length >= n);
  const seed = hash(`${course.id ?? course.name}:${course.distance}`);
  let proj = null;
  if (geo) {
    proj = projection(course.lat[0], course.lon[0]);
    const rx = new Float32Array(n), rz = new Float32Array(n);
    for (let i = 0; i < n; i++) { const [a, b] = proj.toXZ(course.lat[i], course.lon[i]); rx[i] = a; rz[i] = b; }
    // Two passes of a ±3 point moving average take out GPS jitter, so the road's
    // cross-sections (square to this line) never fold, while keeping the corners.
    const ax = new Float32Array(n), az = new Float32Array(n);
    for (const [fx, fz, tx, tz] of [[rx, rz, ax, az], [ax, az, x, z]]) {
      for (let i = 0; i < n; i++) {
        let sx = 0, sz = 0, c = 0;
        for (let k = Math.max(0, i - 3); k <= Math.min(n - 1, i + 3); k++) { sx += fx[k]; sz += fz[k]; c++; }
        tx[i] = sx / c; tz[i] = sz / c;
      }
    }
  } else {
    // Heading wanders slowly with distance, so the road bends but rarely loops.
    let px = 0, pz = 0;
    for (let i = 0; i < n; i++) {
      x[i] = px; z[i] = pz;
      const s = i * step;
      const h = (fbm(s / 2600, 0.5, seed, 3) - 0.5) * 7 + (noise2(s / 380, 3.7, seed + 5) - 0.5) * 1.6;
      px += Math.sin(h) * step; pz -= Math.cos(h) * step;
    }
  }
  for (let i = 0; i < n; i++) y[i] = course.ele[i];
  // Out-and-back courses: a round turnaround at each U-turn, and any road ridden again
  // (the way back, or a second lap) laid exactly on the first pass, so there's one road.
  const dup = new Float32Array(n), low = new Uint8Array(n);
  const turns = geo ? shapeUTurns(x, z, n, dup, low) : [];
  if (geo) mergeRepeats(x, y, z, n, step, dup, { keep: (i) => turns.some((t) => i >= t.s0 && i <= t.s1) });
  // Unit tangent (direction of travel) from neighbours two points either side.
  const tx = new Float32Array(n), tz = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2);
    let dx = x[b] - x[a], dz = z[b] - z[a];
    const L = Math.hypot(dx, dz) || 1;
    tx[i] = dx / L; tz[i] = dz / L;
  }
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) { minY = Math.min(minY, y[i]); maxY = Math.max(maxY, y[i]); }
  return { n, step, x, y, z, tx, tz, geo, proj, seed, distance: course.distance, minY, maxY, dup, low, turns };
}

// ---- U-turns ----
export const TURN_R = 7;   // turnaround loop radius (m), road centre line
const TURN_D = 2 * TURN_R; // neck to loop centre
const MERGED = 6;          // legs closer than this (m) are the same road

/**
 * Finds out-and-back U-turns (the road reverses and comes back on itself) and redraws
 * each as a teardrop loop: straight out, round a small circle to the left, straight back
 * on the same line. The GPS line just doubles back on itself at a point, so the road and
 * the rider used to fold and spin there. Course distance per point is unchanged.
 * Marks points on the way back that lie on the way out (dup = 1, not drawn twice) and the
 * second half of the loop (low = 1, drawn a touch lower where it meets the first half).
 */
export function shapeUTurns(x, z, n, dup, low) {
  const turns = [];
  let last = -1;
  for (let i = 8; i < n - 8; i++) {
    if (i <= last) continue;
    // Direction in and out over 30 m either side, reversed?
    const ax = x[i - 3] - x[i - 6], az = z[i - 3] - z[i - 6], bx = x[i + 6] - x[i + 3], bz = z[i + 6] - z[i + 3];
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    if (la < 1 || lb < 1 || (ax * bx + az * bz) / (la * lb) > -0.85) continue;
    // Apex: the point farthest out along the way in.
    let a = i;
    for (let k = i - 5; k <= i + 5; k++) {
      const along = (x[k] - x[i - 6]) * ax + (z[k] - z[i - 6]) * az;
      if (along > (x[a] - x[i - 6]) * ax + (z[a] - z[i - 6]) * az) a = k;
    }
    // Smallest window whose way-back end is back on the way-in road.
    const toWayIn = (p, from) => {
      let best = Infinity;
      for (let j = Math.max(0, from); j < a; j++) {
        const sx = x[j + 1] - x[j], sz = z[j + 1] - z[j], L2 = sx * sx + sz * sz || 1;
        const t = Math.min(1, Math.max(0, ((x[p] - x[j]) * sx + (z[p] - z[j]) * sz) / L2));
        best = Math.min(best, Math.hypot(x[j] + sx * t - x[p], z[j] + sz * t - z[p]));
      }
      return best;
    };
    let m = 0;
    for (let k = 4; k <= 14 && a - k >= 1 && a + k < n - 1; k++) if (toWayIn(a + k, a - 2 * k - 4) < MERGED) { m = k; break; }
    if (!m) continue;
    const s0 = a - m, s1 = a + m;
    if (s0 <= last) continue;
    let dx = x[a] - x[s0], dz = z[a] - z[s0];
    const E = Math.hypot(dx, dz);
    if (E < 5) continue;
    dx /= E; dz /= E;
    const rx = -dz, rz = dx; // right of the way in
    // The shape in (u along, v right) from the start of the window.
    const Lin = Math.max(2, E - TURN_D - TURN_R);
    const al = Math.acos(TURN_R / TURN_D);
    const pts = [[0, 0], [Lin, 0]];
    // Around the circle (centre at Lin + TURN_D) from the right-hand tangent point the long way, turning left.
    const steps = 48;
    for (let k = 0; k <= steps; k++) {
      const ph = (Math.PI - al) - (k / steps) * 2 * (Math.PI - al);
      pts.push([Lin + TURN_D + TURN_R * Math.cos(ph), TURN_R * Math.sin(ph)]);
    }
    // Back down the same line to where the way back carries on.
    const uEnd = Math.min(Lin - 1, (x[s1] - x[s0]) * dx + (z[s1] - z[s0]) * dz);
    pts.push([Lin, 0], [uEnd, 0]);
    const cum = [0];
    for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    const total = cum[cum.length - 1], backFrom = cum[cum.length - 2]; // last straight starts here
    const loopMid = cum[2 + steps / 2];
    const ox = x[s0], oz = z[s0];
    let seg = 0;
    for (let k = 0; k <= 2 * m; k++) {
      const want = (k / (2 * m)) * total;
      while (seg < cum.length - 2 && cum[seg + 1] < want) seg++;
      const t = (want - cum[seg]) / (cum[seg + 1] - cum[seg] || 1);
      const u = pts[seg][0] + (pts[seg + 1][0] - pts[seg][0]) * t, v = pts[seg][1] + (pts[seg + 1][1] - pts[seg][1]) * t;
      const j = s0 + k;
      x[j] = ox + dx * u + rx * v; z[j] = oz + dz * u + rz * v;
      if (want > backFrom + 0.5) dup[j] = 1;
      else if (want > loopMid) low[j] = 1;
    }
    const cx = ox + dx * (Lin + TURN_D), cz = oz + dz * (Lin + TURN_D);
    turns.push({ i: a, s0, s1, x: cx, z: cz, dx, dz });
    last = s1;
  }
  return turns;
}

/**
 * Lays road ridden a second time (the way back on an out-and-back, or another lap) onto
 * the first pass, blending in and out where the two lines meet and part. Sets dup to how
 * much each point is on earlier road (0..1). Changes x, y, z in place.
 */
export function mergeRepeats(x, y, z, n, step, dup, { near = 9, full = MERGED, lag = 8, lapGap = 100, keep = () => false } = {}) {
  const ox = Float32Array.from(x), oz = Float32Array.from(z); // directions from the original lines
  const C = 16, grid = new Map();
  const key = (cx, cz) => (cx + 50000) * 100000 + (cz + 50000);
  const add = (j) => {
    const k = key(Math.floor((x[j] + x[j + 1]) / 2 / C), Math.floor((z[j] + z[j + 1]) / 2 / C));
    let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(j);
  };
  for (let i = 1; i < n - 1; i++) {
    if (i - lag - 1 >= 0) add(i - lag - 1);
    if (dup[i] >= 1 || keep(i)) continue; // already placed (turnaround)
    let mx = ox[i + 1] - ox[i - 1], mz = oz[i + 1] - oz[i - 1];
    const ml = Math.hypot(mx, mz); if (ml < 0.5) continue;
    mx /= ml; mz /= ml;
    const cx = Math.floor(x[i] / C), cz = Math.floor(z[i] / C);
    let best = null, bd = near * near;
    for (let a = cx - 1; a <= cx + 1; a++) for (let b = cz - 1; b <= cz + 1; b++) {
      const list = grid.get(key(a, b)); if (!list) continue;
      for (const j of list) {
        const sx = x[j + 1] - x[j], sz = z[j + 1] - z[j];
        const L2 = sx * sx + sz * sz; if (L2 < 0.01) continue;
        const L = Math.sqrt(L2), dot = (sx * mx + sz * mz) / L;
        if (!(dot < -0.6 || (dot > 0.6 && i - j > lapGap))) continue;
        const t = Math.min(1, Math.max(0, ((x[i] - x[j]) * sx + (z[i] - z[j]) * sz) / L2));
        const qx = x[j] + sx * t, qz = z[j] + sz * t, d2 = (qx - x[i]) ** 2 + (qz - z[i]) ** 2;
        if (d2 < bd) { bd = d2; best = { qx, qz, qy: y[j] + (y[j + 1] - y[j]) * t }; }
      }
    }
    if (!best) continue;
    const w = smoothstep(near, full, Math.sqrt(bd));
    x[i] += (best.qx - x[i]) * w; z[i] += (best.qz - z[i]) * w; y[i] += (best.qy - y[i]) * w;
    dup[i] = Math.max(dup[i], w);
  }
}

/** Point on the path at course distance s, `side` meters to the right of the centre line. */
export function pathPoint(path, s, side = 0) {
  const f = Math.min(Math.max(0, s), (path.n - 1) * path.step) / path.step;
  const i = Math.min(path.n - 2, Math.floor(f));
  const t = Math.max(0, f - i);
  const L = (a) => a[i] + (a[i + 1] - a[i]) * t;
  let tx = L(path.tx), tz = L(path.tz);
  const m = Math.hypot(tx, tz) || 1; tx /= m; tz /= m;
  // right = forward × up = (-tz, 0, tx)
  return { x: L(path.x) - tz * side, y: L(path.y), z: L(path.z) + tx * side, tx, tz };
}

/** Heading change per meter around s (positive = turning right). */
export function curvatureAt(path, s, span = 15) {
  const a = pathPoint(path, s - span), b = pathPoint(path, s + span);
  const cross = a.tx * b.tz - a.tz * b.tx;
  const dot = a.tx * b.tx + a.tz * b.tz;
  return Math.atan2(cross, dot) / (2 * span);
}

// ---- Nearest road lookup ----
const CELL = 32;
const key = (cx, cz) => (cx + 50000) * 100000 + (cz + 50000);

/** Spatial index of the path's segments. near(x, z, R) → { d, y, s, i } or null. */
export function roadIndex(path) {
  const grid = new Map();
  for (let i = 0; i < path.n - 1; i++) {
    const cx = Math.floor((path.x[i] + path.x[i + 1]) / 2 / CELL), cz = Math.floor((path.z[i] + path.z[i + 1]) / 2 / CELL);
    const k = key(cx, cz);
    let a = grid.get(k);
    if (!a) grid.set(k, (a = []));
    a.push(i);
  }
  function near(px, pz, R = 160) {
    const r = Math.ceil((R + path.step) / CELL);
    const cx = Math.floor(px / CELL), cz = Math.floor(pz / CELL);
    let best = null, bd = R * R;
    for (let i = cx - r; i <= cx + r; i++) {
      for (let j = cz - r; j <= cz + r; j++) {
        const a = grid.get(key(i, j));
        if (!a) continue;
        for (const s of a) {
          const x0 = path.x[s], z0 = path.z[s], dx = path.x[s + 1] - x0, dz = path.z[s + 1] - z0;
          const L2 = dx * dx + dz * dz || 1;
          const t = Math.min(1, Math.max(0, ((px - x0) * dx + (pz - z0) * dz) / L2));
          const qx = x0 + dx * t - px, qz = z0 + dz * t - pz;
          const d2 = qx * qx + qz * qz;
          if (d2 < bd) { bd = d2; best = { i: s, t }; }
        }
      }
    }
    if (!best) return null;
    const { i, t } = best;
    return { d: Math.sqrt(bd), y: path.y[i] + (path.y[i + 1] - path.y[i]) * t, s: (i + t) * path.step, i };
  }
  /**
   * The same lookup limited to road segments within R of a box: much faster when
   * many points in that box are looked up (a terrain tile). Points outside the box
   * may miss segments.
   */
  function local(x0, z0, x1, z1, R = 160) {
    const segs = [];
    const seen = new Set();
    const pad = R + path.step;
    for (let i = Math.floor((x0 - pad) / CELL); i <= Math.floor((x1 + pad) / CELL); i++) {
      for (let j = Math.floor((z0 - pad) / CELL); j <= Math.floor((z1 + pad) / CELL); j++) {
        const a = grid.get(key(i, j));
        if (a) for (const s of a) if (!seen.has(s)) { seen.add(s); segs.push(s); }
      }
    }
    return {
      count: segs.length,
      path,
      near(px, pz, r = R) {
        let bi = -1, bt = 0, bd = r * r;
        for (const s of segs) {
          const x0s = path.x[s], z0s = path.z[s];
          // quick reject on the segment start (segments are ~step long)
          const ex = x0s - px, ez = z0s - pz;
          if (ex * ex + ez * ez > (r + path.step + 1) ** 2) continue;
          const dx = path.x[s + 1] - x0s, dz = path.z[s + 1] - z0s;
          const L2 = dx * dx + dz * dz || 1;
          const t = Math.min(1, Math.max(0, ((px - x0s) * dx + (pz - z0s) * dz) / L2));
          const qx = x0s + dx * t - px, qz = z0s + dz * t - pz;
          const d2 = qx * qx + qz * qz;
          if (d2 < bd) { bd = d2; bi = s; bt = t; }
        }
        if (bi < 0) return null;
        return { d: Math.sqrt(bd), y: path.y[bi] + (path.y[bi + 1] - path.y[bi]) * bt, s: (bi + bt) * path.step, i: bi };
      },
    };
  }
  return { near, local, path };
}

/**
 * A smooth field over the whole area that spreads a per-road-point value outward
 * (the value of the nearest road point, then blurred). Used for the ground level
 * far from the road.
 */
export function spreadField(path, values, { cell = 160, margin = 5000, blur = 3 } = {}) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < path.n; i++) { x0 = Math.min(x0, path.x[i]); x1 = Math.max(x1, path.x[i]); z0 = Math.min(z0, path.z[i]); z1 = Math.max(z1, path.z[i]); }
  x0 -= margin; z0 -= margin; x1 += margin; z1 += margin;
  const W = Math.ceil((x1 - x0) / cell) + 1, H = Math.ceil((z1 - z0) / cell) + 1;
  const dist = new Float32Array(W * H).fill(Infinity);
  let val = new Float32Array(W * H);
  for (let i = 0; i < path.n; i++) {
    const gx = Math.round((path.x[i] - x0) / cell), gz = Math.round((path.z[i] - z0) / cell);
    const k = gz * W + gx;
    const d = Math.hypot(path.x[i] - (x0 + gx * cell), path.z[i] - (z0 + gz * cell));
    if (d < dist[k]) { dist[k] = d; val[k] = values[i]; }
  }
  // Two-pass chamfer: carry the nearest value outward.
  const D1 = cell, D2 = cell * Math.SQRT2;
  const relax = (k, j, w) => { if (dist[j] + w < dist[k]) { dist[k] = dist[j] + w; val[k] = val[j]; } };
  for (let gz = 0; gz < H; gz++) for (let gx = 0; gx < W; gx++) {
    const k = gz * W + gx;
    if (gx > 0) relax(k, k - 1, D1);
    if (gz > 0) { relax(k, k - W, D1); if (gx > 0) relax(k, k - W - 1, D2); if (gx < W - 1) relax(k, k - W + 1, D2); }
  }
  for (let gz = H - 1; gz >= 0; gz--) for (let gx = W - 1; gx >= 0; gx--) {
    const k = gz * W + gx;
    if (gx < W - 1) relax(k, k + 1, D1);
    if (gz < H - 1) { relax(k, k + W, D1); if (gx < W - 1) relax(k, k + W + 1, D2); if (gx > 0) relax(k, k + W - 1, D2); }
  }
  for (let b = 0; b < blur; b++) {
    const out = new Float32Array(W * H);
    for (let gz = 0; gz < H; gz++) for (let gx = 0; gx < W; gx++) {
      let s = 0, c = 0;
      for (let j = Math.max(0, gz - 1); j <= Math.min(H - 1, gz + 1); j++) for (let i = Math.max(0, gx - 1); i <= Math.min(W - 1, gx + 1); i++) { s += val[j * W + i]; c++; }
      out[gz * W + gx] = s / c;
    }
    val = out;
  }
  return (x, z) => {
    const fx = Math.min(W - 1.001, Math.max(0, (x - x0) / cell)), fz = Math.min(H - 1.001, Math.max(0, (z - z0) / cell));
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const a = val[j * W + i], b = val[j * W + i + 1], c = val[(j + 1) * W + i], d = val[(j + 1) * W + i + 1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

// ---- Terrain ----
export const ROAD_HALF = 5;      // road texture half-width incl. shoulders (m)
const FLAT = ROAD_HALF - 0.2;    // ground under the road is flattened out to here

/**
 * Terrain height function for a course.
 * opts.dem(x, z) → real ground height (m) or null when not loaded; opts.demOffset: smooth
 * field of (real ground − course elevation) so the road sits on the real hills.
 * Without real data, hills are made up, rising away from the road.
 */
export function terrain(path, index, { dem = null, demOffset = null } = {}) {
  const relief = path.maxY - path.minY;
  const amp = Math.min(140, 22 + relief * 0.35);
  const base = spreadField(path, path.y);
  const seed = path.seed;
  function made(x, z, nr) {
    const d = nr ? nr.d : 1e9;
    const ground = nr ? lerp(nr.y, base(x, z), smoothstep(8, 160, d)) : base(x, z);
    const hills = (fbm(x / 520, z / 520, seed, 4) * 1.35 - 0.38) * amp * smoothstep(12, 150, d); // must be fully on by 160 m, the lookup range
    const bumps = (fbm(x / 60, z / 60, seed + 9, 2) - 0.5) * 3 * smoothstep(7, 40, d);
    return ground + hills + bumps;
  }
  /** Height at (x, z). Pass a nearRoad result if you already have one. */
  function height(x, z, nr = index.near(x, z, 160)) {
    let h;
    let real = dem ? dem(x, z) : null;
    if (real !== null && real !== undefined && real < 0) real = -1.5; // sea: flat water, not the sea floor
    if (real !== null && real !== undefined) {
      const off = demOffset(x, z);
      h = real - off;
      if (nr) h = lerp(nr.y, h, smoothstep(6, 45, nr.d));
    } else h = made(x, z, nr);
    if (nr) h = lerp(nr.y - 0.3, h, smoothstep(FLAT, FLAT + 4.5, nr.d));
    return h;
  }
  return { height, amp, offsetAt: demOffset ?? (() => 0) };
}

// ---- Scenery placement ----
/**
 * Trees and rocks in a square tile [x0, x0+size) × [z0, z0+size).
 * forest(x, z) → 0..1 woodland amount (real imagery or noise). Returns [{ x, z, kind, s, r }].
 */
export function scatter(x0, z0, size, { index, forest, urban = null, seed, spacing = 9, skip = () => false }) {
  const out = [];
  const rand = rng(hash(`${seed}:${Math.round(x0)}:${Math.round(z0)}`));
  // Houses first, on a coarser grid, facing the nearest road; trees then keep clear of them.
  const houses = [];
  if (urban) {
    const hs = 24;
    for (let gz = 0; gz < size; gz += hs) {
      for (let gx = 0; gx < size; gx += hs) {
        const x = x0 + gx + 4 + rand() * (hs - 8), z = z0 + gz + 4 + rand() * (hs - 8);
        const u = urban(x, z);
        if (u <= 0 || rand() > u * 0.75) continue;
        const nr = index.near(x, z, 90);
        if (!nr || nr.d < 14) continue; // villages line the road you ride
        if (skip(x, z)) continue;
        // Face the road: rotation that turns the house's front (+z) toward it.
        let r = rand() * Math.PI * 2;
        if (nr) {
          const i = Math.min(nr.i, index.path.n - 1);
          r = Math.atan2(index.path.tx[i], index.path.tz[i]) + (rand() < 0.5 ? Math.PI / 2 : -Math.PI / 2);
          r = Math.round(r / (Math.PI / 2)) * (Math.PI / 2) + (rand() - 0.5) * 0.3;
        }
        const h = { x, z, kind: rand() < 0.3 ? 'house2' : 'house', s: 0.85 + rand() * 0.4, r, v: Math.floor(rand() * 4) };
        houses.push(h);
        out.push(h);
      }
    }
  }
  const nearHouse = (x, z) => houses.some((h) => (h.x - x) ** 2 + (h.z - z) ** 2 < 121);
  for (let gz = 0; gz < size; gz += spacing) {
    for (let gx = 0; gx < size; gx += spacing) {
      const x = x0 + gx + rand() * spacing, z = z0 + gz + rand() * spacing;
      const w = forest(x, z);
      const p = 0.012 + 0.85 * w * w;
      if (rand() > p) continue;
      const nr = index.near(x, z, 14);
      if (nr && nr.d < 9 + rand() * 4) continue;
      if (skip(x, z) || nearHouse(x, z)) continue;
      const r = rand();
      let kind;
      if (w < 0.15 && r < 0.25) kind = 'rock';
      else kind = r < 0.2 + w * 0.4 ? 'pine' : r < 0.82 ? 'round' : 'bush';
      const s = kind === 'bush' ? 0.7 + rand() * 0.6 : kind === 'rock' ? 0.5 + rand() * 1.4 : 0.75 + rand() * 0.7;
      out.push({ x, z, kind, s, r: rand() * Math.PI * 2 });
    }
  }
  return out;
}

/** Made-up woodland amount (0..1) when there's no imagery. */
export function noiseForest(seed) {
  return (x, z) => smoothstep(0.42, 0.7, fbm(x / 380, z / 380, seed + 31, 3));
}

/**
 * Woodland amount from a ground colour (satellite pixel, 0..255): dark, green-leaning
 * pixels are trees; bright, grey or blue ones are fields, rock, towns or water.
 */
export function forestFromColor(r, g, b) {
  const lum = 0.3 * r + 0.59 * g + 0.11 * b;
  const green = g - (r + b) / 2;
  if (b > g + 6 && b > r) return 0;               // water
  return smoothstep(-2, 10, green) * smoothstep(125, 60, lum);
}

/** Water from a ground colour: blue-leaning and fairly dark, or very flat dark. */
export const isWaterColor = (r, g, b) => b > r + 8 && b >= g - 2 && (r + g + b) / 3 < 120;

/** Built-up ground from a satellite colour: grey, fairly bright, not green or blue. */
export function urbanFromColor(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const lum = 0.3 * r + 0.59 * g + 0.11 * b;
  if (b > g + 6 && b > r) return 0;
  return smoothstep(34, 16, mx - mn) * smoothstep(95, 125, lum) * smoothstep(225, 195, lum);
}

/** Made-up villages: a few patches along the road, every several km. */
export function noiseUrban(seed) {
  return (x, z) => smoothstep(0.74, 0.8, fbm(x / 1100, z / 1100, seed + 51, 2));
}
