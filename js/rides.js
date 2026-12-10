// Saved rides: summary maths (pure) and IndexedDB storage (browser only).
import { currentUser, rideUser, markDeleted } from './users.js?v=1796909026';
import { kcalFromKj } from './workouts.js?v=1796909026';
import { unpackSamples } from './garmin.js?v=1796909026';
import { dbName } from './env.js?v=1796909026';

// Laps: one per workout interval, from the interval index stored on each sample.
export function lapsFromSamples(samples) {
  const laps = [];
  samples.forEach((s, i) => {
    const last = laps[laps.length - 1];
    if (!last || s.iv !== samples[i - 1].iv) laps.push({ startIndex: i, endIndex: i });
    else last.endIndex = i;
  });
  return laps;
}

export function normalizedPower(powers) {
  if (powers.length < 30) return undefined;
  const rolling = [];
  let sum = 0;
  for (let i = 0; i < powers.length; i++) {
    sum += powers[i];
    if (i >= 30) sum -= powers[i - 30];
    if (i >= 29) rolling.push(sum / 30);
  }
  const mean4 = rolling.reduce((a, p) => a + p ** 4, 0) / rolling.length;
  return Math.round(mean4 ** 0.25);
}

export function summarize(samples, ftp) {
  const powers = samples.map((s) => s.power ?? 0);
  const hrs = samples.map((s) => s.heartRate).filter((v) => v > 0);
  const cads = samples.map((s) => s.cadence).filter((v) => v > 0);
  const avg = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : undefined);
  const np = normalizedPower(powers);
  const duration = samples.length;
  const intensityFactor = np && ftp ? np / ftp : undefined;
  return {
    duration,
    avgPower: avg(powers),
    maxPower: powers.length ? Math.round(Math.max(...powers)) : undefined,
    normalizedPower: np,
    avgHeartRate: avg(hrs),
    maxHeartRate: hrs.length ? Math.max(...hrs) : undefined,
    avgCadence: avg(cads),
    kilojoules: Math.round(powers.reduce((a, p) => a + p, 0) / 1000),
    kcal: kcalFromKj(powers.reduce((a, p) => a + (p > 0 ? p : 0), 0) / 1000),
    distanceKm: samples.length ? Math.round((samples[samples.length - 1].distance ?? 0) / 100) / 10 : 0,
    tss: intensityFactor ? Math.round((duration * np * intensityFactor) / (ftp * 3600) * 100) : undefined,
  };
}

export function fitFilename(ride) {
  const d = new Date(ride.startedAt);
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  const name = ride.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'ride';
  return `Intentio_${stamp}_${name}.fit`;
}

// ---- IndexedDB ----
const DB = dbName('intentio'); // the test app has its own database (env.js)
const STORE = 'rides';
/** Database version and stores; testmode.js copies these from the live app to the test app. */
export const DB_VERSION = 4;
export const DB_STORES = ['rides', 'courses', 'streams', 'photos'];

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('rides')) db.createObjectStore('rides', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('courses')) db.createObjectStore('courses', { keyPath: 'id' });
      // Second-by-second data of imported rides: kept on this device only (never synced).
      if (!db.objectStoreNames.contains('streams')) db.createObjectStore('streams', { keyPath: 'id' });
      // Best-moment photos of rides (see moments.js): this device only (never synced).
      if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn, store = STORE) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const result = fn(t.objectStore(store));
    t.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
    t.onerror = () => reject(t.error);
  });
}

const tell = (name) => { if (typeof window !== 'undefined') window.dispatchEvent(new Event(name)); };
export async function saveRide(ride) {
  const r = await tx('readwrite', (s) => s.put({ user: currentUser(), ...ride }));
  tell('intentio:ride-saved'); // sync picks this up
  return r;
}
export async function deleteRide(id) {
  markDeleted('rides', id); // so sync removes it from your other devices too
  await tx('readwrite', (s) => s.delete(id));
  await tx('readwrite', (s) => s.delete(id), 'streams').catch(() => {});
  await deletePhotos(id).catch(() => {});
  tell('intentio:deleted');
}

// ---- Best-moment photos (device only) ----
// Kept as bytes rather than Blobs: older iPad WebKit can't store Blobs in IndexedDB.
/** photos: { kind: Blob } */
export async function savePhotos(rideId, photos) {
  const items = await Promise.all(Object.entries(photos).map(async ([kind, blob]) => ({
    id: `${rideId}:${kind}`, ride: rideId, kind, type: blob.type || 'image/jpeg', data: await blob.arrayBuffer(),
  })));
  if (items.length) await tx('readwrite', (s) => { for (const it of items) s.put(it); }, 'photos');
}
/** { kind: Blob } for a ride ({} if this device took none). */
export async function getPhotos(rideId) {
  const all = await tx('readonly', (s) => s.getAll(IDBKeyRange.bound(`${rideId}:`, `${rideId}:\uffff`)), 'photos');
  return Object.fromEntries(all.map((p) => [p.kind, new Blob([p.data], { type: p.type })]));
}
export const deletePhotos = (rideId) => tx('readwrite', (s) => s.delete(IDBKeyRange.bound(`${rideId}:`, `${rideId}:\uffff`)), 'photos');

