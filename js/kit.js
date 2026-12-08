// Your rider's look in the 3D world: bike, helmet, shorts and skin colours
// (the jersey follows your rider colour). Saved per rider. The Rider tab shows
// a small turning preview.
import { store } from './users.js?v=1796751716';
import { loadThree } from './worldview.js?v=1796751716';
import { makeRider } from './avatar.js?v=1796751716';

const KEY = 'intentio.kit';
export const KIT_DEFAULT = { frame: '#2b2f36', helmet: '#f4f5f7', shorts: '#16181c', skin: '#e0ac84' };
export const KIT_OPTIONS = {
  frame: { label: 'Bike', colors: ['#2b2f36', '#f4f5f7', '#b91c1c', '#1d4ed8', '#0f766e', '#ca8a04', '#7c3aed', '#9aa3ad'] },
  helmet: { label: 'Helmet', colors: ['#f4f5f7', '#16181c', '#ef4444', '#3b82f6', '#22c55e', '#facc15', '#f97316', '#ec4899'] },
  shorts: { label: 'Shorts', colors: ['#16181c', '#1e3a8a', '#374151', '#7f1d1d', '#064e3b', '#f4f5f7'] },
  skin: { label: 'Skin', colors: ['#f3d2b8', '#e0ac84', '#c68a5e', '#a0673f', '#7a4a2a', '#4f2f1c'] },
};

export function loadKit() {
  try { return { ...KIT_DEFAULT, ...JSON.parse(store.get(KEY) || '{}') }; } catch { return { ...KIT_DEFAULT }; }
}
export function saveKit(kit) { store.set(KEY, JSON.stringify(kit)); }

/** A small turning 3D preview of the rider on a canvas. Returns { rebuild(color, kit), destroy() }. */
export function kitPreview(canvas) {
  let THREE, renderer, scene, camera, rider = null, raf = 0, dead = false, want = null;
  const ready = loadThree().then((T) => {
    THREE = T;
    if (dead) return;
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xd8ecff, 0x5d6b45, 1.4));
    const sun = new THREE.DirectionalLight(0xfff1d8, 2.2);
    sun.position.set(2, 3, 2);
    scene.add(sun);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(1.4, 32).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: '#4b5563' }));
    scene.add(ground);
    camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    camera.position.set(2.6, 1.5, 2.6);
    camera.lookAt(0, 0.65, 0);
    if (want) build(...want);
    const tick = (t) => {
      raf = requestAnimationFrame(tick);
      if (!rider || !canvas.isConnected || canvas.offsetParent === null) return;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * renderer.getPixelRatio())) { renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
      rider.group.rotation.y = t / 2500;
      rider.update(1 / 60, { cadence: 80, speedMps: 8 });
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(tick);
  });
  function build(color, kit) {
    if (rider) { scene.remove(rider.group); rider.dispose(); }
    rider = makeRider(THREE, { color, kit });
    scene.add(rider.group);
  }
  return {
    ready,
    rebuild(color, kit) { want = [color, kit]; if (scene) build(color, kit); },
    destroy() { dead = true; cancelAnimationFrame(raf); rider?.dispose(); renderer?.dispose(); },
  };
}
