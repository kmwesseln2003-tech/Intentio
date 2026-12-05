// Map and 3D views of a course ride, drawn with MapLibre GL (vendored, BSD-3).
// Tiles need no API key: Esri World Imagery / World Street Map for the ground,
// AWS Terrain Tiles (terrarium) for 3D relief. MapLibre loads only when a map
// view is opened, so the profile view and the rest of the app stay light.
import { positionAt, headingAt } from './course.js?v=1796506770';

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const TILES = {
  satellite: `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`,
  street: `${ESRI}/World_Street_Map/MapServer/tile/{z}/{y}/{x}`,
};
const TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const ATTRIBUTION = 'Esri, Maxar, Earthstar Geographics, the GIS User Community · Terrain: AWS Terrain Tiles / Mapzen';

let libPromise = null;
function loadLib() {
  if (!libPromise) {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = new URL('../vendor/maplibre/maplibre-gl.css', import.meta.url).href;
    const cssLoaded = new Promise((resolve) => { css.onload = resolve; css.onerror = resolve; });
    document.head.append(css);
    libPromise = Promise.all([import('../vendor/maplibre/maplibre-gl.mjs'), cssLoaded]).then(([m]) => m.default ?? m)
      .catch((err) => { libPromise = null; throw err; });
  }
  return libPromise;
}

export function hasCoordinates(course) {
  return Boolean(course?.lat?.length);
}

function lineFrom(course, from, to) {
  const coords = [];
  const step = course.step;
  const a = Math.max(0, Math.floor(from / step));
  const b = Math.min(course.lat.length - 1, Math.ceil(to / step));
  for (let i = a; i <= b; i++) coords.push([course.lon[i], course.lat[i]]);
  const end = positionAt(course, to);
  if (end && coords.length) coords[coords.length - 1] = [end.lon, end.lat];
  if (coords.length < 2) coords.push(coords[0] ?? [course.lon[0], course.lat[0]]);
  return { type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} };
}

function point(p) {
  return { type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: {} };
}

// Shortest signed turn from a to b, in degrees.
function turn(a, b) { return ((b - a + 540) % 360) - 180; }

/**
 * Create a course view in `container`. Returns a controller:
 *   ready      Promise that rejects if MapLibre or WebGL can't start
 *   update(distanceMeters, speedKmh)   call on every ride tick
 *   setMode('map' | '3d'), setBase('satellite' | 'street'), resize(), destroy()
 */
