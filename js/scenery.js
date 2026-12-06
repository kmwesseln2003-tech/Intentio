// Game-style scenery for the 3D course view: roadside trees and distance posts,
// generated along the route (no map data needed), plus the images to draw them.
// The same course always gets the same trees.
import { positionAt, headingAt } from './course.js?v=1796566507';

const M_PER_DEG = 111320;
const RAD = Math.PI / 180;

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// Local flat meters around the course, good enough for spacing checks.
function projector(course) {
  const lat0 = course.lat[0], lon0 = course.lon[0];
  const kx = M_PER_DEG * Math.cos(lat0 * RAD);
  return {
    toXY: (lat, lon) => [(lon - lon0) * kx, (lat - lat0) * M_PER_DEG],
    offset: (p, east, north) => ({ lat: p.lat + north / M_PER_DEG, lon: p.lon + east / (M_PER_DEG * Math.cos(p.lat * RAD)) }),
  };
}

/** Spatial grid of route points, to keep trees off the road where it loops back or switches back. */
function roadGrid(course, proj, cell = 25) {
  const grid = new Map();
  for (let d = 0; d <= course.distance; d += 5) {
    const p = positionAt(course, d);
    const [x, y] = proj.toXY(p.lat, p.lon);
    const k = `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    let a = grid.get(k);
    if (!a) grid.set(k, (a = []));
    a.push(x, y);
  }
  return (x, y, r) => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    for (let i = cx - 1; i <= cx + 1; i++) {
      for (let j = cy - 1; j <= cy + 1; j++) {
        const a = grid.get(`${i},${j}`);
        if (!a) continue;
        for (let n = 0; n < a.length; n += 2) if ((a[n] - x) ** 2 + (a[n + 1] - y) ** 2 < r * r) return true;
      }
    }
    return false;
  };
}

export const TREE_KINDS = ['pine', 'oak', 'birch', 'bush'];

/**
 * Trees along both sides of the road, in groves with open stretches between.
 * Returns a GeoJSON FeatureCollection of points: { kind, s } where s is height in meters.
 */
export function treePoints(course, { max = 30000 } = {}) {
  const empty = { type: 'FeatureCollection', features: [] };
  if (!course?.lat?.length || course.distance < 50) return empty;
  const proj = projector(course);
  const nearRoad = roadGrid(course, proj);
  const rand = rng(hash(`${course.id ?? course.name}:${course.distance}`));
  // Thin the trees on very long courses so the iPad isn't drawing too many.
  const thin = Math.min(1, max / (course.distance / 7 * 2 * 0.75 + 1));
  const features = [];
  const phase = rand() * 100;
  for (let d = 0; d <= course.distance; d += 7) {
    const p = positionAt(course, d);
    const h = headingAt(course, d, 20) * RAD;
    const rightE = Math.cos(h), rightN = -Math.sin(h);
    for (const side of [-1, 1]) {
      // Slowly varying "woodland" amount, different on each side: 0 open field, 1 forest.
      const k = d / 1000 + phase + side * 7.3;
      const wood = Math.max(0, Math.min(1, 0.45 + 0.4 * Math.sin(k * 1.7) * Math.cos(k * 0.53 + 1) + 0.25 * Math.sin(k * 4.1)));
      const rows = wood > 0.65 ? 3 : wood > 0.35 ? 2 : 1;
      for (let row = 0; row < rows; row++) {
        if (rand() > (0.12 + 0.8 * wood * wood) * thin) continue;
        const off = side * (7 + row * 9 + rand() * (row ? 12 : 6));
        const along = (rand() - 0.5) * 6;
        const fE = Math.sin(h), fN = Math.cos(h);
        const q = proj.offset(p, rightE * off + fE * along, rightN * off + fN * along);
        const [x, y] = proj.toXY(q.lat, q.lon);
        if (nearRoad(x, y, 6.5)) continue;
        const r = rand();
        // Forests lean to conifers, open country to broadleaf trees and bushes.
        const kind = r < 0.15 + wood * 0.45 ? 'pine' : r < 0.75 ? 'oak' : r < 0.88 ? 'birch' : 'bush';
        const s = kind === 'bush' ? 2 + rand() * 1.5 : kind === 'pine' ? 11 + rand() * 9 : 8 + rand() * 7;
        features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [+q.lon.toFixed(6), +q.lat.toFixed(6)] }, properties: { kind, s: +s.toFixed(1) } });
      }
    }
  }
  return { type: 'FeatureCollection', features };
}

/** Distance posts every mile or km on the right of the road. */
export function markerPoints(course, units = 'mi') {
  const every = units === 'mi' ? 1609.344 : 1000;
  const features = [];
  if (!course?.lat?.length) return { type: 'FeatureCollection', features };
  const proj = projector(course);
  for (let n = 1; n * every < course.distance - every * 0.3; n++) {
    const d = n * every;
    const p = positionAt(course, d);
    const h = headingAt(course, d, 20) * RAD;
    const q = proj.offset(p, Math.cos(h) * 5.5, -Math.sin(h) * 5.5);
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [q.lon, q.lat] }, properties: { n, label: `${n} ${units === 'mi' ? 'mi' : 'km'}` } });
  }
  return { type: 'FeatureCollection', features };
}

// Meters to screen pixels at a map zoom (512 px tiles), at this latitude.
export const pxPerMeter = (zoom, lat) => 2 ** zoom / (78271.517 * Math.cos(lat * RAD));

// ---- Images (drawn once, at 2x for Retina) ----
const PR = 2;
function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w * PR; c.height = h * PR;
  const g = c.getContext('2d');
  g.scale(PR, PR);
  return [c, g];
}
const img = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height);

function shadowEllipse(g, x, y, rx, ry) {
  g.fillStyle = 'rgba(0,0,0,0.22)';
  g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); g.fill();
}

function blob(g, x, y, r, base, light) {
  const grad = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  grad.addColorStop(0, light); grad.addColorStop(1, base);
  g.fillStyle = grad;
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
}

// All tree images are 64 css px tall with the trunk base at the bottom center.
export const TREE_IMAGE_H = 64;

export function sceneryImages() {
  const out = {};
  { // pine
    const [c, g] = canvas(40, 64);
    shadowEllipse(g, 20, 61, 12, 3);
    g.fillStyle = '#5b3a22'; g.fillRect(18, 50, 4, 13);
    const tiers = [[20, 6, 7, 18], [20, 14, 11, 30], [20, 24, 15, 44], [20, 34, 18, 54]];
    for (const [x, top, half, bottom] of tiers) {
      const grad = g.createLinearGradient(x - half, 0, x + half, 0);
      grad.addColorStop(0, '#1f4d2b'); grad.addColorStop(0.45, '#2f6b3a'); grad.addColorStop(1, '#173d22');
      g.fillStyle = grad;
      g.beginPath(); g.moveTo(x, top); g.lineTo(x + half, bottom); g.lineTo(x - half, bottom); g.closePath(); g.fill();
    }
    out['tree-pine'] = img(c);
  }
  { // oak / broadleaf
    const [c, g] = canvas(52, 64);
    shadowEllipse(g, 26, 61, 17, 3.5);
    g.fillStyle = '#5a3d26'; g.fillRect(23, 36, 6, 27);
    for (const [x, y, r] of [[16, 30, 13], [36, 30, 13], [26, 20, 15], [18, 16, 10], [34, 15, 10], [26, 34, 12]]) blob(g, x, y, r, '#2f5d27', '#6c9a44');
    out['tree-oak'] = img(c);
  }
  { // birch / poplar
    const [c, g] = canvas(32, 64);
    shadowEllipse(g, 16, 61, 9, 2.5);
    g.fillStyle = '#e8e4da'; g.fillRect(14.5, 30, 3, 33);
    g.fillStyle = '#3a3a3a'; for (const y of [36, 44, 51, 57]) g.fillRect(14.5, y, 3, 1.2);
    for (const [x, y, r] of [[16, 12, 8], [12, 22, 8], [20, 22, 8], [16, 30, 7], [16, 6, 5]]) blob(g, x, y, r, '#4f7d2a', '#9cc35a');
    out['tree-birch'] = img(c);
  }
  { // bush
    const [c, g] = canvas(48, 64);
    shadowEllipse(g, 24, 61, 18, 3);
    for (const [x, y, r] of [[14, 50, 11], [34, 50, 11], [24, 44, 13]]) blob(g, x, y, r, '#3b6a2a', '#7fae4c');
    out['tree-bush'] = img(c);
  }
  return out;
}

/** A small roadside distance post with its label drawn in. */
export function markerImage(label) {
  const [c, g] = canvas(48, 56);
  g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.ellipse(24, 54, 8, 2, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#d9d9d9'; g.fillRect(22.5, 26, 3, 28);
  g.fillStyle = '#1d6b3a';
  const rr = (x, y, w, h, r) => (g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h));
  g.beginPath(); rr(2, 2, 44, 26, 5); g.fill();
  g.strokeStyle = '#fff'; g.lineWidth = 1.5;
  g.beginPath(); rr(4, 4, 40, 22, 4); g.stroke();
  g.fillStyle = '#fff'; g.font = '700 12px -apple-system, system-ui, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(label, 24, 15.5, 38);
  return img(c);
}
