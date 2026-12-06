// Photo 3D view of a course ride: Google Photorealistic 3D Tiles (real buildings,
// trees and terrain), drawn with three.js + 3d-tiles-renderer (vendored, MIT).
// Needs the rider's own Google Cloud key with the Map Tiles API on. Each time
// the view opens counts as one "root tileset" request (1,000 free a month);
// everything streamed in the next 3 hours is part of that one request.
import { positionAt, headingAt, elevationAt } from './course.js?v=1796566507';

const KEY = 'intentio.googleTilesKey'; // shared by all riders on this device

export const googleKey = () => (localStorage.getItem(KEY) || '').trim();
export function setGoogleKey(k) {
  const v = (k || '').trim();
  if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY);
}

let libPromise = null;
function loadLib() {
  if (!libPromise) {
    libPromise = import('../vendor/tiles3d/tiles3d.mjs').catch((err) => { libPromise = null; throw err; });
  }
  return libPromise;
}

const RAD = Math.PI / 180;
const turn = (a, b) => ((b - a + 540) % 360) - 180;
const SKY = '#9cc4e6';

function dotTexture(lib, fill) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.beginPath(); g.arc(32, 32, 26, 0, Math.PI * 2);
  g.fillStyle = fill; g.fill();
  g.lineWidth = 7; g.strokeStyle = '#fff'; g.stroke();
  const t = new lib.CanvasTexture(c);
  t.colorSpace = lib.SRGBColorSpace;
  return t;
}

/**
 * Same controller shape as createCourseView (courseview.js):
 *   ready, update(distance, speedKmh), setMode(), setBase(), resize(), setGhost(d),
 *   setBottomInset(px), zoomBy(delta), destroy()
 * `zoom.photo` is the chase-camera distance behind the rider in meters.
 */
export const DEFAULT_CHASE = 16;

