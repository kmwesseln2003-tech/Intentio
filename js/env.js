// Which copy of the app is this: the live app or the test app?
//
// The test app is published from the `test` branch to /Intentio/test-app/ on the same
// GitHub Pages site. Same site = same browser storage, so in the test app every
// localStorage key is quietly stored under a "intentio-test:" prefix, rides go in a
// separate IndexedDB database, and sync uses its own gists. The live app never reads
// or changes test data, and the test app never touches live data (except to copy it
// in when you ask, see testmode.js).
//
// This module must be the very first import in app.js and must not import anything,
// so the storage patch is in place before any other module reads a setting.
// For local testing, add ?test to the address.

const loc = globalThis.location; // undefined under node (unit tests)
export const TEST = !!loc && (loc.pathname.includes('/test-app/') || new URLSearchParams(loc.search).has('test'));
export const TEST_PREFIX = 'intentio-test:';

const P = globalThis.Storage?.prototype;
/** The browser's own storage calls, on real (unprefixed) keys. Only testmode.js needs these. */
export const raw = P ? { get: P.getItem, set: P.setItem, remove: P.removeItem } : null;

if (TEST && P) {
  const { getItem, setItem, removeItem } = P;
  const key = (s, k) => (s === localStorage ? TEST_PREFIX + k : k);
  P.getItem = function (k) { return getItem.call(this, key(this, k)); };
  P.setItem = function (k, v) { return setItem.call(this, key(this, k), v); };
  P.removeItem = function (k) { return removeItem.call(this, key(this, k)); };
}

/** This app's own localStorage keys (use instead of Object.keys(localStorage)). */
export function storageKeys() {
  if (typeof localStorage === 'undefined') return [];
  const out = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k === null) continue;
    if (TEST) { if (k.startsWith(TEST_PREFIX)) out.push(k.slice(TEST_PREFIX.length)); }
    else if (!k.startsWith(TEST_PREFIX)) out.push(k);
  }
  return out;
}

/** IndexedDB name for this copy of the app. */
export const dbName = (name) => (TEST ? `${name}-test` : name);
