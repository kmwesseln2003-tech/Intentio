// Offline support: keep the app's own files cached. Serve from cache right
// away and refresh the cache in the background, so a new version shows up
// on the next launch even without bumping VERSION.
const VERSION = 'intentio-1796907567';
// The live app and the test app (/test-app/) share one site, so each keeps its own
// caches and only clears its own old ones.
const TEST = self.registration.scope.includes('/test-app/');
const CACHE = TEST ? VERSION.replace('intentio-', 'intentio-test-') : VERSION;
const MINE = TEST ? /^intentio-test-\d+$/ : /^intentio-\d+$/;
const FILES = [
  './', 'index.html', 'style.css', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'js/app.js', 'js/builder.js', 'js/chart.js', 'js/control.js', 'js/devices.js', 'js/fit.js',
  'js/history.js', 'js/library.js', 'js/parsers.js', 'js/player.js', 'js/profile.js',
  'js/rides.js', 'js/workouts.js', 'js/zones.js', 'js/course.js', 'js/courses.js', 'js/detail.js', 'js/repo-courses.js', 'js/courseview.js', 'js/race.js', 'js/audio.js', 'js/progress.js', 'js/progressview.js', 'js/backup.js', 'js/users.js', 'js/riders.js', 'js/library-norwegian.js', 'js/library-tri.js', 'js/ui.js', 'js/drift.js', 'js/review.js', 'js/scenery.js', 'js/world.js', 'js/geodata.js', 'js/avatar.js', 'js/worldview.js', 'js/kit.js', 'js/botrace.js', 'js/hud.js', 'js/ftpdetect.js', 'js/powerprofile.js', 'js/segments.js', 'js/calibration.js', 'js/sync.js', 'js/recovery.js', 'js/shareimage.js', 'js/speed.js', 'js/fitdecode.js', 'js/garmin.js', 'js/garminimport.js', 'js/unzip.js', 'js/aero.js', 'js/aeroview.js', 'js/env.js', 'js/testmode.js', 'vendor/three/three.module.min.js', 'js/moments.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => MINE.test(k) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(e.request, { ignoreSearch: true });
      const fresh = fetch(e.request)
        .then((res) => { if (res.ok) cache.put(e.request, res.clone()); return res; })
        .catch(() => cached);
      return cached ?? fresh;
    }),
  );
});
