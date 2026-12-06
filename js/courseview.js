// Map and 3D views of a course ride, drawn with MapLibre GL (vendored, BSD-3).
// Tiles need no API key: Esri World Imagery / World Street Map for the ground,
// AWS Terrain Tiles (terrarium) for 3D relief. MapLibre loads only when a map
// view is opened, so the profile view and the rest of the app stay light.
import { positionAt, headingAt } from './course.js?v=1796573088';
import { treePoints, markerPoints, sceneryImages, markerImage, pxPerMeter, TREE_IMAGE_H } from './scenery.js?v=1796573088';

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

// Shortest signed turn from a to b, in degrees.
function turn(a, b) { return ((b - a + 540) % 360) - 180; }

/**
 * Create a course view in `container`. Returns a controller:
 *   ready      Promise that rejects if MapLibre or WebGL can't start
 *   update(distanceMeters, speedKmh)   call on every ride tick
 *   setMode('map' | '3d'), setBase('satellite' | 'street'), setScenery(on), resize(), destroy()
 * With `scenery` on, the 3D view draws the route as a real road with grass verges,
 * roadside trees and distance posts instead of a coloured line.
 */
export const DEFAULT_ZOOM = { map: 15, '3d': 17.4 };

export function createCourseView(container, course, { mode = 'map', base = 'satellite', zoom = {}, scenery = true, units = 'mi', onError, onZoom } = {}) {
  let sceneryData = false; // trees and posts are generated the first time they're needed
  let styleReady = false;
  const zooms = { ...DEFAULT_ZOOM, ...zoom };
  let map = null;
  let rider = null;
  let ghost = null, ghostDist = null, maplib = null;
  let destroyed = false;
  let raf = 0;
  let dist = 0;          // last known distance from the ride (m)
  let speed = 0;         // m/s, for gliding between 1 s ticks
  let tickAt = performance.now();
  let shown = 0;         // distance currently drawn (m)
  let bearing = headingAt(course, 0);
  let lastRidden = -1;
  let lastFrame = 0;
  // Adaptive quality: start at 60 fps and full Retina sharpness; if the device
  // can't keep up (measured over 3 s), step down resolution, then frame rate.
  const LEVELS = [
    { ratio: Math.min(window.devicePixelRatio || 1, 2), frameMs: 15 },
    { ratio: Math.min(window.devicePixelRatio || 1, 1.5), frameMs: 15 },
    { ratio: 1, frameMs: 15 },
    { ratio: 1, frameMs: 32 },
  ];
  let level = 0, perfStart = 0, perfFrames = 0, perfSlow = 0;
  let bottomInset = 0; // room taken by the number tiles at the bottom
  // Keep the rider clear of the overlays; in 3D put them in the lower part, looking up the road.
  const pad = () => ({ top: mode === '3d' ? container.clientHeight * 0.45 : 0, bottom: bottomInset, left: 0, right: 0 });
  let camZoom = zooms[mode]; // glides toward zooms[mode] after a +/− tap

  const start = positionAt(course, 0);
  // Line widths / icon sizes in real meters: doubles with every zoom level.
  const meters = (m, minPx = 0) => ['interpolate', ['exponential', 2], ['zoom'],
    10, Math.max(minPx, m * pxPerMeter(10, start.lat)), 22, Math.max(minPx, m * pxPerMeter(22, start.lat))];
  const sized = (perPx) => ['interpolate', ['exponential', 2], ['zoom'],
    10, ['*', perPx, pxPerMeter(10, start.lat)], 22, ['*', perPx, pxPerMeter(22, start.lat)]];

  const ready = loadLib().then((maplibregl) => {
    if (destroyed) return;
    const style = {
      version: 8,
      sky: { 'sky-color': '#4a8bd0', 'horizon-color': '#dce9f3', 'sky-horizon-blend': 0.6, 'fog-color': '#dfe8ef', 'horizon-fog-blend': 0.5, 'fog-ground-blend': 0.7, 'atmosphere-blend': 0 },
      sources: {
        // tileSize 128 makes MapLibre fetch one zoom level deeper than it would for
        // 256 px tiles, so each image pixel lands on about one screen pixel on a
        // Retina iPad instead of being stretched 2×. Esri imagery goes to z19.
        base: { type: 'raster', tiles: [TILES[base] ?? TILES.satellite], tileSize: 128, maxzoom: 19, attribution: ATTRIBUTION },
        dem: { type: 'raster-dem', tiles: [TERRAIN], tileSize: 256, maxzoom: 15, encoding: 'terrarium' },
        route: { type: 'geojson', data: lineFrom(course, 0, course.distance) },
        ridden: { type: 'geojson', data: lineFrom(course, 0, 0) },
        trees: { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, maxzoom: 14, buffer: 16 },
        posts: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      },
      layers: [
        { id: 'base', type: 'raster', source: 'base', paint: { 'raster-contrast': 0.08, 'raster-fade-duration': 0 } },
        { id: 'hillshade', type: 'hillshade', source: 'dem', layout: { visibility: 'none' }, paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': '#1a2433', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#3a4a5c' } },
        // Scenery (3D only): grass verge, white edge lines, asphalt, dashed centre line.
        { id: 'verge', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round', visibility: 'none' }, paint: { 'line-color': '#5d7d34', 'line-width': meters(15), 'line-blur': meters(4), 'line-opacity': 0.55 } },
        { id: 'road-edge', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round', visibility: 'none' }, paint: { 'line-color': '#ebe7dc', 'line-width': meters(7.4) } },
        { id: 'road', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round', visibility: 'none' }, paint: { 'line-color': '#4b4f55', 'line-width': meters(6.6) } },
        { id: 'road-center', type: 'line', source: 'route', layout: { 'line-join': 'round', visibility: 'none' }, paint: { 'line-color': '#f1cf4a', 'line-width': meters(0.3, 1), 'line-dasharray': [10, 20] } },
        { id: 'route-casing', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#0b1220', 'line-width': 8, 'line-opacity': 0.6 } },
        { id: 'route', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#38bdf8', 'line-width': 5 } },
        { id: 'ridden', type: 'line', source: 'ridden', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#f97316', 'line-width': 5 } },
        // Billboard trees: stand upright facing the camera, sized in real meters (`s`).
        { id: 'trees', type: 'symbol', source: 'trees', layout: {
          visibility: 'none', 'icon-image': ['concat', 'tree-', ['get', 'kind']], 'icon-anchor': 'bottom',
          'icon-size': sized(['/', ['get', 's'], TREE_IMAGE_H]),
          'icon-allow-overlap': true, 'icon-ignore-placement': true, 'symbol-z-order': 'viewport-y',
          'icon-pitch-alignment': 'viewport', 'icon-rotation-alignment': 'viewport',
        } },
        { id: 'posts', type: 'symbol', source: 'posts', layout: {
          visibility: 'none', 'icon-image': ['concat', 'post-', ['to-string', ['get', 'n']]], 'icon-anchor': 'bottom',
          'icon-size': sized(3.4 / 56), 'icon-allow-overlap': true, 'icon-ignore-placement': true,
          'icon-pitch-alignment': 'viewport', 'icon-rotation-alignment': 'viewport',
        } },
      ],
    };
    map = new maplibregl.Map({
      container,
      style,
      center: [start.lon, start.lat],
      zoom: zooms[mode],
      attributionControl: { compact: true },
      // Only pinch / scroll zoom; the camera follows the rider by itself.
      dragPan: false, dragRotate: false, keyboard: false, boxZoom: false, doubleClickZoom: false, touchPitch: false,
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      fadeDuration: 0,
      maxPitch: 80,
      canvasContextAttributes: { antialias: true, powerPreference: 'high-performance' },
    });
    // The rider is a DOM marker: it moves in the same frame as the camera (a GeoJSON
    // update goes through a worker and can trail behind).
    const dot = document.createElement('div');
    dot.className = 'cp-rider';
    maplib = maplibregl;
    rider = new maplibregl.Marker({ element: dot, pitchAlignment: 'viewport' }).setLngLat([start.lon, start.lat]).addTo(map);
    map.on('error', (e) => onError?.(e?.error ?? e));
    map.touchZoomRotate.enable({ around: 'center' });
    map.touchZoomRotate.disableRotation();
    map.scrollZoom.enable({ around: 'center' });
    map.on('zoomend', (e) => { if (e.originalEvent || e.intentio) { zooms[mode] = camZoom = map.getZoom(); onZoom?.(mode, zooms[mode]); } });
    if (new URLSearchParams(location.search).has('demo')) window.intentioMap = map; // for testing
    return new Promise((resolve) => map.once('load', () => {
      if (destroyed) return resolve();
      container.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
      for (const [name, data] of Object.entries(sceneryImages())) map.addImage(name, data, { pixelRatio: 2 });
      styleReady = true;
      applyMode();
      raf = requestAnimationFrame(frame);
      resolve();
    }));
  });

  const SCENERY = ['verge', 'road-edge', 'road', 'road-center', 'trees', 'posts'];
  const ROUTE = ['route-casing', 'route', 'ridden'];
  function applyScenery() {
    const on = scenery && mode === '3d';
    if (on && !sceneryData) {
      sceneryData = true;
      const posts = markerPoints(course, units);
      for (const f of posts.features) {
        const name = `post-${f.properties.n}`;
        if (!map.hasImage(name)) map.addImage(name, markerImage(f.properties.label), { pixelRatio: 2 });
      }
      map.getSource('posts')?.setData(posts);
      map.getSource('trees')?.setData(treePoints(course));
    }
    for (const id of SCENERY) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    for (const id of ROUTE) map.setLayoutProperty(id, 'visibility', on ? 'none' : 'visible');
    map.setPaintProperty('base', 'raster-saturation', on ? 0.15 : 0);
  }

  function applyMode() {
    if (!map) return;
    applyScenery();
    camZoom = zooms[mode];
    const p = positionAt(course, shown) ?? start;
    container.parentElement?.classList.toggle('is3d', mode === '3d');
    if (mode === '3d') {
      map.setTerrain({ source: 'dem', exaggeration: 1.4 });
      map.setLayoutProperty('hillshade', 'visibility', 'visible');
      // Chase cam: rider in the lower third, looking up the road.
      const cam = { center: [p.lon, p.lat], zoom: zooms['3d'], pitch: 68, bearing, padding: pad() };
      map.jumpTo(cam);
    } else {
      map.setTerrain(null);
      map.setLayoutProperty('hillshade', 'visibility', 'none');
      const cam = { center: [p.lon, p.lat], zoom: zooms.map, pitch: 0, bearing: 0, padding: pad() };
      map.jumpTo(cam);
    }
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!map || document.hidden) return;
    if (now - lastFrame < LEVELS[level].frameMs) return;
    // Smoothing factors are tuned per 33 ms; scale them so motion feels the same at any frame rate.
    const steps = Math.min(4, (now - (lastFrame || now - 33)) / 33);
    const k = (base) => 1 - (1 - base) ** steps;
    lastFrame = now;
    // Measure how many frames we actually manage; step quality down if we're slow.
    if (!perfStart) perfStart = now;
    perfFrames++;
    if (now - perfStart > 3000) {
      const fps = (perfFrames * 1000) / (now - perfStart);
      const wanted = 1000 / LEVELS[level].frameMs;
      perfSlow = fps < wanted * 0.7 ? perfSlow + 1 : 0;
      if (perfSlow >= 2 && level < LEVELS.length - 1) {
        level++;
        perfSlow = 0;
        map.setPixelRatio(LEVELS[level].ratio);
      }
      perfStart = now; perfFrames = 0;
    }
    // Glide forward at the current speed, but never more than 1.5 s past the
    // last real reading, and catch up smoothly if we fell behind.
    const ahead = Math.min(1.5, (now - tickAt) / 1000) * speed;
    const target = Math.min(course.distance, dist + ahead);
    shown += (target - shown) * (Math.abs(target - shown) > 200 ? 1 : k(0.35));
    const p = positionAt(course, shown);
    if (!p) return;
    rider?.setLngLat([p.lon, p.lat]);
    if (ghostDist !== null && maplib) {
      const gp = positionAt(course, ghostDist);
      if (!ghost) { const el = document.createElement('div'); el.className = 'cp-ghost'; el.title = 'Ghost'; ghost = new maplib.Marker({ element: el, pitchAlignment: 'viewport' }).setLngLat([gp.lon, gp.lat]).addTo(map); }
      else ghost.setLngLat([gp.lon, gp.lat]);
    } else if (ghost) { ghost.remove(); ghost = null; }
    if (Math.abs(shown - lastRidden) > 3) {
      map.getSource('ridden')?.setData(lineFrom(course, 0, shown));
      lastRidden = shown;
    }
    if (map.isZooming()) return; // don't fight a pinch in progress
    camZoom += (zooms[mode] - camZoom) * k(0.25);
    if (mode === '3d') {
      bearing = (bearing + turn(bearing, headingAt(course, shown, 120)) * k(0.06) + 360) % 360;
      map.jumpTo({ center: [p.lon, p.lat], bearing, pitch: 68, zoom: camZoom });
    } else {
      map.jumpTo({ center: [p.lon, p.lat], pitch: 0, bearing: 0, zoom: camZoom });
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
    setMode(m) { if (m !== mode) { mode = m; applyMode(); } },
    setScenery(on) { scenery = on; if (map && styleReady) applyScenery(); },
    setBase(b) {
      base = b;
      if (!map) return;
      // Swap the raster source in place (keeps route layers and terrain).
      const src = map.getSource('base');
      src?.setTiles?.([TILES[b] ?? TILES.satellite]);
    },
    resize() { if (!map) return; map.resize(); map.setPadding(pad()); },
    setGhost(d) { ghostDist = d ?? null; },
    setBottomInset(px) { bottomInset = px; map?.setPadding(pad()); },
    zoomBy(delta) {
      if (!map) return;
      zooms[mode] = Math.min(19, Math.max(11, map.getZoom() + delta));
      onZoom?.(mode, zooms[mode]);
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      map?.remove();
      map = null;
    },
  };
}
