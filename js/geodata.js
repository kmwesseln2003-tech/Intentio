// Free, keyless map data for the ride world, fetched as web map tiles:
//   elevation from AWS Terrain Tiles (terrarium PNGs, Mapzen) and ground colour from
//   Esri World Imagery, shrunk to a few pixels per tile so it reads as "what grows here".
// Tiles load on demand around the rider and are kept in a small cache.
import { tileXY, terrarium } from './world.js?v=1796907567';

const DEM_URL = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const IMG_URL = (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

let canvas = null;
function pixels(url, size) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        canvas ??= document.createElement('canvas');
        canvas.width = size; canvas.height = size;
        const g = canvas.getContext('2d', { willReadFrequently: true });
        g.imageSmoothingEnabled = true;
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, 0, 0, size, size);
        resolve(g.getImageData(0, 0, size, size).data);
      } catch (err) { reject(err); }
    };
    img.onerror = () => reject(new Error(`tile failed: ${url}`));
    img.src = url;
  });
}

/** A set of map tiles at one zoom: request(), sample(lat, lon), ensure(bounds). */
class TileSet {
  constructor({ url, z, size, channels, decode, cap }) {
    Object.assign(this, { url, z, size, channels, decode, cap });
    this.tiles = new Map();
    this.queue = [];
    this.active = 0;
  }

  request(tx, ty) {
    const n = 2 ** this.z;
    tx = ((tx % n) + n) % n;
    if (ty < 0 || ty >= n) return Promise.resolve(null);
    const k = `${tx}/${ty}`;
    let t = this.tiles.get(k);
    // A tile that failed (a Wi-Fi blip) is tried again after a while, instead of leaving
    // that patch of the world made-up for the rest of the ride.
    if (t?.failed && performance.now() - t.failedAt > 15000) { this.tiles.delete(k); t = null; }
    if (!t) {
      t = { data: null, failed: false, used: performance.now() };
      t.promise = new Promise((resolve) => this.queue.push(() => {
        this.active++;
        pixels(this.url(this.z, tx, ty), this.size)
          .then((px) => { t.data = this.decode(px); })
          .catch(() => { t.failed = true; t.failedAt = performance.now(); })
          .finally(() => { this.active--; resolve(t.data); this.pump(); });
      }));
      this.tiles.set(k, t);
      this.trim();
      this.pump();
    }
    t.used = performance.now();
    return t.promise;
  }

  pump() {
    while (this.active < 6 && this.queue.length) this.queue.shift()();
  }

  trim() {
    if (this.tiles.size <= this.cap) return;
    const old = [...this.tiles.entries()].filter(([, t]) => t.data || t.failed).sort((a, b) => a[1].used - b[1].used);
    for (const [k] of old.slice(0, this.tiles.size - this.cap)) this.tiles.delete(k);
  }

  /** Load every tile touching a lat/lon box. Resolves when all have loaded or failed. */
  ensure(lat0, lon0, lat1, lon1) {
    const [ax, ay] = tileXY(Math.max(lat0, lat1), Math.min(lon0, lon1), this.z);
    const [bx, by] = tileXY(Math.min(lat0, lat1), Math.max(lon0, lon1), this.z);
    const jobs = [];
    for (let x = Math.floor(ax); x <= Math.floor(bx); x++) for (let y = Math.floor(ay); y <= Math.floor(by); y++) jobs.push(this.request(x, y));
    return Promise.all(jobs);
  }

  /** Bilinear sample; null when the tile isn't loaded. Returns a number (1 channel) or [r, g, b]. */
  sample(lat, lon, out) {
    const [fx, fy] = tileXY(lat, lon, this.z);
    const tx = Math.floor(fx), ty = Math.floor(fy);
    const t = this.tiles.get(`${tx}/${ty}`);
    if (!t?.data) return null;
    const S = this.size;
    const px = Math.min(S - 1.001, Math.max(0, (fx - tx) * S - 0.5)), py = Math.min(S - 1.001, Math.max(0, (fy - ty) * S - 0.5));
    const i = Math.floor(px), j = Math.floor(py), u = px - i, v = py - j;
    const C = this.channels, d = t.data;
    const at = (x, y, c) => d[(y * S + x) * C + c];
    const bil = (c) => {
      const a = at(i, j, c), b = at(i + 1, j, c), e = at(i, j + 1, c), f = at(i + 1, j + 1, c);
      return a + (b - a) * u + (e - a) * v + (a - b - e + f) * u * v;
    };
    if (C === 1) return bil(0);
    out ??= [0, 0, 0];
    out[0] = bil(0); out[1] = bil(1); out[2] = bil(2);
    return out;
  }
}

function decodeDem(px) {
  const out = new Float32Array(px.length / 4);
  for (let i = 0, k = 0; i < px.length; i += 4, k++) out[k] = terrarium(px[i], px[i + 1], px[i + 2]);
  return out;
}
function decodeRgb(px) {
  const out = new Uint8Array((px.length / 4) * 3);
  for (let i = 0, k = 0; i < px.length; i += 4, k += 3) { out[k] = px[i]; out[k + 1] = px[i + 1]; out[k + 2] = px[i + 2]; }
  return out;
}

/** Elevation tiles: z13 (~10–19 m) near the rider, z12 for the route, z10 for the horizon. */
export const demTiles = (z, cap = 40) => new TileSet({ url: DEM_URL, z, size: 256, channels: 1, decode: decodeDem, cap });
/** Ground colour tiles, shrunk to 64 px (~20 m per pixel at z14). */
export const colorTiles = (z, cap = 200) => new TileSet({ url: IMG_URL, z, size: 64, channels: 3, decode: decodeRgb, cap });