export function createCourseView(container, course, { mode = 'map', base = 'satellite', onError } = {}) {
  let map = null;
  let destroyed = false;
  let raf = 0;
  let dist = 0;          // last known distance from the ride (m)
  let speed = 0;         // m/s, for gliding between 1 s ticks
  let tickAt = performance.now();
  let shown = 0;         // distance currently drawn (m)
  let bearing = headingAt(course, 0);
  let lastRidden = -1;
  let lastFrame = 0;
  let easingUntil = 0;

  const start = positionAt(course, 0);

  const ready = loadLib().then((maplibregl) => {
    if (destroyed) return;
    const style = {
      version: 8,
      sky: { 'sky-color': '#6fa8dc', 'horizon-color': '#d6e6f3', 'sky-horizon-blend': 0.7, 'fog-color': '#d6e6f3', 'horizon-fog-blend': 0.4, 'fog-ground-blend': 0.85, 'atmosphere-blend': 0 },
      sources: {
        base: { type: 'raster', tiles: [TILES[base] ?? TILES.satellite], tileSize: 256, maxzoom: 19, attribution: ATTRIBUTION },
        dem: { type: 'raster-dem', tiles: [TERRAIN], tileSize: 256, maxzoom: 15, encoding: 'terrarium' },
        route: { type: 'geojson', data: lineFrom(course, 0, course.distance) },
        ridden: { type: 'geojson', data: lineFrom(course, 0, 0) },
        rider: { type: 'geojson', data: point(start) },
      },
      layers: [
        { id: 'base', type: 'raster', source: 'base' },
        { id: 'route-casing', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#0b1220', 'line-width': 8, 'line-opacity': 0.6 } },
        { id: 'route', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#38bdf8', 'line-width': 5 } },
        { id: 'ridden', type: 'line', source: 'ridden', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#f97316', 'line-width': 5 } },
        { id: 'rider-halo', type: 'circle', source: 'rider', paint: { 'circle-radius': 14, 'circle-color': '#f97316', 'circle-opacity': 0.25 } },
        { id: 'rider', type: 'circle', source: 'rider', paint: { 'circle-radius': 7, 'circle-color': '#f97316', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } },
      ],
    };
    map = new maplibregl.Map({
      container,
      style,
      center: [start.lon, start.lat],
      zoom: 15,
      attributionControl: { compact: true },
      interactive: false,
      fadeDuration: 0,
      maxPitch: 80,
      canvasContextAttributes: { antialias: false, powerPreference: 'high-performance' },
    });
    map.on('error', (e) => onError?.(e?.error ?? e));
    if (new URLSearchParams(location.search).has('demo')) window.intentioMap = map; // for testing
    return new Promise((resolve) => map.once('load', () => {
      if (destroyed) return resolve();
      container.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
      applyMode(true);
      raf = requestAnimationFrame(frame);
      resolve();
    }));
  });

  function applyMode(jump) {
    if (!map) return;
    const p = positionAt(course, shown) ?? start;
    container.parentElement?.classList.toggle('is3d', mode === '3d');
    if (mode === '3d') {
      map.setTerrain({ source: 'dem', exaggeration: 1.4 });
      // Chase cam: rider in the lower third, looking up the road.
      const cam = { center: [p.lon, p.lat], zoom: 16.3, pitch: 72, bearing, padding: { top: container.clientHeight * 0.4, bottom: 0, left: 0, right: 0 } };
      if (jump) map.jumpTo(cam); else { easingUntil = performance.now() + 650; map.easeTo({ ...cam, duration: 600 }); }
    } else {
      map.setTerrain(null);
      const cam = { center: [p.lon, p.lat], zoom: 14.5, pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } };
      if (jump) map.jumpTo(cam); else { easingUntil = performance.now() + 650; map.easeTo({ ...cam, duration: 600 }); }
    }
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!map || document.hidden) return;
    // ~30 fps is plenty for a bike and spares the iPad's battery.
    if (now - lastFrame < 33) return;
    lastFrame = now;
    if (now < easingUntil) return; // let a mode switch finish its camera move
    // Glide forward at the current speed, but never more than 1.5 s past the
    // last real reading, and catch up smoothly if we fell behind.
    const ahead = Math.min(1.5, (now - tickAt) / 1000) * speed;
    const target = Math.min(course.distance, dist + ahead);
    shown += (target - shown) * (Math.abs(target - shown) > 200 ? 1 : 0.35);
    const p = positionAt(course, shown);
    if (!p) return;
    map.getSource('rider')?.setData(point(p));
    if (Math.abs(shown - lastRidden) > 3) {
      map.getSource('ridden')?.setData(lineFrom(course, 0, shown));
      lastRidden = shown;
    }
    if (mode === '3d') {
      bearing = (bearing + turn(bearing, headingAt(course, shown, 120)) * 0.06 + 360) % 360;
      map.jumpTo({ center: [p.lon, p.lat], bearing });
    } else {
      map.jumpTo({ center: [p.lon, p.lat] });
    }
  }

  return {
    ready,
    update(distance, speedKmh) {
      if (distance < dist - 50) shown = distance; // jumped back (new ride)
      dist = distance;
      speed = Math.max(0, (speedKmh ?? 0) / 3.6);
      tickAt = performance.now();
    },
    setMode(m) { if (m !== mode) { mode = m; applyMode(false); } },
    setBase(b) {
      base = b;
      if (!map) return;
      // Swap the raster source in place (keeps route layers and terrain).
      const src = map.getSource('base');
      src?.setTiles?.([TILES[b] ?? TILES.satellite]);
    },
    resize() { map?.resize(); },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      map?.remove();
      map = null;
    },
  };
}
