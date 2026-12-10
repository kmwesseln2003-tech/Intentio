// Sync between devices through private GitHub Gists in the rider's own account.
//
// Layout (all secret gists):
//   index gist  "Intentio sync"            intentio-sync.json: settings (with change times),
//                                          deleted ids, and which gist holds which ride.
//   ride gists  "Intentio rides YYYY-MM"   one file per ride, gzip + base64.
//   course gist "Intentio courses"         one file per imported course.
// Rides are split by month so a sync only downloads the months that have something new,
// and uploading a ride only rewrites that month's gist.
//
// Merging: rides and courses are a union by id (a deletion on either device wins and is
// remembered). Each setting keeps the value that was changed most recently, using change
// times recorded below. A device's first sync takes the cloud's settings, so a fresh
// phone can't overwrite the iPad's FTP with defaults.
import { listRidesFull, listCourses, putRaw, deleteRaw } from './rides.js?v=1796908954';
import { listUsers, MAIN, TOMB_KEY, readTombs } from './users.js?v=1796908954';
import { TEST, storageKeys } from './env.js?v=1796908954';

const API = 'https://api.github.com';
// The test app keeps its own gists (see env.js), so testing never touches real ride data.
const INDEX_FILE = TEST ? 'intentio-test-sync.json' : 'intentio-sync.json';
const DESC_PREFIX = TEST ? 'Intentio TEST' : 'Intentio';
const INDEX_DESC = `${DESC_PREFIX} sync (settings and ride index)`;
const FORMAT = 'intentio-sync';
const TOKEN_KEY = 'intentio.sync.token';
const GIST_KEY = 'intentio.sync.gist';
const META_KEY = 'intentio.sync.meta';  // { key: change time } for synced settings
const LAST_KEY = 'intentio.sync.last';  // { at, rides, courses } of the last good sync
const PROGRESS_KEY = 'intentio.sync.progress'; // gists made by a sync that didn't finish
const BASE_KEY = 'intentio.sync.base'; // the cloud's ride/course index as of our last sync
const USERS_KEY = 'intentio.users';
const COURSES = 'courses';

// ---- Which settings travel ----
// Device-only: the sync's own keys (token!), the course library cache, who's riding on
// this device, and graphics quality (an iPad and a phone want different settings).
const LOCAL_ONLY = new Set(['intentio.repoCourses', 'intentio.activeUser', 'intentio.gfx', 'intentio.gfxFps']);
export const syncable = (k) => typeof k === 'string' && k.startsWith('intentio.') && !k.startsWith('intentio.sync.') && !LOCAL_ONLY.has(k);

// ---- Pure merge helpers (tested in test/sync.test.js) ----

/** Newest change wins per key. Entries are { v: string|null (null = removed), t }. */
export function mergeSettings(local, remote, { remoteFirst = false } = {}) {
  const out = {};
  for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const l = local[k], r = remote[k];
    if (!r) out[k] = l;
    else if (!l) out[k] = r;
    else if (remoteFirst) out[k] = r;
    else out[k] = r.t > l.t ? r : l;
  }
  return out;
}

/** Rider list: union by id. Shared riders take their details from the newer list. */
export function mergeUsers(local, remote, { localT = 0, remoteT = 0, removed = {} } = {}) {
  const [newer, older] = remoteT > localT ? [remote, local] : [local, remote];
  const out = [...newer];
  for (const u of older) if (!out.some((x) => x.id === u.id)) out.push(u);
  return out.filter((u) => u.id === MAIN || !removed[u.id]);
}

/** Deleted ids: { rides: { id: time }, courses, users } — union, latest time. */
export function mergeTombs(a = {}, b = {}) {
  const out = {};
  for (const kind of new Set([...Object.keys(a), ...Object.keys(b)])) {
    out[kind] = { ...a[kind] };
    for (const [id, t] of Object.entries(b[kind] ?? {})) out[kind][id] = Math.max(out[kind][id] ?? 0, t);
  }
  return out;
}

