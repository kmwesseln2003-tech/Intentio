// The World view: a low-poly 3D ride world drawn with Three.js (vendored, MIT).
// The road follows the course's GPS shape and elevation; the land around it comes
// from real elevation (AWS Terrain Tiles) and is tinted from satellite colour
// (Esri World Imagery), so a ride looks like the place it's in. Courses without GPS
// points, or with no connection, get a made-up world. No API keys.
// Same controller shape as courseview.js, so the course screen can swap them.
import {
  buildPath, pathPoint, TURN_R, roadIndex, terrain, spreadField, scatter, noiseForest, forestFromColor, isWaterColor, urbanFromColor, noiseUrban,
  curvatureAt, smoothstep, lerp, fbm, hash, ROAD_HALF,
} from './world.js?v=1796909026';
import { demTiles, colorTiles } from './geodata.js?v=1796909026';
import { makeRider } from './avatar.js?v=1796909026';
import { detectClimbs, speedForPower } from './race.js?v=1796909026';
import { gradeAt } from './course.js?v=1796909026';

let threePromise = null;
export const loadThree = () => (threePromise ??= import('../vendor/three/three.module.min.js').catch((err) => { threePromise = null; throw err; }));

const TILE = 200;          // terrain tile size (m)
const SEG = 32;            // grid cells per tile side (6.25 m)
const LANE = 1.7;          // you ride this far right of the centre line
const ROAD_CHUNK = 40;     // road points per road mesh (400 m)
const FAR_SIZE = 16000, FAR_SEG = 72; // horizon terrain around you
const SUN = [0.45, 0.62, -0.64];

// World graphics setting for this device (Settings tab).
export const GFX_KEY = 'intentio.gfx', GFX_FPS_KEY = 'intentio.gfxFps';
export const GFX = { auto: 'Auto (adjusts to keep it smooth)', high: 'High', medium: 'Medium', low: 'Low (30 fps, shorter view)' };

export const DEFAULT_WORLD_ZOOM = 6.5; // chase camera distance (m)

// Times of day: sky gradient (linear RGB), sun height (degrees), lights and fog.
const LOOKS = {
  day: { top: [0.13, 0.42, 0.86], mid: [0.45, 0.70, 0.95], hor: [0.80, 0.89, 0.96], glow: [1, 0.92, 0.75], sunEl: 38,
    hemi: [0xd8ecff, 0x5d6b45, 1.25], light: [0xfff1d8, 2.1], cloud: '#c9d6e6' },
  golden: { top: [0.10, 0.24, 0.60], mid: [0.52, 0.52, 0.68], hor: [1.0, 0.66, 0.40], glow: [1, 0.62, 0.30], sunEl: 9,
    hemi: [0xffd6a8, 0x4d4432, 0.9], light: [0xffb46e, 2.2], cloud: '#e0a27c', fog: 0.0003 },
  dusk: { top: [0.03, 0.05, 0.18], mid: [0.24, 0.14, 0.33], hor: [0.80, 0.36, 0.28], glow: [1, 0.45, 0.25], sunEl: 2,
    hemi: [0xa290c0, 0x3a3040, 0.62], light: [0xff8c52, 1.1], cloud: '#7c4c66', cloudColor: '#d8b0b8', fog: 0.00034, stars: 0.4 },
  night: { top: [0.004, 0.008, 0.03], mid: [0.02, 0.035, 0.09], hor: [0.07, 0.10, 0.18], glow: [0.5, 0.6, 0.9], sunEl: 34,
    hemi: [0x7088c0, 0x202838, 0.5], light: [0xb0c0ff, 0.55], cloud: '#1e2638', cloudColor: '#56607a', fog: 0.0004, stars: 1 },
};
export const TIMES = ['auto', 'day', 'golden', 'dusk', 'night'];
export const TIME_LABELS = { auto: '🕒 Now', day: '☀️ Day', golden: '🌅 Golden', dusk: '🌆 Dusk', night: '🌙 Night' };
// Weather: greys the sky, thickens the fog, dims the sun; rain adds falling streaks.
export const WEATHERS = ['clear', 'cloudy', 'fog', 'rain'];
export const WEATHER_LABELS = { clear: '🌤️ Clear', cloudy: '☁️ Cloudy', fog: '🌫️ Fog', rain: '🌧️ Rain' };
const WEATHER = {
  clear: { grey: 0, fog: 1, sun: 1, glow: 1 },
  cloudy: { grey: 0.55, fog: 1.6, sun: 0.45, glow: 0.25 },
  fog: { grey: 0.85, fog: 14, sun: 0.35, glow: 0.1, hideClouds: true },
  rain: { grey: 0.7, fog: 3.2, sun: 0.3, glow: 0.05, rain: true },
};
/** 'auto' follows the clock: golden around 7 am and 6 pm, dusk after, night late. */
export function resolveTime(mode, now = new Date()) {
  if (mode !== 'auto') return LOOKS[mode] ? mode : 'day';
  const h = now.getHours() + now.getMinutes() / 60;
  if (h >= 6 && h < 7.5) return 'golden';
  if (h >= 7.5 && h < 17.5) return 'day';
  if (h >= 17.5 && h < 19) return 'golden';
  if (h >= 19 && h < 20.5) return 'dusk';
  return 'night';
}