export function createPhotoView(container, course, { key = googleKey(), zoom = {}, onError, onZoom, onAttribution } = {}) {
  let chase = zoom.photo ?? DEFAULT_CHASE;
  let camChase = chase;
  let lib = null, renderer = null, scene = null, camera = null, tiles = null, auth = null;
  let riderSprite = null, ghostSprite = null, ribbon = null, ribbonFrom = -1e9;
  let destroyed = false, raf = 0;
  let dist = 0, speed = 0, tickAt = performance.now(), shown = 0, lastFrame = 0;
  let bearing = headingAt(course, 0);
  let ghostDist = null;
  // Course elevations are above sea level; Google's are above the WGS84 ellipsoid.
  // `geo` is the difference near the rider, measured by casting a ray down onto the tiles.
  let geo = null, geoSamples = [], lastRay = 0;
  let attrAt = 0, lastAttr = '';
  // Adaptive quality, like the map view: step resolution and detail down if slow.
  const dpr = window.devicePixelRatio || 1;
  const LEVELS = [
    { ratio: Math.min(dpr, 1.5), error: 16, frameMs: 15 },
    { ratio: Math.min(dpr, 1.25), error: 20, frameMs: 15 },
    { ratio: 1, error: 24, frameMs: 15 },
    { ratio: 1, error: 28, frameMs: 32 },
  ];
  let level = 0, perfStart = 0, perfFrames = 0, perfSlow = 0;
  let failed = false;
  let bottomInset = 0; // room the ride numbers take at the bottom; the view shifts up to clear it

  container.style.background = `linear-gradient(to bottom, #4f8fcf 0%, ${SKY} 55%, #dfe9f1 100%)`;

  const ready = loadLib().then((m) => new Promise((resolve, reject) => {
    if (destroyed) return resolve();
    lib = m;
    try {
      renderer = new lib.WebGLRenderer({ antialias: dpr < 2, alpha: true, powerPreference: 'high-performance' });
    } catch (err) { reject(err); return; }
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(LEVELS[0].ratio);
    renderer.outputColorSpace = lib.SRGBColorSpace;
    renderer.domElement.className = 'pv-canvas';
    container.append(renderer.domElement);

    scene = new lib.Scene();
    scene.fog = new lib.Fog(new lib.Color('#dfe9f1'), 2500, 22000);
    camera = new lib.PerspectiveCamera(60, 1, 1, 160000);

    tiles = new lib.TilesRenderer();
    auth = new lib.GoogleCloudAuthPlugin({ apiToken: key, autoRefreshToken: true });
    tiles.registerPlugin(auth);
    const draco = new lib.DRACOLoader().setDecoderPath(new URL('../vendor/tiles3d/draco/', import.meta.url).href);
    tiles.registerPlugin(new lib.GLTFExtensionsPlugin({ dracoLoader: draco }));
    tiles.registerPlugin(new lib.TileCompressionPlugin());
    tiles.registerPlugin(new lib.TilesFadePlugin());
    tiles.errorTarget = LEVELS[0].error;
    // Keep GPU memory modest for the iPad.
    tiles.lruCache.minBytesSize = 0.15 * 2 ** 30;
    tiles.lruCache.maxBytesSize = 0.35 * 2 ** 30;
    tiles.parseQueue.maxJobs = 2;
    tiles.setCamera(camera);
    tiles.setResolutionFromRenderer(camera, renderer);
    scene.add(tiles.group);

    // The photo meshes carry their own lighting; draw them unlit (cheaper, and fog applies).
    tiles.addEventListener('load-model', ({ scene: s }) => {
      s.traverse((o) => {
        if (!o.isMesh) return;
        const old = o.material;
        if (old && !old.isMeshBasicMaterial) {
          o.material = new lib.MeshBasicMaterial({ map: old.map ?? null, color: old.map ? 0xffffff : (old.color ?? 0xcccccc) });
          old.dispose();
        }
      });
    });

    let rootOk = false;
    tiles.addEventListener('load-root-tileset', () => { rootOk = true; resolve(); });
    tiles.addEventListener('load-error', (e) => {
      if (!rootOk && !failed) {
        failed = true;
        const msg = String(e?.error?.message || e?.error || '');
        const why = /40[03]/.test(msg)
          ? 'Google turned the key down. Check it in Setup (Map Tiles API on, billing on, website allowed).'
          : "Google's 3D photos didn't load. Check the connection or the key in Setup.";
        reject(Object.assign(new Error(why), { userMessage: why }));
      } else onError?.(e?.error ?? e);
    });

    riderSprite = new lib.Sprite(new lib.SpriteMaterial({ map: dotTexture(lib, '#f97316'), depthTest: false, sizeAttenuation: false }));
    riderSprite.scale.set(0.035, 0.035, 1);
    riderSprite.renderOrder = 10;
    riderSprite.visible = false;
    scene.add(riderSprite);

    resize();
    raf = requestAnimationFrame(frame);
  }));

  // ---- geometry helpers (ECEF, meters) ----
  const v = () => new lib.Vector3();
  function ecef(lat, lon, h, out = v()) {
    return lib.WGS84_ELLIPSOID.getCartographicToPosition(lat * RAD, lon * RAD, h, out);
  }
  function groundAt(d) {
    return elevationAt(course, d) + (geo ?? 0);
  }

  // Cast a ray straight down at the rider to learn the tiles' ground height there.
  function sampleGround(p, d) {
    const ele = elevationAt(course, d);
    const guess = ele + (geo ?? 0);
    const up = lib.WGS84_ELLIPSOID.getCartographicToNormal(p.lat * RAD, p.lon * RAD, v());
    const origin = ecef(p.lat, p.lon, guess + (geo === null ? 400 : 120));
    const ray = new lib.Raycaster(origin, up.clone().negate(), 0, geo === null ? 900 : 260);
    ray.firstHitOnly = true;
    const hit = ray.intersectObject(tiles.group, true)[0];
    if (!hit) return;
    const carto = lib.WGS84_ELLIPSOID.getPositionToCartographic(hit.point, {});
    const off = carto.height - ele;
    // Ignore hits on rooftops or tree canopies well above the current estimate.
    if (geo !== null && off - geo > 12) return;
    geoSamples.push(off);
    if (geoSamples.length > 9) geoSamples.shift();
    const sorted = [...geoSamples].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];
    geo = geo === null ? med : geo + (med - geo) * 0.3;
  }

  // A faint guide line on the road ahead, drawn over everything.
  function buildRibbon(from) {
    if (ribbon) { scene.remove(ribbon); ribbon.geometry.dispose(); ribbon.material.dispose(); ribbon = null; }
    const to = Math.min(course.distance, from + 450);
    if (to - from < 10) return;
    const pts = [];
    for (let d = from; d <= to; d += 10) pts.push(d);
    const pos = new Float32Array(pts.length * 2 * 3);
    // Positions relative to the first point so float32 keeps centimeter precision.
    const p0 = positionAt(course, from);
    const origin = ecef(p0.lat, p0.lon, groundAt(from));
    const east = v(), north = v(), up = v();
    pts.forEach((d, i) => {
      const p = positionAt(course, d);
      const h = headingAt(course, d, 20) * RAD;
      lib.WGS84_ELLIPSOID.getEastNorthUpAxes(p.lat * RAD, p.lon * RAD, east, north, up);
      const side = east.clone().multiplyScalar(Math.cos(h)).addScaledVector(north, -Math.sin(h)); // right of travel
      const c = ecef(p.lat, p.lon, groundAt(d) + 0.4).sub(origin);
      const a = c.clone().addScaledVector(side, -1.1), b = c.clone().addScaledVector(side, 1.1);
      pos.set([a.x, a.y, a.z, b.x, b.y, b.z], i * 6);
    });
    const idx = [];
    for (let i = 0; i < pts.length - 1; i++) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    const g = new lib.BufferGeometry();
    g.setAttribute('position', new lib.BufferAttribute(pos, 3));
    g.setIndex(idx);
    ribbon = new lib.Mesh(g, new lib.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.3, depthTest: false, depthWrite: false, side: lib.DoubleSide, fog: false }));
    ribbon.position.copy(origin);
    ribbon.renderOrder = 5;
    scene.add(ribbon);
    ribbonFrom = from;
  }

  function placeSprite(sprite, d) {
    const p = positionAt(course, d);
    sprite.position.copy(ecef(p.lat, p.lon, groundAt(d) + 1.2));
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!renderer || document.hidden || failed) return;
    if (now - lastFrame < LEVELS[level].frameMs) return;
    const steps = Math.min(4, (now - (lastFrame || now - 33)) / 33);
    const k = (base) => 1 - (1 - base) ** steps;
    lastFrame = now;
    if (!perfStart) perfStart = now;
    perfFrames++;
    if (now - perfStart > 3000) {
      const fps = (perfFrames * 1000) / (now - perfStart);
      perfSlow = fps < (1000 / LEVELS[level].frameMs) * 0.7 ? perfSlow + 1 : 0;
      if (perfSlow >= 2 && level < LEVELS.length - 1) {
        level++; perfSlow = 0;
        renderer.setPixelRatio(LEVELS[level].ratio);
        tiles.errorTarget = LEVELS[level].error;
        resize();
      }
      perfStart = now; perfFrames = 0;
    }

    const ahead = Math.min(1.5, (now - tickAt) / 1000) * speed;
    const target = Math.min(course.distance, dist + ahead);
    shown += (target - shown) * (Math.abs(target - shown) > 200 ? 1 : k(0.35));
    const p = positionAt(course, shown);
    if (!p) return;

    if (now - lastRay > (geo === null ? 250 : 600)) { lastRay = now; sampleGround(p, shown); }

    bearing = (bearing + turn(bearing, headingAt(course, shown, 120)) * k(0.06) + 360) % 360;
    camChase += (chase - camChase) * k(0.2);
    const east = v(), north = v(), up = v();
    lib.WGS84_ELLIPSOID.getEastNorthUpAxes(p.lat * RAD, p.lon * RAD, east, north, up);
    const b = bearing * RAD;
    const fwd = east.clone().multiplyScalar(Math.sin(b)).addScaledVector(north, Math.cos(b));
    const riderGround = groundAt(shown);
    const rider = ecef(p.lat, p.lon, riderGround);
    // Stay above the road behind us too (on a descent it's higher than where we are).
    const behind = Math.max(0, shown - camChase);
    const lift = Math.max(0, groundAt(behind) - riderGround);
    const height = 2.2 + camChase * 0.32 + lift + (geo === null ? 60 : 0);
    camera.position.copy(rider).addScaledVector(fwd, -camChase).addScaledVector(up, height);
    camera.up.copy(up);
    const look = rider.clone().addScaledVector(fwd, 30 + camChase * 0.6).addScaledVector(up, 1.5 + camChase * 0.05);
    camera.lookAt(look);
    camera.updateMatrixWorld();

    riderSprite.visible = geo !== null;
    riderSprite.position.copy(rider).addScaledVector(up, 1.2);
    if (ghostDist !== null) {
      if (!ghostSprite) {
        ghostSprite = new lib.Sprite(new lib.SpriteMaterial({ map: dotTexture(lib, '#a78bfa'), depthTest: false, sizeAttenuation: false, opacity: 0.85, transparent: true }));
        ghostSprite.scale.set(0.03, 0.03, 1);
        ghostSprite.renderOrder = 9;
        scene.add(ghostSprite);
      }
      placeSprite(ghostSprite, ghostDist);
    } else if (ghostSprite) { scene.remove(ghostSprite); ghostSprite = null; }

    if (geo !== null && (shown - ribbonFrom > 60 || shown < ribbonFrom)) buildRibbon(Math.max(0, shown - 20));

    tiles.update();
    renderer.render(scene, camera);

    if (now - attrAt > 2000) {
      attrAt = now;
      const list = [];
      tiles.getAttributions?.(list);
      const text = list.filter((a) => a.type === 'string').map((a) => a.value).join('; ');
      if (text !== lastAttr) { lastAttr = text; onAttribution?.(text); }
    }
  }

  function resize() {
    if (!renderer) return;
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Render as if the frame were shifted down, so the rider sits above the number tiles.
    const shift = Math.min(h * 0.3, bottomInset * 0.6);
    if (shift > 0) camera.setViewOffset(w, h, 0, shift, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    tiles?.setResolutionFromRenderer(camera, renderer);
  }

  return {
    ready,
    kind: 'photo',
    update(distance, speedKmh) {
      if (distance < dist - 50) shown = distance;
      dist = distance;
      speed = Math.max(0, (speedKmh ?? 0) / 3.6);
      tickAt = performance.now();
    },
    setMode() {},
    setBase() {},
    resize,
    setGhost(d) { ghostDist = d ?? null; },
    setBottomInset(px) { bottomInset = px; resize(); },
    zoomBy(delta) {
      // + brings the camera closer, − pulls it back.
      chase = Math.round(Math.min(160, Math.max(5, chase * 2 ** (-delta * 1.2))));
      onZoom?.('photo', chase);
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      try { tiles?.dispose(); } catch { /* already gone */ }
      if (ribbon) { ribbon.geometry.dispose(); ribbon.material.dispose(); }
      renderer?.dispose();
      renderer?.forceContextLoss?.();
      renderer?.domElement.remove();
      container.style.background = '';
      renderer = null;
    },
  };
}