// ---- Imported rides (Garmin history) ----
/** Save an imported ride and its stream in one go; no sync event (the import sends one at the end). */
export async function saveImported(ride, stream, { replaceId = null } = {}) {
  const db = await open();
  await new Promise((resolve, reject) => {
    const t = db.transaction(['rides', 'streams'], 'readwrite');
    if (replaceId) { t.objectStore('rides').delete(replaceId); t.objectStore('streams').delete(replaceId); }
    t.objectStore('rides').put({ user: currentUser(), ...ride });
    if (stream) t.objectStore('streams').put(stream);
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error('Storage is full'));
  });
  if (replaceId) markDeleted('rides', replaceId);
}
export const importDone = () => tell('intentio:ride-saved');
export const getStream = (id) => tx('readonly', (s) => s.get(id), 'streams');
/** Remove every imported ride of the current rider. Returns how many. */
export async function deleteImported(source = 'garmin') {
  const me = currentUser();
  const all = (await tx('readonly', (s) => s.getAll())).filter((r) => r.source === source && rideUser(r) === me);
  for (const r of all) markDeleted('rides', r.id);
  const db = await open();
  await new Promise((resolve, reject) => {
    const t = db.transaction(['rides', 'streams'], 'readwrite');
    for (const r of all) { t.objectStore('rides').delete(r.id); t.objectStore('streams').delete(r.id); }
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
  tell('intentio:deleted');
  return all.length;
}
// Sync's own writes: stored exactly as given, with no events.
export const putRaw = (item, store = STORE) => tx('readwrite', (s) => s.put(item), store);
export async function deleteRaw(id, store = STORE) {
  await tx('readwrite', (s) => s.delete(id), store);
  if (store === STORE) await deletePhotos(id).catch(() => {});
}
/** A ride with its samples (imported rides get theirs from the stream, if this device has it). */
export async function getRide(id) {
  const ride = await tx('readonly', (s) => s.get(id));
  if (!ride || ride.samples || !ride.hasStream) return ride;
  const stream = await getStream(id).catch(() => null);
  return { ...ride, samples: unpackSamples(stream), track: stream?.track ?? null, streamHere: !!stream };
}
export async function listRides() {
  const me = currentUser();
  const all = (await tx('readonly', (s) => s.getAll())).filter((r) => rideUser(r) === me);
  // Keep the list light: drop samples.
  return all.map(({ samples, ...rest }) => rest).sort((a, b) => b.startedAt - a.startedAt);
}

// Every ride with its samples (for ghosts, progress and backups).
export async function listRidesFull({ allRiders = false } = {}) {
  const all = await tx('readonly', (s) => s.getAll());
  const me = currentUser();
  return allRiders ? all : all.filter((r) => rideUser(r) === me);
}

// Power zones as % of FTP (Coggan-style, matching the chart colours).
export const POWER_ZONES = [
  { zone: 1, name: 'Recovery', upTo: 0.6 },
  { zone: 2, name: 'Endurance', upTo: 0.76 },
  { zone: 3, name: 'Tempo', upTo: 0.9 },
  { zone: 4, name: 'Threshold', upTo: 1.05 },
  { zone: 5, name: 'VO2 max', upTo: 1.2 },
  { zone: 6, name: 'Anaerobic', upTo: Infinity },
];

export function powerZone(watts, ftp) {
  if (!(watts > 0) || !ftp) return null;
  return POWER_ZONES.find((z) => watts / ftp < z.upTo).zone;
}

export function timeInPowerZones(samples, ftp) {
  const out = POWER_ZONES.map(() => 0);
  for (const s of samples) {
    const z = powerZone(s.power, ftp);
    if (z) out[z - 1] += 1;
  }
  return out;
}

// Per-lap averages for the lap table.
export function lapStats(samples, laps) {
  const avg = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : undefined);
  return laps.map((lap, i) => {
    const part = samples.slice(lap.startIndex, lap.endIndex + 1);
    const vals = (k, pos = false) => part.map((s) => s[k]).filter((v) => v !== undefined && v !== null && (!pos || v > 0));
    return {
      index: i + 1,
      iv: part[0]?.iv,
      duration: part.length,
      avgPower: avg(vals('power')),
      avgTarget: avg(vals('target', true)),
      avgHeartRate: avg(vals('heartRate', true)),
      maxHeartRate: vals('heartRate', true).length ? Math.max(...vals('heartRate', true)) : undefined,
      avgCadence: avg(vals('cadence', true)),
    };
  });
}

export const saveCourse = (c) => tx('readwrite', (s) => s.put(c), 'courses');
export async function deleteCourse(id) {
  markDeleted('courses', id);
  await tx('readwrite', (s) => s.delete(id), 'courses');
  tell('intentio:deleted');
}
export const getCourse = (id) => tx('readonly', (s) => s.get(id), 'courses');
export async function listCourses() {
  const all = await tx('readonly', (s) => s.getAll(), 'courses');
  return all.sort((a, b) => b.addedAt - a.addedAt);
}