// sRGB byte → linear float, for vertex colours.
const LIN = new Float32Array(256).map((_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const lin = (v) => LIN[Math.max(0, Math.min(255, Math.round(v)))];
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/**
 * createWorldView(container, course, opts) → controller:
 *   ready, update(distanceM, speedKmh, cadence), setGhost(d), resize(), setBottomInset(px),
 *   zoomBy(delta), destroy(); setMode/setBase/setScenery are accepted and ignored.
 */
// Riders to keep you company: they hold a steady W/kg, slower up hills and faster down.
export const BOTS = [
  { name: 'Easy 2.0', wkg: 2.0, color: '#22c55e', lane: 0.2 },
  { name: 'Steady 2.6', wkg: 2.6, color: '#f97316', lane: 2.9 },
  { name: 'Brisk 3.2', wkg: 3.2, color: '#a855f7', lane: 0.9 },
];

export function createWorldView(container, course, { zoom = {}, units = 'mi', color = '#3b82f6', time = 'auto', weather = 'clear', kit = {}, bots: botsOn = true, botMode = 'pacers', race = null, onZoom, onError } = {}) {
  // botMode: 'pacers' (steady W/kg riders), 'traffic' (random riders passing and being passed), 'race' (the rivals in `race`).
  let destroyed = false, raf = 0;
  let timeMode = time, weatherMode = WEATHER[weather] ? weather : 'clear', rain = null;
  let bots = [];        // { cfg, d, rider, tag }
  let showBots = botsOn;
  let mini = null, miniAt = 0, miniBase = null;
  const lights = [];
  let THREE, renderer, scene, back, camera, sky, rider, ghostRider = null, sunLight;
  let path, index, ground, proj = null;
  let dem13 = null, dem12 = null, dem10 = null, img14 = null, img11 = null, real = false;
  let effort = 1; // 1-5, how hard you're working (heart-rate zone): the rider sweats and reddens
  let dist = 0, speed = 0, cadence = null, tickAt = performance.now(), shown = 0;
  let ghostDist = null, bottomInset = 0, jumpBy = 0; // jumpBy: demo/testing only
  let camDist = zoom.world ?? DEFAULT_WORLD_ZOOM, camDistShown = camDist;
  const camPos = { x: 0, y: 0, z: 0, set: false };
  let lean = 0;
  const tiles = new Map();      // "i,j" → { state, mesh }
  const roads = new Map();      // chunk index → mesh
  const posts = new Map();      // marker n → group
  let buildQueue = [];
  let shotWaiters = []; // snapshot() callbacks for the next drawn frame
  let lastPlan = 0, lastFrame = 0;
  let far = null, farAt = null, farBusy = false;
  const disposables = [];
  // Adaptive quality, as in the map view.
  const DPR = Math.min(window.devicePixelRatio || 1, 2);
  // Graphics levels: pixel ratio, how far ahead terrain is drawn, tree spacing, frame cap.
  const LEVELS = [
    { ratio: DPR, view: 1400, spacing: 10, frameMs: 15 },
    { ratio: Math.min(DPR, 1.5), view: 1000, spacing: 12, frameMs: 15 },
    { ratio: 1, view: 800, spacing: 14, frameMs: 15 },
    { ratio: 1, view: 650, spacing: 16, frameMs: 32 },
  ];
  // Setting (this device): auto steps down on sustained slow frames and back up when there's room.
  const gfx = GFX[localStorage.getItem(GFX_KEY)] ? localStorage.getItem(GFX_KEY) : 'auto';
  const touch = matchMedia?.('(pointer: coarse)').matches;
  const topLevel = gfx === 'high' ? 0 : gfx === 'medium' ? 1 : gfx === 'low' ? 3 : touch ? 1 : 0;
  let level = topLevel, perfStart = 0, perfFrames = 0, perfSlow = 0, perfFast = 0;
  let VIEW = LEVELS[level].view;
  const showFps = localStorage.getItem(GFX_FPS_KEY) === 'on';
  let fpsEl = null;
  const sceneryJobs = []; // trees and houses for built tiles, done in later frames
  const perfLog = { tiles: [] }; // testing: tile build times (ms)

  // ---------- data ----------
  const latlon = (x, z) => proj.toLatLon(x, z);
  function demAt(x, z) {
    const [la, lo] = latlon(x, z);
    return dem13.sample(la, lo) ?? dem12.sample(la, lo);
  }

  async function prepareReal() {
    if (!path.geo || !navigator.onLine) return false;
    proj = path.proj;
    dem13 = demTiles(13, 48); dem12 = demTiles(12, 80); dem10 = demTiles(10, 12);
    img14 = colorTiles(14, 300); img11 = colorTiles(11, 40);
    // Route elevation at z12 to line the course's elevation up with the real ground.
    const jobs = [];
    const seen = new Set();
    for (let i = 0; i < path.n; i += 15) {
      const [la, lo] = latlon(path.x[i], path.z[i]);
      const k = `${Math.round(la * 50)},${Math.round(lo * 50)}`;
      if (!seen.has(k)) { seen.add(k); jobs.push(dem12.ensure(la, lo, la, lo)); }
    }
    await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, 12000))]);
    const off = new Float32Array(path.n);
    const known = new Uint8Array(path.n);
    let count = 0;
    for (let i = 0; i < path.n; i++) {
      const [la, lo] = latlon(path.x[i], path.z[i]);
      const h = dem12.sample(la, lo);
      if (h !== null && h > -500) { off[i] = h - path.y[i]; known[i] = 1; count++; }
    }
    if (count < path.n * 0.5) return false;
    // Fill gaps and smooth along the route over ±1 km, so one bad tile can't make a cliff.
    const W = Math.round(1000 / path.step);
    const pre = new Float64Array(path.n + 1), cnt = new Float64Array(path.n + 1);
    for (let i = 0; i < path.n; i++) { pre[i + 1] = pre[i] + (known[i] ? off[i] : 0); cnt[i + 1] = cnt[i] + known[i]; }
    const sm = new Float32Array(path.n);
    for (let i = 0; i < path.n; i++) {
      const a = Math.max(0, i - W), b = Math.min(path.n, i + W + 1);
      sm[i] = cnt[b] - cnt[a] > 0 ? (pre[b] - pre[a]) / (cnt[b] - cnt[a]) : 0;
    }
    const field = spreadField(path, sm, { cell: 200, margin: FAR_SIZE / 2 + 2000, blur: 2 });
    ground = terrain(path, index, { dem: demAt, demOffset: field });
    return true;
  }

  // ---------- colours ----------
  const PAL = {
    grass: hex('#79b04a'), grass2: hex('#9cc456'), dry: hex('#c9b46a'), verge: hex('#8fbf55'),
    gravel: hex('#b9a888'), rock: hex('#8d8a82'), snow: hex('#f2f5f8'), water: hex('#3d86c6'),
  };
  const tmpC = [0, 0, 0];
  /** Ground colour (sRGB 0..255) at a point: stylized satellite colour, or a made-up palette. */
  function groundColor(x, z, h, slope, nr, out) {
    let r, g, b, water = false;
    const c = real ? (() => { const [la, lo] = latlon(x, z); return img14.sample(la, lo, tmpC); })() : null;
    if (c) {
      [r, g, b] = c;
      water = isWaterColor(r, g, b) || (dem13 && (demAt(x, z) ?? 1) < 0.3);
      // Punch it up into the game palette: more saturation, a bit brighter and warmer.
      const m = (r + g + b) / 3;
      r = m + (r - m) * 1.55; g = m + (g - m) * 1.6; b = m + (b - m) * 1.35;
      const lift = 1.28 + (water ? 0 : 0.08);
      r = r * lift + 10; g = g * lift + 14; b = b * lift + 4;
      if (water) { r = lerp(r, PAL.water[0], 0.55); g = lerp(g, PAL.water[1], 0.55); b = lerp(b, PAL.water[2], 0.55); }
    } else if (real && (demAt(x, z) ?? 1) < 0.3) {
      water = true;
      const n = fbm(x / 60, z / 60, 5, 2);
      r = PAL.water[0] * (0.92 + n * 0.16); g = PAL.water[1] * (0.92 + n * 0.16); b = PAL.water[2];
    } else {
      const n = fbm(x / 240, z / 240, path.seed + 3, 3), dry = smoothstep(0.55, 0.75, fbm(x / 700, z / 700, path.seed + 4, 2));
      r = lerp(PAL.grass[0], PAL.grass2[0], n); g = lerp(PAL.grass[1], PAL.grass2[1], n); b = lerp(PAL.grass[2], PAL.grass2[2], n);
      r = lerp(r, PAL.dry[0], dry * 0.7); g = lerp(g, PAL.dry[1], dry * 0.7); b = lerp(b, PAL.dry[2], dry * 0.7);
    }
    if (!water) {
      const rock = smoothstep(0.55, 0.9, slope);
      r = lerp(r, PAL.rock[0], rock); g = lerp(g, PAL.rock[1], rock); b = lerp(b, PAL.rock[2], rock);
      const snowLine = real ? 2900 : path.maxY + 220;
      const snow = smoothstep(snowLine, snowLine + 250, h + fbm(x / 90, z / 90, 7, 2) * 120) * (1 - rock * 0.6);
      r = lerp(r, PAL.snow[0], snow); g = lerp(g, PAL.snow[1], snow); b = lerp(b, PAL.snow[2], snow);
    }
    if (nr) {
      const v = 1 - smoothstep(ROAD_HALF + 0.5, ROAD_HALF + 4, nr.d);
      r = lerp(r, PAL.verge[0], v * 0.5); g = lerp(g, PAL.verge[1], v * 0.5); b = lerp(b, PAL.verge[2], v * 0.5);
      const gr = 1 - smoothstep(ROAD_HALF - 1, ROAD_HALF + 0.8, nr.d);
      r = lerp(r, PAL.gravel[0], gr); g = lerp(g, PAL.gravel[1], gr); b = lerp(b, PAL.gravel[2], gr);
    }
    // Meadow patches (some greener, some yellower) at field scale, then a little
    // per-vertex variation for the faceted look. Brightened slightly to offset the
    // detail texture, which averages a touch under white.
    if (!water) {
      const patch = fbm(x / 45, z / 45, 31, 2) - 0.5;
      r *= 1 + patch * 0.22; g *= 1 + patch * 0.1; b *= 1 - patch * 0.12;
    }
    const j = (0.93 + 0.14 * fbm(x / 14, z / 14, 99, 1)) * 1.07;
    out[0] = lin(r * j); out[1] = lin(g * j); out[2] = lin(b * j);
    return water;
  }

  // A tiling ground detail texture (multiplied with the vertex colours): fine speckle,
  // soft clumps and short grass strokes, so close-up ground reads as grass rather
  // than flat plastic. Brightness averages about 1 so colours stay the same.
  function groundTexture() {
    const S = 256, c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    const img = g.createImageData(S, S), d = img.data;
    let seed = 12345;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      // Low-frequency clumps from integer-frequency waves (so it tiles), plus pixel speckle.
      const u = (x / S) * Math.PI * 2, v = (y / S) * Math.PI * 2;
      const clump = 0.5 * Math.sin(u * 3 + Math.sin(v * 2) * 1.5) * Math.cos(v * 4 + Math.cos(u * 2)) + 0.3 * Math.sin(u * 7 + v * 5);
      const k = 232 + clump * 16 + (rnd() - 0.5) * 34;
      const i = (y * S + x) * 4;
      d[i] = k * 0.98; d[i + 1] = k; d[i + 2] = k * 0.94; d[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    // Short blades, drawn wrapped at the edges.
    for (let n = 0; n < 900; n++) {
      const x = rnd() * S, y = rnd() * S, len = 3 + rnd() * 6, a = -Math.PI / 2 + (rnd() - 0.5) * 0.9;
      const light = rnd() < 0.5;
      g.strokeStyle = light ? 'rgba(255,255,235,0.35)' : 'rgba(40,60,20,0.28)';
      g.lineWidth = 1;
      for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
        g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(x + ox + Math.cos(a) * len, y + oy + Math.sin(a) * len); g.stroke();
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    disposables.push(t);
    return t;
  }

  // ---------- scenery models ----------
  let treeTemplates = null;
  function templates() {
    if (treeTemplates) return treeTemplates;
    const part = (geo, col, [tx, ty, tz] = [0, 0, 0], [sx, sy, sz] = [1, 1, 1]) => {
      const g = geo.index ? geo.toNonIndexed() : geo;
      g.scale(sx, sy, sz); g.translate(tx, ty, tz);
      g.computeVertexNormals();
      const c = hex(col).map(lin);
      return { pos: g.attributes.position.array, nor: g.attributes.normal.array, col: c };
    };
    const T = THREE;
    const make = (parts) => {
      const n = parts.reduce((a, p) => a + p.pos.length, 0);
      const pos = new Float32Array(n), nor = new Float32Array(n), col = new Float32Array(n);
      let o = 0;
      for (const p of parts) {
        pos.set(p.pos, o); nor.set(p.nor, o);
        for (let i = 0; i < p.pos.length; i += 3) col.set(p.col, o + i);
        o += p.pos.length;
      }
      return { pos, nor, col };
    };
    treeTemplates = {
      pine: make([
        part(new T.CylinderGeometry(0.22, 0.3, 2.4, 5), '#6b4a2f', [0, 1.2, 0]),
        part(new T.ConeGeometry(2.6, 5, 7), '#2f6e3c', [0, 4.2, 0]),
        part(new T.ConeGeometry(2, 4, 7), '#3a8046', [0, 6.6, 0]),
        part(new T.ConeGeometry(1.3, 3, 7), '#45914f', [0, 8.6, 0]),
      ]),
      round: make([
        part(new T.CylinderGeometry(0.25, 0.35, 3, 5), '#6e4d30', [0, 1.5, 0]),
        part(new T.IcosahedronGeometry(2.8, 0), '#5c9a3a', [0, 4.6, 0], [1, 0.95, 1]),
        part(new T.IcosahedronGeometry(1.8, 0), '#6fae45', [0.9, 5.9, 0.4]),
      ]),
      bush: make([part(new T.IcosahedronGeometry(1.4, 0), '#5f9a3c', [0, 0.7, 0], [1.2, 0.8, 1.2])]),
      rock: make([part(new T.DodecahedronGeometry(1.1, 0), '#9a968c', [0, 0.35, 0], [1.3, 0.75, 1])]),
    };
    // Houses: four wall colours, red / brown / slate roofs, door and windows on the front (+z).
    const WALLS = ['#f3ead8', '#f6f1e9', '#e9d9a6', '#cfdde6'], ROOFS = ['#b4472f', '#8a5a3b', '#5b6573', '#a8432c'];
    const box = (w, h, d) => new T.BoxGeometry(w, h, d);
    const roof = (r, h) => new T.ConeGeometry(r, h, 4).rotateY(Math.PI / 4);
    for (let v = 0; v < 4; v++) {
      treeTemplates[`house${v}`] = make([
        part(box(8, 4.6, 6), WALLS[v], [0, 2.3, 0]),
        part(roof(6.1, 3.4), ROOFS[v], [0, 6.3, 0], [1.08, 1, 0.82]),
        part(box(1.2, 2.2, 0.12), '#5b3b26', [0, 1.1, 3.02]),
        part(box(1.3, 1.1, 0.12), '#33465c', [-2.6, 2.6, 3.02]),
        part(box(1.3, 1.1, 0.12), '#33465c', [2.6, 2.6, 3.02]),
      ]);
      treeTemplates[`house2${v}`] = make([
        part(box(7, 7.4, 7), WALLS[(v + 1) % 4], [0, 3.7, 0]),
        part(roof(5.6, 3.6), ROOFS[(v + 2) % 4], [0, 9.2, 0]),
        part(box(1.2, 2.2, 0.12), '#5b3b26', [0, 1.1, 3.52]),
        part(box(1.1, 1.1, 0.12), '#33465c', [-2, 5.2, 3.52]),
        part(box(1.1, 1.1, 0.12), '#33465c', [2, 5.2, 3.52]),
        part(box(0.9, 2.4, 0.9), '#7a6a5a', [2, 9.6, -1.5]),
      ]);
    }
    return treeTemplates;
  }

  /** One merged mesh of every tree and rock in a tile. */
  function sceneryMesh(items, heightAt, bx = 0, bz = 0) {
    const tpl = templates();
    let n = 0;
    const key = (it) => (it.v === undefined ? it.kind : `${it.kind}${it.v}`);
    for (const it of items) n += tpl[key(it)].pos.length;
    if (!n) return null;
    const pos = new Float32Array(n), nor = new Float32Array(n), col = new Float32Array(n);
    let o = 0;
    for (const it of items) {
      const t = tpl[key(it)];
      const c = Math.cos(it.r), s = Math.sin(it.r), k = it.s;
      const y0 = heightAt(it.x, it.z) - 0.15;
      const tint = it.v !== undefined ? 1 : 0.85 + ((it.x * 7.13 + it.z * 3.71) % 1 + 1) % 1 * 0.3;
      for (let i = 0; i < t.pos.length; i += 3) {
        const px = t.pos[i] * k, py = t.pos[i + 1] * k, pz = t.pos[i + 2] * k;
        pos[o + i] = it.x - bx + px * c + pz * s; pos[o + i + 1] = y0 + py; pos[o + i + 2] = it.z - bz - px * s + pz * c;
        const nx = t.nor[i], nz = t.nor[i + 2];
        nor[o + i] = nx * c + nz * s; nor[o + i + 1] = t.nor[i + 1]; nor[o + i + 2] = -nx * s + nz * c;
        col[o + i] = t.col[i] * tint; col[o + i + 1] = t.col[i + 1] * tint; col[o + i + 2] = t.col[i + 2] * tint;
      }
      o += t.pos.length;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeBoundingSphere();
    return new THREE.Mesh(geo, mats.scenery);
  }

  // ---------- terrain tiles ----------
  const mats = {};
  function buildTile(ti, tj) {
    const x0 = ti * TILE, z0 = tj * TILE;
    const N = SEG + 1, st = TILE / SEG;
    const local = index.local(x0, z0, x0 + TILE, z0 + TILE, 160);
    const H = new Float32Array(N * N);
    const NR = new Array(N * N);
    for (let gz = 0; gz < N; gz++) for (let gx = 0; gx < N; gx++) {
      const x = x0 + gx * st, z = z0 + gz * st;
      const nr = local.count ? local.near(x, z, 160) : null;
      NR[gz * N + gx] = nr;
      let h = ground.height(x, z, nr);
      // Any grid point whose triangles reach under the road stays just below it, so
      // hillside triangles can't poke up through the tarmac on slopes and side-hills.
      if (nr && nr.d < ROAD_HALF + st * 1.5) h = Math.min(h, nr.y - 0.2);
      H[gz * N + gx] = h;
    }
    const pos = new Float32Array(N * N * 3), col = new Float32Array(N * N * 3);
    const water = new Uint8Array(N * N);
    const out = [0, 0, 0];
    for (let gz = 0; gz < N; gz++) for (let gx = 0; gx < N; gx++) {
      const k = gz * N + gx, x = x0 + gx * st, z = z0 + gz * st, h = H[k];
      const hx = H[gz * N + Math.min(N - 1, gx + 1)] - H[gz * N + Math.max(0, gx - 1)];
      const hz = H[Math.min(N - 1, gz + 1) * N + gx] - H[Math.max(0, gz - 1) * N + gx];
      const slope = Math.hypot(hx, hz) / (2 * st);
      water[k] = groundColor(x, z, h, slope, NR[k], out) ? 1 : 0;
      pos[k * 3] = x - x0; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z - z0;
      col[k * 3] = out[0]; col[k * 3 + 1] = out[1]; col[k * 3 + 2] = out[2];
    }
    const idx = new Uint16Array(SEG * SEG * 6);
    let o = 0;
    for (let gz = 0; gz < SEG; gz++) for (let gx = 0; gx < SEG; gx++) {
      const a = gz * N + gx, b = a + 1, c = a + N, d = c + 1;
      // Alternate the diagonal for a less regular, more faceted surface.
      if ((gx + gz) & 1) { idx.set([a, c, b, b, c, d], o); } else { idx.set([a, c, d, a, d, b], o); }
      o += 6;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    // Ground detail texture repeats every 8 m; 200 m tiles hold a whole number of repeats, so it's seamless.
    const uv = new Float32Array(N * N * 2);
    for (let gz = 0; gz < N; gz++) for (let gx = 0; gx < N; gx++) { const k = gz * N + gx; uv[k * 2] = (gx * st) / 8; uv[k * 2 + 1] = (gz * st) / 8; }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const group = new THREE.Group();
    group.position.set(x0, 0, z0); // local vertices: see roadMesh
    group.add(new THREE.Mesh(geo, mats.terrain));
    // Trees and rocks: where the imagery shows woodland, or made-up groves.
    const forestImg = (x, z) => { const [la, lo] = latlon(x, z); const c = img14.sample(la, lo, tmpC); return c ? forestFromColor(c[0], c[1], c[2]) : made(x, z); };
    const made = noiseForest(path.seed);
    const urbanImg = (x, z) => { const [la, lo] = latlon(x, z); const c = img14.sample(la, lo, tmpC); return c ? urbanFromColor(c[0], c[1], c[2]) : 0; };
    const urban = real ? urbanImg : noiseUrban(path.seed);
    const forest = real ? forestImg : made;
    const hAt = (x, z) => {
      const fx = Math.min(SEG - 0.001, Math.max(0, (x - x0) / st)), fz = Math.min(SEG - 0.001, Math.max(0, (z - z0) / st));
      const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
      const a = H[j * N + i], b = H[j * N + i + 1], c = H[(j + 1) * N + i], d = H[(j + 1) * N + i + 1];
      return Math.min(a, b, c, d) * 0.3 + (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 0.7;
    };
    const skip = (x, z) => {
      const gx = Math.round((x - x0) / st), gz = Math.round((z - z0) / st);
      const k = Math.min(N - 1, Math.max(0, gz)) * N + Math.min(N - 1, Math.max(0, gx));
      return water[k] || (real && H[k] > 2500);
    };
    // Trees and houses are a separate job in a later frame, so one tile never costs a long frame.
    group.userData.scenery = () => {
      if (!group.parent) return; // tile already dropped
      const items = scatter(x0, z0, TILE, { index: local, forest, urban, seed: path.seed, spacing: LEVELS[level].spacing, skip });
      const trees = sceneryMesh(items, hAt, x0, z0);
      if (trees) group.add(trees);
    };
    return group;
  }

  function disposeGroup(g) {
    g.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    g.removeFromParent();
  }

  // Load a terrain tile's map data, then queue it to be built.
  function fetchTile(k, t) {
    t.state = 'fetching';
    if (!real) { t.state = 'queued'; buildQueue.push(t); return; }
    const [la0, lo0] = latlon(t.i * TILE - 30, (t.j + 1) * TILE + 30);
    const [la1, lo1] = latlon((t.i + 1) * TILE + 30, t.j * TILE - 30);
    Promise.all([dem13.ensure(la0, lo0, la1, lo1), img14.ensure(la0, lo0, la1, lo1)]).then((got) => {
      t.partial = got.some((list) => list.some((d) => !d)); // a map tile failed: build anyway, try again later
      if (tiles.get(k) === t) { t.state = 'queued'; buildQueue.push(t); }
    });
  }

  /** Decide which tiles, road pieces and posts should exist around the rider. */
  function plan(px, pz, fx, fz) {
    const want = [];
    const R = VIEW + TILE;
    const ci = Math.floor(px / TILE), cj = Math.floor(pz / TILE), r = Math.ceil(R / TILE);
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
      const cx = (i + 0.5) * TILE - px, cz = (j + 0.5) * TILE - pz;
      const d = Math.hypot(cx, cz);
      if (d > R) continue;
      const ahead = (cx * fx + cz * fz) / (d || 1);
      if (d > 420 && ahead < 0.15) continue;
      want.push({ i, j, pri: d - ahead * 250 });
    }
    want.sort((a, b) => a.pri - b.pri);
    const keep = new Set(want.map((w) => `${w.i},${w.j}`));
    for (const [k, t] of tiles) {
      if (keep.has(k)) continue;
      const [i, j] = k.split(',').map(Number);
      const d = Math.hypot((i + 0.5) * TILE - px, (j + 0.5) * TILE - pz);
      if (d > R + 500 || (t.state === 'ready' && d > R + 200)) {
        if (t.mesh) disposeGroup(t.mesh);
        tiles.delete(k);
      }
    }
    // Tiles built while some map data failed to load: rebuild them (up to 3 tries) once
    // the data has had time to be fetched again.
    // The old mesh stays up until the new one replaces it (see buildOne).
    const nowMs = performance.now();
    for (const [k, t] of tiles) {
      if (t.state === 'ready' && t.partial && t.tries < 3 && nowMs - t.builtAt > 20000) { t.tries++; fetchTile(k, t); }
    }
    for (const w of want) {
      const k = `${w.i},${w.j}`;
      if (tiles.has(k)) continue;
      const t = { state: 'fetching', mesh: null, pri: w.pri, i: w.i, j: w.j, tries: 0 };
      tiles.set(k, t);
      fetchTile(k, t);
    }
    for (const t of buildQueue) t.pri = tiles.get(`${t.i},${t.j}`) === t ? want.find((w) => w.i === t.i && w.j === t.j)?.pri ?? 1e9 : 1e9;
    buildQueue = buildQueue.filter((t) => tiles.get(`${t.i},${t.j}`) === t).sort((a, b) => a.pri - b.pri);

    // Road pieces within reach.
    const sNow = shown;
    const c0 = Math.max(0, Math.floor((sNow - 500) / (ROAD_CHUNK * path.step)));
    const c1 = Math.min(Math.floor((path.n - 2) / ROAD_CHUNK), Math.floor((sNow + VIEW + 400) / (ROAD_CHUNK * path.step)));
    const chunkNear = (c, R) => { const mi = Math.min(path.n - 1, c * ROAD_CHUNK + ROAD_CHUNK / 2); return Math.hypot(path.x[mi] - px, path.z[mi] - pz) < R; };
    // Keep pieces near you by position too (the way out, seen again on the way back), or they
    // were dropped and rebuilt every plan.
    for (const [c, m] of roads) if ((c < c0 - 1 || c > c1 + 1) && !chunkNear(c, 1100)) { m.geometry.dispose(); m.removeFromParent(); roads.delete(c); }
    for (let c = c0; c <= c1; c++) if (!roads.has(c)) { const m = roadMesh(c); roads.set(c, m); scene.add(m); }
    // Course loops pass the same spot again: also draw road pieces near you by position.
    // (Cheap check on the chunk's middle point.)
    for (let c = 0; c * ROAD_CHUNK < path.n - 1; c += 1) {
      if (!roads.has(c) && chunkNear(c, 900)) { const m = roadMesh(c); roads.set(c, m); scene.add(m); }
    }

    // Distance posts.
    const every = units === 'mi' ? 1609.344 : 1000;
    for (const [n, g] of posts) if (Math.abs(n * every - sNow) > 1800) { disposeGroup(g); posts.delete(n); }
    for (let n = Math.max(1, Math.ceil((sNow - 300) / every)); n * every < Math.min(path.distance - every * 0.3, sNow + 1600); n++) {
      if (!posts.has(n)) { const g = postMesh(n, every); posts.set(n, g); scene.add(g); }
    }
  }

  // ---------- road ----------
  let roadTex = null;
  function roadTexture() {
    if (roadTex) return roadTex;
    const c = document.createElement('canvas');
    c.width = 256; c.height = 512;
    const g = c.getContext('2d');
    // u across the road (-5 m … +5 m), v along it: one texture = 12 m.
    g.fillStyle = '#b6a685'; g.fillRect(0, 0, 256, 512);
    const asphalt = (a, b) => { g.fillStyle = '#4c5057'; g.fillRect(a, 0, b - a, 512); };
    asphalt(31, 225);
    const rnd = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
    for (let i = 0; i < 2600; i++) {
      const x = 31 + rnd() * 194, y = rnd() * 512, v = 70 + rnd() * 30;
      g.fillStyle = `rgba(${v},${v + 3},${v + 8},0.35)`; g.fillRect(x, y, 2, 2);
    }
    for (let i = 0; i < 900; i++) { const x = rnd() < 0.5 ? rnd() * 28 : 228 + rnd() * 28; g.fillStyle = `rgba(90,80,60,${0.2 + rnd() * 0.2})`; g.fillRect(x, rnd() * 512, 2, 2); }
    g.fillStyle = '#f2f2ee'; g.fillRect(38, 0, 5, 512); g.fillRect(213, 0, 5, 512);
    g.fillStyle = '#f4c63d'; g.fillRect(125, 0, 6, 200);
    roadTex = new THREE.CanvasTexture(c);
    roadTex.wrapS = THREE.ClampToEdgeWrapping; roadTex.wrapT = THREE.RepeatWrapping;
    roadTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    roadTex.colorSpace = THREE.SRGBColorSpace;
    disposables.push(roadTex);
    return roadTex;
  }

  function roadMesh(c) {
    const a = c * ROAD_CHUNK, b = Math.min(path.n - 1, a + ROAD_CHUNK);
    const n = b - a + 1;
    const pos = new Float32Array(n * 6), uv = new Float32Array(n * 4), nor = new Float32Array(n * 6);
    // Vertices are relative to the chunk's first point (large world coordinates lose
    // precision on the GPU and make the road shimmer), and the texture coordinate
    // restarts each chunk for the same reason.
    const ox = path.x[a], oy = path.y[a], oz = path.z[a];
    const v0 = ((a * path.step) / 12) % 1;
    for (let k = 0; k < n; k++) {
      const i = a + k;
      // Cross-sections square to the (smoothed) centre line, exactly like pathPoint(),
      // so the rider's wheels sit on the surface even on steep, twisty climbs.
      const rx = -path.tz[i], rz = path.tx[i];
      // Road ridden again (dup) or the second half of a turnaround loop sits a few cm lower,
      // so where it meets the first pass that one wins instead of flickering.
      const x = path.x[i] - ox, y = path.y[i] - oy + (path.dup[i] > 0 || path.low[i] ? 0.02 : 0.06), z = path.z[i] - oz;
      pos.set([x - rx * ROAD_HALF, y, z - rz * ROAD_HALF, x + rx * ROAD_HALF, y, z + rz * ROAD_HALF], k * 6);
      nor.set([0, 1, 0, 0, 1, 0], k * 6);
      const v = v0 + (k * path.step) / 12;
      uv.set([0, v, 1, v], k * 4);
    }
    const idx = [];
    for (let k = 0; k < n - 1; k++) {
      if (path.dup[a + k] >= 0.5 && path.dup[a + k + 1] >= 0.5) continue; // already drawn by the first pass
      const p = k * 2; idx.push(p, p + 1, p + 2, p + 1, p + 3, p + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mats.road);
    m.position.set(ox, oy, oz);
    m.renderOrder = 1;
    return m;
  }

  // ---------- signs ----------
  function labelTexture(text, bg, fg, w = 256, h = 96) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(8, 8, w - 16, h - 16);
    g.fillStyle = fg; g.font = `800 ${Math.round(h * 0.46)}px -apple-system, system-ui, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 2, w - 30);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  function postMesh(n, every) {
    const s = n * every;
    const p = pathPoint(path, s, ROAD_HALF + 1.4);
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.2, 0.12), mats.pole);
    pole.position.y = 1.1;
    const tex = labelTexture(`${n} ${units === 'mi' ? 'mi' : 'km'}`, '#16673a', '#ffffff');
    const signMat = new THREE.MeshLambertMaterial({ map: tex });
    const sign = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.55, 0.06), [mats.pole, mats.pole, mats.pole, mats.pole, signMat, signMat]);
    sign.position.y = 2.2;
    g.add(pole, sign);
    g.position.set(p.x, ground.height(p.x, p.z), p.z);
    g.rotation.y = Math.atan2(-p.tx, -p.tz); // sign faces oncoming riders
    g.userData.dispose = () => { tex.dispose(); signMat.dispose(); };
    g.traverse((o) => { if (o.geometry) o.userData.own = true; });
    const orig = g.removeFromParent.bind(g);
    g.removeFromParent = () => { g.userData.dispose(); return orig(); };
    return g;
  }

  function arch(s, text, colorBg) {
    const p = pathPoint(path, s, 0);
    const g = new THREE.Group();
    const w = ROAD_HALF * 2 + 1.5;
    const legGeo = new THREE.BoxGeometry(0.5, 10, 0.5); // reaches down into lower ground beside the road
    for (const side of [-1, 1]) { const leg = new THREE.Mesh(legGeo, mats.archLeg); leg.position.set(side * w / 2, 0.2, 0); g.add(leg); }
    const tex = labelTexture(text, colorBg, '#ffffff', 512, 96);
    disposables.push(tex);
    const m = new THREE.MeshLambertMaterial({ map: tex });
    disposables.push(m);
    const banner = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, 1.4, 0.35), [mats.archLeg, mats.archLeg, mats.archLeg, mats.archLeg, m, m]);
    banner.position.y = 5.4;
    g.add(banner);
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = Math.atan2(p.tx, p.tz);
    scene.add(g);
  }

  // A cone island and a U-TURN sign in the middle of each turnaround loop.
  function turnaround(t) {
    const g = new THREE.Group();
    const coneMat = new THREE.MeshLambertMaterial({ color: '#f97316', flatShading: true });
    const white = new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true });
    disposables.push(coneMat, white);
    const cone = new THREE.ConeGeometry(0.45, 1.1, 12), band = new THREE.CylinderGeometry(0.27, 0.33, 0.18, 12);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2, r = TURN_R - ROAD_HALF - 0.6;
      const c = new THREE.Mesh(cone, coneMat); c.position.set(Math.cos(a) * r, 0.55, Math.sin(a) * r);
      const b = new THREE.Mesh(band, white); b.position.set(Math.cos(a) * r, 0.62, Math.sin(a) * r);
      g.add(c, b);
    }
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.4, 0.12), mats.pole);
    pole.position.y = 1.2;
    const tex = labelTexture('U-TURN', '#b91c1c', '#ffffff');
    const signMat = new THREE.MeshLambertMaterial({ map: tex });
    disposables.push(tex, signMat);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.6, 0.06), [mats.pole, mats.pole, mats.pole, mats.pole, signMat, signMat]);
    sign.position.y = 2.3;
    g.add(pole, sign);
    g.position.set(t.x, ground.height(t.x, t.z), t.z);
    g.rotation.y = Math.atan2(-t.dx, -t.dz); // faces riders coming in
    scene.add(g);
  }

  // ---------- sky ----------
  function makeSky() {
    const geo = new THREE.SphereGeometry(30000, 24, 12);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        sun: { value: new THREE.Vector3(...SUN).normalize() },
        top: { value: new THREE.Vector3() }, mid: { value: new THREE.Vector3() }, hor: { value: new THREE.Vector3() },
        glow: { value: new THREE.Vector3() }, stars: { value: 0 },
      },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize((modelMatrix*vec4(position,1.0)).xyz - cameraPosition); gl_Position = projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.0); gl_Position.z = gl_Position.w; }',
      fragmentShader: `uniform vec3 sun, top, mid, hor, glow; uniform float stars; varying vec3 vDir;
        float hash(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,45.164))) * 43758.5453); }
        void main(){
          vec3 dir = normalize(vDir);
          float t = max(dir.y, 0.0);
          vec3 c = mix(hor, mid, smoothstep(0.0, 0.18, t));
          c = mix(c, top, smoothstep(0.18, 0.8, t));
          float d = max(dot(dir, sun), 0.0);
          c += glow * (pow(d, 900.0) * 2.0 + pow(d, 12.0) * 0.18 + pow(d, 3.0) * 0.08 * (1.0 - t));
          if (stars > 0.0) c += vec3(0.9) * stars * step(0.9975, hash(floor(dir * 420.0))) * smoothstep(0.05, 0.3, t);
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    disposables.push(geo, mat);
    const g = new THREE.Group();
    const dome = new THREE.Mesh(geo, mat);
    dome.frustumCulled = false; dome.renderOrder = -1;
    g.add(dome);
    // Low-poly clouds far away (they move with you, like the sun).
    const cloudMat = new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#c9d6e6', flatShading: true, fog: false });
    g.userData = { mat, cloudMat };
    const puff = new THREE.IcosahedronGeometry(1, 0);
    disposables.push(cloudMat, puff);
    const rand = (() => { let s = (path.seed % 99991) + 1; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
    for (let c = 0; c < 16; c++) {
      const a = rand() * Math.PI * 2, r = 9000 + rand() * 9000, y = 1400 + rand() * 1800;
      const cloud = new THREE.Group();
      const k = 3 + Math.floor(rand() * 4);
      for (let i = 0; i < k; i++) {
        const m = new THREE.Mesh(puff, cloudMat);
        const s = 260 + rand() * 380;
        m.scale.set(s * 1.4, s * 0.6, s);
        m.position.set((i - k / 2) * 330 + rand() * 120, rand() * 100, rand() * 200);
        cloud.add(m);
      }
      cloud.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      cloud.lookAt(0, y, 0);
      g.add(cloud);
    }
    return g;
  }

  // ---------- horizon ----------
  async function buildFar(cx, cz) {
    farBusy = true;
    const N = FAR_SEG + 1, st = FAR_SIZE / FAR_SEG, x0 = cx - FAR_SIZE / 2, z0 = cz - FAR_SIZE / 2;
    if (real) {
      const [la0, lo0] = latlon(x0, z0 + FAR_SIZE), [la1, lo1] = latlon(x0 + FAR_SIZE, z0);
      await Promise.race([Promise.all([dem10.ensure(la0, lo0, la1, lo1), img11.ensure(la0, lo0, la1, lo1)]), new Promise((r) => setTimeout(r, 8000))]);
      if (destroyed) return;
    }
    const pos = new Float32Array(N * N * 3), col = new Float32Array(N * N * 3);
    const out = [0, 0, 0];
    const H = new Float32Array(N * N);
    for (let gz = 0; gz < N; gz++) for (let gx = 0; gx < N; gx++) {
      const x = x0 + gx * st, z = z0 + gz * st, k = gz * N + gx;
      let h = null;
      if (real) { const [la, lo] = latlon(x, z); const d = dem10.sample(la, lo); if (d !== null) h = d - ground.offsetAt(x, z); }
      if (h === null) h = ground.height(x, z, null);
      H[k] = h; // sunk under the detailed tiles by its material (see mats.far)
    }
    for (let gz = 0; gz < N; gz++) for (let gx = 0; gx < N; gx++) {
      const x = x0 + gx * st, z = z0 + gz * st, k = gz * N + gx;
      const hx = H[gz * N + Math.min(N - 1, gx + 1)] - H[gz * N + Math.max(0, gx - 1)];
      const hz = H[Math.min(N - 1, gz + 1) * N + gx] - H[Math.max(0, gz - 1) * N + gx];
      const slope = Math.hypot(hx, hz) / (2 * st);
      if (real) {
        const [la, lo] = latlon(x, z);
        const c = img11.sample(la, lo, tmpC);
        const saved = img14; img14 = { sample: () => c }; groundColor(x, z, H[k], slope * 2, null, out); img14 = saved;
      } else groundColor(x, z, H[k], slope * 2, null, out);
      pos[k * 3] = x - cx; pos[k * 3 + 1] = H[k]; pos[k * 3 + 2] = z - cz;
      col.set(out, k * 3);
    }
    const idx = new Uint16Array(FAR_SEG * FAR_SEG * 6);
    let o = 0;
    for (let gz = 0; gz < FAR_SEG; gz++) for (let gx = 0; gx < FAR_SEG; gx++) {
      const a = gz * N + gx;
      idx.set([a, a + N, a + 1, a + 1, a + N, a + N + 1], o); o += 6;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mats.far);
    m.position.set(cx, 0, cz);
    m.renderOrder = -0.5;
    m.frustumCulled = false;
    if (far) { far.geometry.dispose(); far.removeFromParent(); }
    far = m; farAt = [cx, cz];
    back.add(m);
    farBusy = false;
  }

  // ---------- other riders ----------
  function nameTag(text, color) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(11,14,20,0.72)';
    g.beginPath(); (g.roundRect ? g.roundRect(4, 8, 248, 48, 14) : g.rect(4, 8, 248, 48)); g.fill();
    g.fillStyle = color; g.beginPath(); g.arc(30, 32, 9, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; g.font = '700 26px -apple-system, system-ui, sans-serif'; g.textBaseline = 'middle';
    g.fillText(text, 48, 33, 196);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, fog: false }));
    sp.scale.set(2.4, 0.6, 1);
    sp.position.y = 2.25;
    return sp;
  }
  const dropBot = (b) => { b.tag.material.map.dispose(); b.tag.material.dispose(); b.rider.dispose(); };
  function addBot(cfg, d, v = 0, extra = {}) {
    const r = makeRider(THREE, { color: cfg.color, kit: cfg.kit });
    const tag = nameTag(cfg.label ?? cfg.name, cfg.color);
    r.group.add(tag);
    scene.add(r.group);
    const b = { cfg, d, v, rider: r, tag, lane: cfg.lane, ...extra };
    bots.push(b);
    return b;
  }

  // Random riders for free rides and workouts: some catch and pass you, some you reel in.
  const TRAFFIC_NAMES = ['Alex', 'Sam', 'Jordan', 'Casey', 'Riley', 'Morgan', 'Quinn', 'Avery', 'Drew', 'Kai', 'Rowan', 'Jamie', 'Sky', 'Reese', 'Emery', 'Noa', 'Luca', 'Ines', 'Tomas', 'Mira'];
  const TRAFFIC_COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#06b6d4', '#6366f1', '#a855f7', '#ec4899', '#f4f5f7', '#111827', '#84cc16'];
  const TRAFFIC_KIT = { frame: ['#2b2f36', '#f4f5f7', '#b91c1c', '#1d4ed8', '#ca8a04'], helmet: ['#f4f5f7', '#16181c', '#ef4444', '#3b82f6'], skin: ['#f3d2b8', '#e0ac84', '#c68a5e', '#a0673f', '#7a4a2a', '#4f2f1c'], hair: ['#3b2a1e', '#111827', '#a16207', '#78350f', '#d6d3d1'] };
  let trafficAt = 0, trafficT = 0, refSpeed = 7;
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  function spawnTraffic() {
    const passer = Math.random() < 0.55;
    const name = pick(TRAFFIC_NAMES.filter((n) => !bots.some((b) => b.cfg.name === n)));
    const cfg = { name, color: pick(TRAFFIC_COLORS), lane: passer ? 2.9 + Math.random() * 0.4 : 0.4 + Math.random() * 0.4,
      kit: { frame: pick(TRAFFIC_KIT.frame), helmet: pick(TRAFFIC_KIT.helmet), skin: pick(TRAFFIC_KIT.skin), hair: pick(TRAFFIC_KIT.hair) } };
    const factor = passer ? 1.16 + Math.random() * 0.2 : 0.7 + Math.random() * 0.16;
    const d = passer ? shown - 70 - Math.random() * 50 : shown + 160 + Math.random() * 160;
    addBot(cfg, Math.max(0, Math.min(path.distance - 5, d)), refSpeed * factor, { factor });
  }

  function updateBots(dt) {
    if (!showBots) { for (const b of bots) dropBot(b); bots = []; return; }
    const moving = speed > 0.5;
    if (botMode === 'race' && race) {
      if (!bots.length) for (const rv of race.riders) addBot({ name: rv.name, color: rv.color, lane: rv.lane, kit: rv.kit }, rv.d, 0, { src: rv });
      // The race moves once a second; glide each rival along at its speed in between.
      const since = Math.min(1.5, (performance.now() - tickAt) / 1000);
      for (const b of bots) {
        const want = b.src.finished !== null && b.src.d >= race.distance ? race.distance + 4 + b.src.i * 1.5 : b.src.d + b.src.v * since;
        b.d += (want - b.d) * (Math.abs(want - b.d) > 50 ? 1 : Math.min(1, dt * 3));
        b.v = b.src.v;
      }
    } else if (botMode === 'traffic') {
      if (!trafficT) refSpeed = Math.max(speed, 6);
      refSpeed += (Math.max(speed, 6) - refSpeed) * Math.min(1, dt * 0.5);
      trafficT += dt;
      if (trafficT > trafficAt && bots.length < 5) { spawnTraffic(); trafficAt = trafficT + (bots.length < 2 ? 4 : 14 + Math.random() * 22); }
      for (const b of [...bots]) {
        const g = gradeAt(course, Math.max(0, b.d));
        const want = refSpeed * b.factor * (1 - Math.max(-0.15, Math.min(0.15, g * 0.025)));
        b.v += (want - b.v) * Math.min(1, dt * 0.5);
        b.d = Math.min(path.distance, b.d + b.v * dt);
        const gap = b.d - shown;
        if (gap > 420 || gap < -260 || b.d >= path.distance) { dropBot(b); bots = bots.filter((x) => x !== b); }
      }
    } else {
      if (!bots.length) BOTS.forEach((cfg, i) => {
        const d = Math.min(path.distance, shown + [70, 30, 10][i % 3]);
        addBot({ ...cfg, label: `${cfg.name} W/kg` }, d, speedForPower(cfg.wkg * 75, gradeAt(course, d), { mass: 84 }));
      });
      for (const b of bots) {
        if (moving && b.d < path.distance) {
          const want = speedForPower(b.cfg.wkg * 75, gradeAt(course, b.d), { mass: 84 });
          b.v += (want - b.v) * Math.min(1, dt * 0.6);
          b.d = Math.min(path.distance, b.d + b.v * dt);
        } else b.v *= 0.9; // they wait when you stop, like a paused game
      }
    }
    for (const b of bots) {
      // Pull over a little when passing close to you.
      const gap = b.d - shown;
      const side = Math.abs(gap) < 3 && Math.abs(b.cfg.lane - LANE) < 1.2 ? (b.cfg.lane < LANE ? -1 : 1) * 1.3 : 0;
      b.lane += (b.cfg.lane + side - b.lane) * Math.min(1, dt * 2);
      const far = Math.abs(gap) > 400; // tiny beyond this, and each rider costs draw calls
      // Hidden while right between the camera and you, so nobody blocks your view.
      const inCam = gap < -1.2 && gap > -(camDistShown + 2);
      b.rider.group.visible = !far && !inCam;
      b.tag.visible = gap > 2;
      if (far || inCam) continue;
      placeOnRoad(b.rider.group, b.d, b.lane, 0, b.yaw ??= {});
      b.rider.setDetail?.(Math.abs(gap) < 45);
      b.rider.update(dt, { cadence: b.v > 1 ? 88 : 0, speedMps: b.v });
    }
  }

  // ---------- mini map ----------
  // The whole route from above (north up), the part you've ridden in orange, you and the pacers as dots.
  function drawMini() {
    const c = mini, dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = c.clientWidth, H = c.clientHeight;
    if (!W || !H) return;
    if (c.width !== Math.round(W * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); miniBase = null; }
    const g = c.getContext('2d');
    if (!miniBase) {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = 0; i < path.n; i++) { x0 = Math.min(x0, path.x[i]); x1 = Math.max(x1, path.x[i]); z0 = Math.min(z0, path.z[i]); z1 = Math.max(z1, path.z[i]); }
      const k = Math.min((W - 16) / (x1 - x0 || 1), (H - 16) / (z1 - z0 || 1));
      const ox = (W - (x1 - x0) * k) / 2 - x0 * k, oz = (H - (z1 - z0) * k) / 2 - z0 * k;
      miniBase = { k, ox, oz, step: Math.max(1, Math.floor(path.n / 600)) };
    }
    const { k, ox, oz, step } = miniBase;
    const X = (x) => (x * k + ox) * dpr, Z = (z) => (z * k + oz) * dpr;
    g.clearRect(0, 0, c.width, c.height);
    const line = (from, to, color, width) => {
      g.strokeStyle = color; g.lineWidth = width * dpr; g.lineJoin = 'round'; g.lineCap = 'round';
      g.beginPath();
      for (let i = from; i <= to; i += step) (i === from ? g.moveTo(X(path.x[i]), Z(path.z[i])) : g.lineTo(X(path.x[i]), Z(path.z[i])));
      g.lineTo(X(path.x[to]), Z(path.z[to]));
      g.stroke();
    };
    const me = Math.min(path.n - 1, Math.round(shown / path.step));
    line(0, path.n - 1, 'rgba(255,255,255,0.55)', 3);
    if (me > 0) line(0, me, '#f97316', 3);
    const dot = (d, color, r) => {
      const q = pathPoint(path, d);
      g.fillStyle = color; g.strokeStyle = '#fff'; g.lineWidth = 1.5 * dpr;
      g.beginPath(); g.arc(X(q.x), Z(q.z), r * dpr, 0, Math.PI * 2); g.fill(); g.stroke();
    };
    for (const b of bots) dot(b.d, b.cfg.color, 3);
    dot(shown, color, 5);
  }

  // ---------- time of day ----------
  function applyTime(mode) {
    timeMode = mode;
    if (!sky) return;
    const name = resolveTime(mode);
    const W = WEATHER[weatherMode];
    // Overcast: pull each sky colour toward its own grey (a little darker).
    const grey = (c) => { const l = (c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11) * (1 - W.grey * 0.15); return c.map((v) => v + (l - v) * W.grey); };
    const L0 = LOOKS[name];
    const L = { ...L0, top: grey(L0.top), mid: grey(L0.mid), hor: grey(L0.hor), glow: L0.glow.map((v) => v * W.glow) };
    const u = sky.userData.mat.uniforms;
    u.top.value.set(...L.top); u.mid.value.set(...L.mid); u.hor.value.set(...L.hor); u.glow.value.set(...L.glow);
    u.stars.value = (L.stars ?? 0) * (1 - W.grey);
    // Sun keeps its compass direction; only its height changes.
    const az = Math.atan2(SUN[2], SUN[0]), el = (L.sunEl * Math.PI) / 180;
    const dir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
    u.sun.value.copy(dir);
    const fog = new THREE.Color(...L.hor);
    scene.fog.color.copy(fog); back.background = fog;
    scene.fog.density = (L.fog ?? 0.00026) * W.fog;
    for (const l of lights) {
      l.hemi.color.set(L.hemi[0]); l.hemi.groundColor.set(L.hemi[1]); l.hemi.intensity = L.hemi[2];
      l.sun.color.set(L.light[0]); l.sun.intensity = L.light[1] * W.sun;
      l.hemi.intensity *= 1 + (1 - W.sun) * 0.35; // flatter, more even light under cloud
      l.sun.position.copy(dir).multiplyScalar(10).setY(Math.max(0.15, dir.y) * 10);
    }
    sky.userData.cloudMat.emissive.set(L.cloud); sky.userData.cloudMat.color.set(L.cloudColor ?? '#ffffff');
    sky.userData.cloudMat.emissive.lerp(new THREE.Color(...L.hor), W.grey * 0.6);
    for (const c of sky.children) if (c.isGroup) c.visible = !W.hideClouds;
    if (W.rain && !rain) rain = makeRain();
    if (rain) rain.visible = !!W.rain;
  }

  // Rain: short streaks in a box that follows the camera, falling and wrapping.
  const RAIN_N = 1400, RAIN_BOX = [36, 18, 36];
  function makeRain() {
    const pos = new Float32Array(RAIN_N * 6);
    const seed = new Float32Array(RAIN_N * 3);
    for (let i = 0; i < RAIN_N; i++) { seed[i * 3] = Math.random(); seed[i * 3 + 1] = Math.random(); seed[i * 3 + 2] = Math.random(); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.LineBasicMaterial({ color: '#c8d4e2', transparent: true, opacity: 0.45, fog: false, depthWrite: false });
    const lines = new THREE.LineSegments(geo, mat);
    lines.frustumCulled = false;
    lines.userData = { seed, fall: 0 };
    disposables.push(geo, mat);
    scene.add(lines);
    return lines;
  }
  function updateRain(dt) {
    if (!rain?.visible) return;
    const { seed } = rain.userData;
    rain.userData.fall = (rain.userData.fall + dt * 9) % RAIN_BOX[1];
    const pos = rain.geometry.attributes.position.array;
    const [bx, by, bz] = RAIN_BOX, c = camera.position, f = rain.userData.fall;
    // Wrap each streak into the box around the camera so it never runs out.
    const wrap = (v, size, at) => at - size / 2 + ((((v - at + size / 2) % size) + size) % size);
    for (let i = 0; i < RAIN_N; i++) {
      const x = wrap(seed[i * 3] * bx, bx, c.x), z = wrap(seed[i * 3 + 2] * bz, bz, c.z);
      const y = c.y - by / 2 + ((((seed[i * 3 + 1] * by - f) % by) + by) % by);
      const o = i * 6;
      pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
      pos[o + 3] = x + 0.04; pos[o + 4] = y + 0.7; pos[o + 5] = z;
    }
    rain.geometry.attributes.position.needsUpdate = true;
  }

  // ---------- setup ----------
  const ready = (async () => {
    THREE = await loadThree();
    if (destroyed) return;
    path = buildPath(course);
    index = roadIndex(path);
    proj = path.proj;
    real = await prepareReal().catch(() => false);
    if (destroyed) return;
    if (!real) ground = terrain(path, index);

    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(LEVELS[level].ratio);
    renderer.setSize(container.clientWidth || 300, container.clientHeight || 200);
    renderer.domElement.className = 'wv-canvas';
    container.append(renderer.domElement);
    scene = new THREE.Scene();
    const fogColor = new THREE.Color(0.80, 0.89, 0.96).convertSRGBToLinear();
    scene.fog = new THREE.FogExp2(fogColor, 0.00026);
    scene.background = fogColor;
    camera = new THREE.PerspectiveCamera(58, 1, 0.5, 40000);
    // Two passes: the horizon (sky, clouds, coarse far terrain) first, then the
    // detailed world near you drawn over it, so the coarse terrain can't poke through.
    back = new THREE.Scene();
    back.fog = scene.fog;
    back.background = fogColor;
    for (const sc of [scene, back]) {
      const hemi = new THREE.HemisphereLight(0xd8ecff, 0x5d6b45, 1.25);
      sunLight = new THREE.DirectionalLight(0xfff1d8, 2.1);
      sunLight.position.set(...SUN);
      sc.add(hemi, sunLight);
      lights.push({ hemi, sun: sunLight });
    }
    scene.background = null;
    renderer.autoClear = false;
    mats.terrain = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, map: groundTexture() });
    mats.scenery = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    mats.far = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    mats.road = new THREE.MeshLambertMaterial({ map: roadTexture(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
    mats.pole = new THREE.MeshLambertMaterial({ color: '#e6e6e6' });
    mats.archLeg = new THREE.MeshLambertMaterial({ color: '#1f2937', flatShading: true });
    disposables.push(...Object.values(mats));
    sky = makeSky();
    back.add(sky);
    applyTime(timeMode);
    arch(0, 'START', '#ea580c');
    arch(path.distance, 'FINISH', '#0f766e');
    // A banner at the foot and the top of each climb.
    const climbOpts = course.id === 'intentio-world-loop' ? { minGain: 25 } : {};
    detectClimbs(course, climbOpts).forEach((c, i, all) => {
      const len = units === 'mi' ? `${(c.length / 1609.344).toFixed(1)} mi` : `${(c.length / 1000).toFixed(1)} km`;
      arch(c.start, `CLIMB ${i + 1}/${all.length} · ${len} · ${c.avgGrade.toFixed(1)}%`, '#b91c1c');
      if (c.end < path.distance - 30) arch(c.end, `SUMMIT ${i + 1}`, '#7c3aed');
    });
    for (const t of path.turns) turnaround(t);
    rider = makeRider(THREE, { color, kit });
    scene.add(rider.group);

    resize();
    // Build what's right around the start before showing anything.
    const p0 = pathPoint(path, 0, LANE);
    plan(p0.x, p0.z, p0.tx, p0.tz);
    const near = buildQueue.filter((t) => t.pri < 500);
    if (real) await Promise.race([Promise.all(near.map((t) => new Promise((r) => { const iv = setInterval(() => { if (t.state !== 'fetching') { clearInterval(iv); r(); } }, 50); }))), new Promise((r) => setTimeout(r, 6000))]);
    for (const t of buildQueue.filter((q) => q.pri < 500)) buildOne(t);
    while (sceneryJobs.length) sceneryJobs.shift()();
    if (showFps) { fpsEl = document.createElement('div'); fpsEl.className = 'wv-fps'; container.append(fpsEl); }
    buildFar(p0.x, p0.z);
    if (destroyed) return;
    if (new URLSearchParams(location.search).has('demo')) window.intentioWorld = { get bots() { return bots.map((b) => [b.cfg.name, Math.round(b.d), b.v.toFixed(1), b.rider.group.visible]); }, scene, back, camera, renderer, path, real, get shown() { return shown; }, perfLog, get calls() { return renderer.info.render.calls; }, get tris() { return renderer.info.render.triangles; }, jump(d) { jumpBy += d - dist; dist = shown = d; camPos.set = false; },
      // Testing: how far the ground mesh sits above the road surface at distance d (positive = ground pokes through).
      probe(d, lane = LANE) {
        const ray = new THREE.Raycaster(), p = pathPoint(path, d, lane);
        ray.set(new THREE.Vector3(p.x, p.y + 50, p.z), new THREE.Vector3(0, -1, 0)); ray.camera = camera;
        const hits = ray.intersectObjects(scene.children, true).filter((h) => h.object.material === mats.terrain);
        return hits.length ? hits[0].point.y - (p.y + 0.06) : null;
      } };
    raf = requestAnimationFrame(frame);
  })();
  ready.catch((err) => onError?.(err));

  function buildOne(t) {
    buildQueue = buildQueue.filter((q) => q !== t);
    if (tiles.get(`${t.i},${t.j}`) !== t || t.state === 'ready') return;
    try {
      const t0 = performance.now();
      const old = t.mesh;
      t.mesh = buildTile(t.i, t.j);
      perfLog.tiles.push(performance.now() - t0);
      scene.add(t.mesh);
      if (old) disposeGroup(old);
      t.builtAt = performance.now();
      if (t.mesh.userData.scenery) sceneryJobs.push(t.mesh.userData.scenery);
    } catch (err) { console.warn('World tile failed', err); }
    t.state = 'ready';
  }

  // Stand a rider on the road at distance d: on the two wheel contact points (±0.5 m),
  // pitched to the slope, facing along the smoothly interpolated road direction (the
  // line between wheel points turns in steps at each path sample, which looked choppy).
  function placeOnRoad(obj, d, lane, lean = 0, st = null) {
    const m = pathPoint(path, d, lane), w1 = pathPoint(path, d - 0.5, lane), w2 = pathPoint(path, d + 0.5, lane);
    let yaw = Math.atan2(m.tx, m.tz);
    if (st) { st.yaw = st.yaw === undefined ? yaw : st.yaw + turn(st.yaw, yaw) * 0.35; yaw = st.yaw; }
    obj.position.set(m.x, (w1.y + w2.y) / 2 + 0.06, m.z);
    obj.rotation.set(-Math.atan2(w2.y - w1.y, Math.hypot(w2.x - w1.x, w2.z - w1.z) || 1), yaw, -lean, 'YXZ');
  }
  const riderYaw = {}, ghostYaw = {};

  // ---------- per frame ----------
  const turn = (a, b) => ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (document.hidden || !renderer) return;
    if (now - lastFrame < LEVELS[level].frameMs) return;
    const dt = Math.min(0.1, (now - (lastFrame || now - 16)) / 1000);
    const steps = dt / 0.033;
    const k = (b) => 1 - (1 - b) ** steps;
    lastFrame = now;
    if (!perfStart) perfStart = now;
    perfFrames++;
    if (now - perfStart > 3000) {
      const fps = (perfFrames * 1000) / (now - perfStart);
      const target = 1000 / LEVELS[level].frameMs;
      perfSlow = fps < target * 0.7 ? perfSlow + 1 : 0;
      perfFast = fps > target * 0.92 ? perfFast + 1 : 0;
      const setLevel = (l) => { level = l; perfSlow = perfFast = 0; VIEW = LEVELS[l].view; renderer.setPixelRatio(LEVELS[l].ratio); resize(); };
      if (gfx === 'auto' && perfSlow >= 2 && level < LEVELS.length - 1) setLevel(level + 1);
      else if (gfx === 'auto' && perfFast >= 10 && level > topLevel) setLevel(level - 1); // 30 s of headroom: step back up
      if (fpsEl) fpsEl.textContent = `${Math.round(fps)} fps · ${['high', 'medium', 'medium-low', 'low'][level]}${gfx === 'auto' ? ' (auto)' : ''}`;
      perfStart = now; perfFrames = 0;
    }

    // Glide between 1 s readings at the current speed.
    const ahead = Math.min(1.5, (now - tickAt) / 1000) * speed;
    const target = Math.min(path.distance, dist + ahead);
    shown += (target - shown) * (Math.abs(target - shown) > 200 ? 1 : k(0.35));

    // Stand the bike on its two wheel contact points (±0.5 m), pitched to the road.
    const p = pathPoint(path, shown, LANE);
    const v = speed;
    const wantLean = Math.max(-0.35, Math.min(0.35, Math.atan((v * v * curvatureAt(path, shown + 3)) / 9.81)));
    lean += (wantLean - lean) * k(0.12);
    placeOnRoad(rider.group, shown, LANE, lean, riderYaw);
    rider.update(dt, { cadence, speedMps: v, effort });

    if (ghostDist !== null) {
      if (!ghostRider) { ghostRider = makeRider(THREE, { ghost: true }); scene.add(ghostRider.group); }
      placeOnRoad(ghostRider.group, ghostDist, LANE - 1.4, 0, ghostYaw);
      ghostRider.update(dt, { cadence: null, speedMps: v });
    } else if (ghostRider) { ghostRider.dispose(); ghostRider = null; }
    updateBots(dt);
    updateRain(dt);
    if (mini && now - miniAt > 500) { miniAt = now; drawMini(); }

    // Chase camera: on the road behind you, a little above, looking past you up the road.
    camDistShown += (camDist - camDistShown) * k(0.2);
    const behind = pathPoint(path, shown - camDistShown, LANE * 0.6);
    const hgt = 1.75 + camDistShown * 0.2;
    let cy = Math.max(behind.y, p.y - 0.5) + hgt;
    cy = Math.max(cy, ground.height(behind.x, behind.z) + 1.2);
    if (!camPos.set) Object.assign(camPos, { x: behind.x, y: cy, z: behind.z, set: true });
    const kc = k(0.18);
    camPos.x += (behind.x - camPos.x) * kc; camPos.y += (cy - camPos.y) * kc; camPos.z += (behind.z - camPos.z) * kc;
    camera.position.set(camPos.x, camPos.y, camPos.z);
    const look = pathPoint(path, shown + 8 + camDistShown * 0.6, LANE * 0.5);
    camera.lookAt(lerp(p.x, look.x, 0.6), lerp(p.y + 1.1, look.y + 1.2, 0.5), lerp(p.z, look.z, 0.6));
    sky.position.copy(camera.position);

    if (now - lastPlan > 300) {
      lastPlan = now;
      const fwd = pathPoint(path, shown + 30), bk = pathPoint(path, shown - 30);
      let fx = fwd.x - bk.x, fz = fwd.z - bk.z; const L = Math.hypot(fx, fz) || 1; fx /= L; fz /= L;
      plan(p.x, p.z, fx, fz);
      if (!farBusy && (!farAt || Math.hypot(farAt[0] - p.x, farAt[1] - p.z) > 1500)) buildFar(p.x, p.z);
    }
    // Build tiles within a small time budget so the ride never stutters.
    const t0 = performance.now();
    while ((buildQueue.length || sceneryJobs.length) && performance.now() - t0 < 5) {
      if (sceneryJobs.length && (!buildQueue.length || buildQueue[0].pri > 300)) sceneryJobs.shift()(); else buildOne(buildQueue[0]);
    }

    renderer.clear();
    renderer.render(back, camera);
    renderer.clearDepth();
    renderer.render(scene, camera);
    // Photos (best moments): copied right after drawing, before the browser shows
    // and clears the frame, so the renderer doesn't need preserveDrawingBuffer.
    if (shotWaiters.length) { const w = shotWaiters; shotWaiters = []; for (const fn of w) fn(renderer.domElement); }
  }

  function resize() {
    if (!renderer) return;
    const w = container.clientWidth || 300, h = container.clientHeight || 200;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.fov = w / h < 1 ? 70 : 58; // wider in portrait
    // Keep you above the number tiles: shift the picture up by half the overlay.
    if (bottomInset) camera.setViewOffset(w, h, 0, bottomInset * 0.45, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }

  return {
    kind: 'world',
    ready,
    update(distance, speedKmh, rpm, effortLevel) {
      effort = effortLevel ?? 1;
      distance = Math.min(path?.distance ?? Infinity, distance + jumpBy);
      if (distance < dist - 50) shown = distance;
      dist = distance;
      speed = Math.max(0, (speedKmh ?? 0) / 3.6);
      cadence = rpm ?? null;
      tickAt = performance.now();
    },
    setMode() {}, setBase() {}, setScenery() {},
    setGhost(d) { ghostDist = d ?? null; },
    setTime(mode) { applyTime(mode); },
    setWeather(mode) { weatherMode = WEATHER[mode] ? mode : 'clear'; applyTime(timeMode); },
    setBots(on) { showBots = on; },
    setMinimap(canvas) { mini = canvas; miniBase = null; },
    setBottomInset(px) { bottomInset = px; resize(); },
    resize,
    /** A JPEG of the next frame (just the 3D world, no number tiles), or null. */
    snapshot({ maxWidth = 1600, quality = 0.86 } = {}) {
      if (!renderer || destroyed) return Promise.resolve(null);
      return new Promise((resolve) => {
        const grab = (src) => {
          clearTimeout(timer);
          try {
            const s = Math.min(1, maxWidth / src.width);
            const c = document.createElement('canvas');
            c.width = Math.round(src.width * s); c.height = Math.round(src.height * s);
            if (!c.width || !c.height) { resolve(null); return; }
            c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
            c.toBlob((b) => resolve(b), 'image/jpeg', quality);
          } catch { resolve(null); }
        };
        // No frame coming (app in the background, view closed): give up.
        const timer = setTimeout(() => { shotWaiters = shotWaiters.filter((f) => f !== grab); resolve(null); }, 1500);
        shotWaiters.push(grab);
      });
    },
    zoomBy(delta) {
      camDist = Math.min(30, Math.max(3.5, camDist * 2 ** -delta));
      onZoom?.('world', camDist);
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      if (!renderer) return;
      for (const sc of [scene, back]) sc.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      for (const d of disposables) d.dispose?.();
      rider?.dispose(); ghostRider?.dispose();
      for (const b of bots) dropBot(b);
      renderer.dispose();
      renderer.forceContextLoss?.();
      renderer.domElement.remove();
      fpsEl?.remove();
      renderer = null;
    },
  };
}
