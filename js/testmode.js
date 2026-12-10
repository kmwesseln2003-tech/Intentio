// Test app extras: a TEST badge so it's never mistaken for the live app, and a button
// that copies rides and settings over from the live app (see env.js for why the two
// keep separate storage on the same site).
import { TEST, TEST_PREFIX, dbName, raw } from './env.js?v=1796909026';
import { DB_VERSION, DB_STORES as STORES } from './rides.js?v=1796909026';

// Sync bookkeeping belongs to the live app's gists; the test app makes its own.
const SKIP = new Set(['intentio.sync.gist', 'intentio.sync.meta', 'intentio.sync.last', 'intentio.sync.base', 'intentio.sync.progress']);

function openDb(name, { create }) {
  return new Promise((resolve, reject) => {
    const req = create ? indexedDB.open(name, DB_VERSION) : indexedDB.open(name);
    req.onupgradeneeded = (e) => {
      if (!create && e.oldVersion === 0) { req.transaction.abort(); return; } // no live database: nothing to copy
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => (create ? reject(req.error) : resolve(null));
  });
}

const all = (db, store) => new Promise((resolve, reject) => {
  if (!db.objectStoreNames.contains(store)) { resolve([]); return; }
  const req = db.transaction(store).objectStore(store).getAll();
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

const putAll = (db, store, items) => new Promise((resolve, reject) => {
  const t = db.transaction(store, 'readwrite');
  const s = t.objectStore(store);
  s.clear();
  for (const it of items) s.put(it);
  t.oncomplete = () => resolve();
  t.onerror = () => reject(t.error);
});

/** Replace the test app's data with a copy of the live app's. Returns counts. */
export async function copyFromLive() {
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
  // Settings: clear the test app's, then copy the live app's (real keys, no prefix).
  for (const k of keys) if (k?.startsWith(TEST_PREFIX)) raw.remove.call(localStorage, k);
  let settings = 0;
  for (const k of keys) {
    if (!k || k.startsWith(TEST_PREFIX) || SKIP.has(k)) continue;
    raw.set.call(localStorage, TEST_PREFIX + k, raw.get.call(localStorage, k));
    settings++;
  }
  // Rides, courses and ride streams: live database -> test database.
  const counts = { settings, rides: 0, courses: 0 };
  const src = await openDb('intentio', { create: false });
  if (src) {
    const dst = await openDb(dbName('intentio'), { create: true });
    for (const s of STORES) {
      const items = await all(src, s);
      await putAll(dst, s, items);
      if (s in counts) counts[s] = items.length;
    }
    src.close(); dst.close();
  }
  return counts;
}

export function setupTestMode($) {
  if (!TEST) return;
  document.body.classList.add('test-app');
  document.title = 'Intentio TEST';
  const badge = document.createElement('span');
  badge.className = 'test-badge';
  badge.textContent = 'TEST';
  document.querySelector('header h1')?.after(badge);
  $('test-panel').hidden = false;
  $('test-copy').addEventListener('click', async () => {
    if (!confirm('Replace everything in the test app with a copy of the live app\'s riders, rides, courses and settings?')) return;
    const msg = $('test-msg');
    msg.textContent = 'Copying…';
    try {
      const c = await copyFromLive();
      msg.textContent = `Copied ${c.rides} rides, ${c.courses} courses and ${c.settings} settings. Reloading…`;
      setTimeout(() => location.reload(), 1200);
    } catch (err) {
      msg.textContent = `Couldn't copy: ${err.message}`;
    }
  });
}