// Imported history (light: summaries, no samples) goes in one gist per quarter, so
// years of Garmin rides don't turn into hundreds of gists.
export const rideShard = (ride) => {
  const iso = new Date(ride.startedAt).toISOString();
  if (ride.source === 'garmin') return `garmin-${iso.slice(0, 4)}-Q${Math.ceil(Number(iso.slice(5, 7)) / 3)}`;
  return iso.slice(0, 7);
};

function hash(str) { // FNV-1a, enough to notice an edit
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
/** A cheap fingerprint of a ride (rides are rarely edited; hashing every sample would be slow). */
export const rideSig = (r) => hash(`${r.updatedAt ?? 0}|${r.name}|${r.samples?.length ?? 0}|${r.user ?? ''}|${JSON.stringify(r.summary ?? {})}`);
export const courseSig = (c) => hash(JSON.stringify(c));

/**
 * Plan one shard (a month of rides, or the courses). local/remote/base: { id: fingerprint },
 * where base is what both sides agreed on at this device's last sync. removed: { id: time }.
 * fetch: take the cloud's copy (new to this device, or changed only in the cloud).
 * upload: send ours (new here, or changed here). conflict: changed on both, newest edit wins.
 */
export function planShard(local, remote, base = {}, removed = {}) {
  const fetch = [], upload = [], conflict = [], drop = [];
  for (const [id, sig] of Object.entries(remote)) {
    if (removed[id]) { drop.push(id); continue; }
    if (!(id in local)) fetch.push(id);
    else if (local[id] !== sig) {
      const mineChanged = local[id] !== base[id], theirsChanged = sig !== base[id];
      if (mineChanged && theirsChanged) conflict.push(id);
      else if (theirsChanged) fetch.push(id);
      else upload.push(id);
    }
  }
  for (const id of Object.keys(local)) if (!removed[id] && !(id in remote)) upload.push(id);
  return { fetch, upload, conflict, drop };
}

// ---- Encoding: gzip + base64 where the browser can, plain JSON otherwise ----
export async function encode(obj) {
  const json = JSON.stringify(obj);
  if (typeof CompressionStream === 'undefined') return `json:${json}`;
  const buf = new Uint8Array(await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return `gz1:${btoa(bin)}`;
}
export async function decode(text) {
  if (text.startsWith('json:')) return JSON.parse(text.slice(5));
  if (!text.startsWith('gz1:')) return JSON.parse(text);
  const bin = atob(text.slice(4));
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return JSON.parse(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}
/** Split a gist update into requests of a few MB each, so a long history goes up in pieces. */
export function batches(files, max = 3e6) {
  const out = [];
  let cur = {}, size = 0;
  for (const [f, v] of Object.entries(files)) {
    const n = (v?.content?.length ?? 0) + f.length + 20;
    if (size && size + n > max) { out.push(cur); cur = {}; size = 0; }
    cur[f] = v; size += n;
  }
  if (Object.keys(cur).length || !out.length) out.push(cur);
  return out;
}
const fileName = (id) => `${id.replace(/[^\w.-]/g, '_')}.txt`;

// ---- Change times for settings: every localStorage write of a synced key is stamped ----
const hasStorage = typeof Storage !== 'undefined';
const rawSet = hasStorage ? Storage.prototype.setItem : null;
const rawRemove = hasStorage ? Storage.prototype.removeItem : null;
const readJSON = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
const writeJSON = (k, v) => rawSet.call(localStorage, k, JSON.stringify(v));
let meta = null;
function stamp(k, t = Date.now()) {
  meta ??= readJSON(META_KEY, {});
  meta[k] = t;
  writeJSON(META_KEY, meta);
}
if (hasStorage) {
  Storage.prototype.setItem = function (k, v) {
    if (this === localStorage && syncable(k) && this.getItem(k) !== String(v)) { stamp(k); onLocalChange(); }
    return rawSet.call(this, k, v);
  };
  Storage.prototype.removeItem = function (k) {
    if (this === localStorage && syncable(k) && this.getItem(k) !== null) { stamp(k); onLocalChange(); }
    return rawRemove.call(this, k);
  };
}

function localSettings() {
  meta ??= readJSON(META_KEY, {});
  const out = {};
  const keys = new Set([...Object.keys(meta), ...storageKeys()]);
  for (const k of keys) if (syncable(k)) out[k] = { v: localStorage.getItem(k), t: meta[k] ?? 0 };
  return out;
}

// ---- GitHub ----
const token = () => localStorage.getItem(TOKEN_KEY);
export const isConnected = () => !!token();

let lastWrite = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function gh(path, { method = 'GET', body, tok = token(), tries = 3 } = {}) {
  // GitHub asks for about a second between writes, or it starts refusing them.
  if (method !== 'GET') { const wait = lastWrite + 1100 - Date.now(); if (wait > 0) await sleep(wait); lastWrite = Date.now(); }
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      cache: 'no-store',
      headers: { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github+json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw new SyncError(`Couldn't reach GitHub (${err.message || 'network error'}). Check the Wi-Fi and try again.`, 'network');
  }
  if (res.ok) return res.status === 204 ? null : res.json();
  let detail = '';
  try { detail = (await res.json())?.message ?? ''; } catch { /* no body */ }
  const step = `${method} ${path.split('?')[0].replace(/[0-9a-f]{20,}/, '…')}`;
  if (res.status === 401) throw new SyncError(`GitHub didn't accept the token (401${detail ? `: ${detail}` : ''}). Check it was copied in full, or make a new one.`, 'auth');
  const limited = res.status === 429 || /rate limit|abuse/i.test(detail) || res.headers.get('x-ratelimit-remaining') === '0' || res.headers.get('retry-after');
  if (limited) {
    const after = Number(res.headers.get('retry-after')) || 60;
    if (tries > 1 && after <= 90) {
      state.note = `GitHub asked to slow down. Waiting ${after} s…`; emit();
      await sleep(after * 1000);
      state.note = null; emit();
      return gh(path, { method, body, tok, tries: tries - 1 });
    }
    throw new SyncError(`GitHub is limiting requests right now (${res.status}). Sync will try again later.`, 'rate');
  }
  if (res.status === 404) throw new SyncError(`Not found (${step})`, 'missing');
  if (res.status === 403) throw new SyncError(`GitHub refused ${step} (403${detail ? `: ${detail}` : ''}). The token may be missing the "gist" scope.`, 'auth');
  throw new SyncError(`GitHub error ${res.status} on ${step}${detail ? `: ${detail}` : ''}`);
}
class SyncError extends Error { constructor(msg, kind) { super(msg); this.kind = kind; } }

/** A file's text, fetching the full copy when GitHub cut it short (over 1 MB). */
async function fileText(file) {
  if (!file) return null;
  if (!file.truncated) return file.content;
  const res = await fetch(file.raw_url, { cache: 'no-store' });
  if (!res.ok) throw new SyncError(`Couldn't download ${file.filename}`);
  return res.text();
}

async function findIndexGist() {
  const cached = localStorage.getItem(GIST_KEY);
  if (cached) {
    try { return await gh(`/gists/${cached}`); } catch (err) { if (err.kind !== 'missing') throw err; }
  }
  for (let page = 1; page <= 10; page++) {
    const list = await gh(`/gists?per_page=100&page=${page}`);
    const hit = list.find((g) => g.files?.[INDEX_FILE]);
    if (hit) { rawSet.call(localStorage, GIST_KEY, hit.id); return gh(`/gists/${hit.id}`); }
    if (list.length < 100) break;
  }
  return null;
}

// ---- The sync itself ----
let running = null;
let pending = false;
export const state = { busy: false, error: null, last: hasStorage ? readJSON(LAST_KEY, null) : null, listeners: new Set() };
const emit = () => state.listeners.forEach((fn) => fn(state));

/** Sync now. Resolves to { pulled, pushed, changedSettings } or null if not connected. */
export function syncNow(reason = 'manual') {
  if (!isConnected()) return Promise.resolve(null);
  if (running) { pending = true; return running; }
  state.busy = true; state.error = null; emit();
  running = doSync(reason)
    .then((r) => {
      state.last = { at: Date.now(), ...r.counts };
      writeJSON(LAST_KEY, state.last);
      return r;
    })
    .catch((err) => { state.error = err.message || String(err); console.warn('Sync', err); throw err; })
    .finally(() => {
      running = null; state.busy = false; emit();
      if (pending) { pending = false; later(2000); }
    });
  return running;
}

async function doSync() {
  const first = !localStorage.getItem(LAST_KEY);
  const index = await findIndexGist();
  let remote = { format: FORMAT, settings: {}, tombs: {}, shards: {} };
  if (index) {
    const text = await fileText(index.files[INDEX_FILE]);
    try { remote = { ...remote, ...JSON.parse(text) }; } catch { /* start over from this device */ }
  }
  const hasRemote = Object.keys(remote.settings).length > 0 || Object.keys(remote.shards).length > 0;

  // Deleted things, from both sides.
  const tombs = mergeTombs(readTombs(), remote.tombs);
  writeJSON(TOMB_KEY, tombs);

  // Settings.
  const local = localSettings();
  const merged = mergeSettings(local, remote.settings, { remoteFirst: first && hasRemote });
  // Riders: union, so a rider added on each device both survive.
  if (local[USERS_KEY] || remote.settings[USERS_KEY]) {
    const parse = (e) => { try { return JSON.parse(e?.v) ?? []; } catch { return []; } };
    const users = mergeUsers(local[USERS_KEY] ? parse(local[USERS_KEY]) : [], parse(remote.settings[USERS_KEY]), {
      localT: first && hasRemote ? -1 : local[USERS_KEY]?.t ?? 0, remoteT: remote.settings[USERS_KEY]?.t ?? 0, removed: tombs.users ?? {},
    });
    if (!users.length) users.push(...listUsers());
    merged[USERS_KEY] = { v: JSON.stringify(users), t: Math.max(local[USERS_KEY]?.t ?? 0, remote.settings[USERS_KEY]?.t ?? 0) };
  }
  let changedSettings = 0;
  meta ??= readJSON(META_KEY, {});
  for (const [k, e] of Object.entries(merged)) {
    if (!e) continue;
    if (localStorage.getItem(k) !== e.v) {
      if (e.v === null) rawRemove.call(localStorage, k); else rawSet.call(localStorage, k, e.v);
      changedSettings++;
    }
    meta[k] = e.t;
  }
  writeJSON(META_KEY, meta);

  // Rides and courses.
  const rides = await listRidesFull({ allRiders: true });
  const courses = (await listCourses()).filter((c) => !c.repo);
  let removedHere = 0;
  for (const r of rides) if (tombs.rides?.[r.id]) { await deleteRaw(r.id); removedHere++; }
  for (const c of courses) if (tombs.courses?.[c.id]) { await deleteRaw(c.id, 'courses'); removedHere++; }
  const localShards = {};
  for (const r of rides) if (!tombs.rides?.[r.id]) (localShards[rideShard(r)] ??= new Map()).set(r.id, r);
  localShards[COURSES] = new Map(courses.filter((c) => !tombs.courses?.[c.id]).map((c) => [c.id, c]));

  const shards = { ...remote.shards };
  // Gists a stopped sync already made: reuse them instead of making duplicates.
  for (const [k, v] of Object.entries(readJSON(PROGRESS_KEY, {}))) if (!shards[k] && v?.gist) shards[k] = v;
  const progress = readJSON(PROGRESS_KEY, {});
  const base = readJSON(BASE_KEY, {});
  let pulled = 0, pushed = 0;
  for (const key of new Set([...Object.keys(shards), ...Object.keys(localShards)])) {
    const isCourses = key === COURSES;
    const removed = (isCourses ? tombs.courses : tombs.rides) ?? {};
    const items = localShards[key] ?? new Map();
    const sigOf = isCourses ? courseSig : rideSig;
    const localSigs = Object.fromEntries([...items].map(([id, x]) => [id, sigOf(x)]));
    const entry = shards[key] ?? { gist: null, items: {} };
    const plan = planShard(localSigs, entry.items, base[key]?.items, removed);
    const upload = [...plan.upload];
    const drop = plan.drop;
    let gist = null;
    const need = [...plan.fetch, ...plan.conflict];
    if (need.length && entry.gist) {
      gist = await gh(`/gists/${entry.gist}`).catch((err) => { if (err.kind === 'missing') return null; throw err; });
      for (const id of need) {
        const text = await fileText(gist?.files?.[fileName(id)]);
        if (!text) { if (items.has(id)) upload.push(id); continue; }
        const item = await decode(text);
        const mine = items.get(id);
        // Changed on both devices: the later edit wins (ours on a tie).
        if (mine && plan.conflict.includes(id) && (mine.updatedAt ?? 0) >= (item.updatedAt ?? 0)) { upload.push(id); continue; }
        await putRaw(item, isCourses ? 'courses' : 'rides');
        items.set(id, item);
        localSigs[id] = sigOf(item);
        pulled++;
      }
    }
    if (!upload.length && !drop.length) continue;
    const files = {};
    for (const id of upload) files[fileName(id)] = { content: await encode(items.get(id)) };
    const desc = isCourses ? `${DESC_PREFIX} courses (sync data)` : `${DESC_PREFIX} rides ${key} (sync data)`;
    let id = entry.gist;
    if (id) {
      // Deleting a file that isn't there is an error, so only drop files the gist has.
      const have = gist?.files ?? (drop.length ? (await gh(`/gists/${id}`).catch(() => null))?.files : null);
      for (const d of drop) if (!have || have[fileName(d)]) files[fileName(d)] = null;
      try { for (const part of batches(files)) await gh(`/gists/${id}`, { method: 'PATCH', body: { files: part } }); } catch (err) {
        if (err.kind !== 'missing') throw err;
        id = null; // the gist was deleted on GitHub: make a new one below
      }
    }
    if (!id) {
      for (const [f, v] of Object.entries(files)) if (v === null) delete files[f];
      // A new gist needs every item, not just the changed ones.
      for (const [iid, x] of items) if (!removed[iid] && !files[fileName(iid)]) files[fileName(iid)] = { content: await encode(x) };
      if (!Object.keys(files).length) { delete shards[key]; continue; }
      const [firstPart, ...rest] = batches(files);
      id = (await gh('/gists', { method: 'POST', body: { description: desc, public: false, files: firstPart } })).id;
      for (const part of rest) await gh(`/gists/${id}`, { method: 'PATCH', body: { files: part } });
    }
    pushed += upload.length;
    const keep = Object.fromEntries(Object.entries(localSigs).filter(([iid]) => !removed[iid]));
    shards[key] = { gist: id, items: keep };
    progress[key] = shards[key];
    writeJSON(PROGRESS_KEY, progress);
  }

  // Write the index if anything in it moved.
  const next = { format: FORMAT, version: 1, updatedAt: new Date().toISOString(), settings: merged, tombs, shards };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (!index || !same(remote.settings, merged) || !same(remote.tombs, tombs) || !same(remote.shards, shards)) {
    const body = { files: { [INDEX_FILE]: { content: JSON.stringify(next) } } };
    if (index) await gh(`/gists/${index.id}`, { method: 'PATCH', body });
    else {
      const created = await gh('/gists', { method: 'POST', body: { description: INDEX_DESC, public: false, ...body } });
      rawSet.call(localStorage, GIST_KEY, created.id);
    }
  }
  writeJSON(BASE_KEY, shards);
  rawRemove.call(localStorage, PROGRESS_KEY);
  const count = (pick) => Object.entries(shards).filter(([k]) => pick(k)).reduce((a, [, x]) => a + Object.keys(x.items).length, 0);
  return { pulled, pushed, changedSettings, removed: removedHere, counts: { rides: count((k) => k !== COURSES), courses: count((k) => k === COURSES) } };
}

// ---- Scheduling ----
let timer = null;
function later(ms) {
  if (!isConnected()) return;
  clearTimeout(timer);
  timer = setTimeout(() => { timer = null; syncNow('auto').then(afterAuto, () => {}); }, ms);
}
let settingsTimer = null;
function onLocalChange() {
  if (!isConnected() || running) return;
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(() => later(0), 30000); // settings: within 30 s of the last change
}
let afterAuto = () => {};

/** Connect with a token: checks it works, then runs the first sync. */
/** Clean up a pasted token: tokens are letters, digits and underscores only, so anything
 *  else (spaces, line breaks, invisible characters from Notes or the clipboard) goes. */
export function cleanToken(raw) {
  const tok = String(raw ?? '').replace(/[^A-Za-z0-9_]/g, '');
  if (!tok) return { tok, problem: 'Paste a token first.' };
  if (/^ghp_/.test(tok) && tok.length !== 40) return { tok, problem: `That token is ${tok.length} characters long, but GitHub tokens that start with ghp_ are 40. Part of it may be missing.` };
  if (/^github_pat_/.test(tok) && tok.length < 80) return { tok, problem: `That token looks cut short (${tok.length} characters).` };
  if (!/^(ghp_|github_pat_|gho_)/.test(tok)) return { tok, problem: 'That doesn\'t look like a GitHub token. It should start with ghp_.' };
  return { tok, problem: null };
}

/** Connect with a token: checks it works and keeps it, then runs the first sync.
 *  Returns { result } or { syncError } — a failed first sync leaves the device connected. */
export async function connect(raw) {
  const { tok, problem } = cleanToken(raw);
  if (problem) throw new SyncError(problem, 'format');
  const user = await gh('/user', { tok });
  const res = await fetch(`${API}/gists?per_page=1`, { cache: 'no-store', headers: { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github+json' } }).catch(() => null);
  if (res && !res.ok) await gh('/gists?per_page=1', { tok }); // throws the reason
  const scopes = res?.headers.get('x-oauth-scopes');
  if (scopes != null && scopes !== '' && !/\bgist\b/.test(scopes)) throw new SyncError(`That token works but doesn't have the "gist" scope (it has: ${scopes}). Make a new one with "gist" ticked.`, 'auth');
  rawSet.call(localStorage, TOKEN_KEY, tok);
  rawSet.call(localStorage, 'intentio.sync.login', user.login ?? '');
  try { return { result: await syncNow('connect') }; } catch (err) { return { syncError: err }; }
}

export function disconnect() {
  for (const k of [TOKEN_KEY, GIST_KEY, LAST_KEY, BASE_KEY, PROGRESS_KEY, 'intentio.sync.login']) rawRemove.call(localStorage, k);
  state.last = null; state.error = null; emit();
}

// ---- UI ----
const $ = (id) => document.getElementById(id);
function ago(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
}

/** deps: { isRiding() } */
export function setupSync({ isRiding = () => false } = {}) {
  const demo = new URLSearchParams(location.search).has('demo');
  const panel = $('sync');
  const render = () => {
    const on = isConnected();
    panel.classList.toggle('connected', on);
    $('sync-setup').hidden = on;
    $('sync-connected').hidden = !on;
    $('sync-btn').hidden = !on;
    $('sync-btn').classList.toggle('busy', state.busy);
    $('sync-btn').classList.toggle('error', !!state.error);
    $('sync-btn').title = state.busy ? 'Syncing…' : state.error ? `Sync problem: ${state.error}` : 'Sync now';
    $('sync-now').disabled = state.busy;
    const login = localStorage.getItem('intentio.sync.login');
    let text;
    if (state.busy) text = state.note ?? 'Syncing…';
    else if (state.error) text = `Last sync failed: ${state.error}`;
    else if (state.last) text = `Synced ${ago(state.last.at)} · ${state.last.rides} rides, ${state.last.courses} imported courses in the cloud`;
    else text = 'Not synced yet.';
    $('sync-status').textContent = text;
    $('sync-status').className = state.error ? 'error-text' : 'muted small-text';
    $('sync-account').textContent = login ? `Saving to private gists in GitHub account ${login}.` : '';
  };
  state.listeners.add(render);
  setInterval(render, 30000);
  render();

  const toast = (msg, reload) => {
    const t = $('sync-toast');
    t.querySelector('span').textContent = msg;
    t.querySelector('button').hidden = !reload;
    t.hidden = false;
    clearTimeout(toast.timer);
    if (!reload) toast.timer = setTimeout(() => { t.hidden = true; }, 4000);
  };
  $('sync-toast').querySelector('button').addEventListener('click', () => location.reload());

  const describe = (r) => {
    const parts = [];
    if (r.pulled) parts.push(`${r.pulled} ${r.pulled === 1 ? 'item' : 'items'} from your other device`);
    if (r.removed) parts.push(`${r.removed} ${r.removed === 1 ? 'deletion' : 'deletions'}`);
    if (r.changedSettings) parts.push(`${r.changedSettings} ${r.changedSettings === 1 ? 'setting' : 'settings'}`);
    return parts.join(' and ');
  };
  // New data from the other device needs a reload to show everywhere. Do it straight
  // away when it's safe (app just opened, not riding); otherwise offer a button.
  const handle = (r, { justOpened = false } = {}) => {
    if (!r) return;
    const got = describe(r);
    if (!got) return;
    if (justOpened && !isRiding() && !sessionStorage.getItem('intentio.syncReloaded')) {
      sessionStorage.setItem('intentio.syncReloaded', '1');
      location.reload();
      return;
    }
    toast(`Synced ${got}.`, !isRiding());
  };
  afterAuto = (r) => handle(r);

  const run = (reason) => syncNow(reason).then((r) => { handle(r); if (r && !describe(r) && reason === 'manual') toast('Everything is in sync.'); }, (err) => toast(`Sync failed: ${err.message}`));
  $('sync-btn').addEventListener('click', () => run('manual'));
  $('sync-now').addEventListener('click', () => run('manual'));
  $('sync-connect').addEventListener('click', async () => {
    const msg = $('sync-msg');
    msg.className = 'muted small-text'; msg.textContent = 'Checking the token…';
    $('sync-connect').disabled = true;
    try {
      const { result, syncError } = await connect($('sync-token').value);
      $('sync-token').value = '';
      msg.textContent = '';
      render();
      if (syncError) toast(`Connected, but the first sync stopped: ${syncError.message}`);
      else if (result && describe(result)) toast(`Connected. Got ${describe(result)}.`, true);
      else toast('Connected. This device will now sync.');
    } catch (err) {
      msg.className = 'error-text';
      msg.textContent = err.kind ? err.message : `Couldn't connect: ${err.message}`;
      render();
    } finally { $('sync-connect').disabled = false; }
  });
  $('sync-disconnect').addEventListener('click', (e) => {
    const b = e.currentTarget;
    if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Tap again to disconnect'; setTimeout(() => { delete b.dataset.armed; b.textContent = 'Disconnect this device'; }, 3000); return; }
    disconnect(); render();
  });

  if (demo) return;
  // Sync when the app opens, after each ride is saved, and when you come back to the app.
  if (isConnected()) {
    syncNow('open').then((r) => handle(r, { justOpened: true }), () => {});
    setTimeout(() => sessionStorage.removeItem('intentio.syncReloaded'), 60000);
  }
  window.addEventListener('intentio:ride-saved', () => later(1500));
  window.addEventListener('intentio:deleted', () => later(5000));
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
    if (hiddenAt && Date.now() - hiddenAt > 120000 && !isRiding()) later(500);
  });
}
