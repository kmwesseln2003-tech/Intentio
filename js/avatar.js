// Low-poly cyclist + bike for the 3D ride world. Origin on the ground between
// the wheels, +z forward, +y up, +x rider's right. Legs/arms use two-bone IK.
// THREE is passed in (loaded dynamically elsewhere); never imported here.

const WHEEL_R = 0.34, CRANK_R = 0.17;

export function makeRider(THREE, { color = '#3b82f6', ghost = false, kit = {}, style = 'blocky' } = {}) {
  // 'blocky': a voxel-style rider (cube head with a pixel face, box limbs, square tubes).
  const blocky = style !== 'smooth';
  let face = null;      // blocky head materials, tinted by effort
  const drops = [];     // sweat drops
  const small = [];     // little parts hidden when the rider is far away (fewer draw calls)
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const group = new THREE.Group();
  group.name = 'rider';
  const geos = [], mats = [], texs = [];
  const geo = (g) => (geos.push(g), g);

  // Materials: flat Lambert, or one shared pale translucent material for ghosts.
  const ghostMat = ghost ? new THREE.MeshLambertMaterial({
    color: '#d6e8ff', emissive: '#4a6a90', transparent: true, opacity: 0.4, depthWrite: false, flatShading: true
  }) : null;
  if (ghostMat) mats.push(ghostMat);
  const mat = (hex) => {
    if (ghost) return ghostMat;
    const m = new THREE.MeshLambertMaterial({ color: hex });
    mats.push(m);
    return m;
  };
  const M = {
    frame: mat(kit.frame ?? '#2b2f36'), accent: mat(color), jersey: mat(color), black: mat('#16181c'),
    skin: mat(kit.skin ?? '#e0ac84'), white: mat('#f4f5f7'), metal: mat('#9aa3ad'), tyre: mat('#1d1f22'),
    helmet: mat(kit.helmet ?? '#f4f5f7'), hair: mat(kit.hair ?? '#3b2a1e'), shorts: mat(kit.shorts ?? '#16181c'),
    shoe: mat(kit.shoes ?? '#f4f5f7'),
    lens: ghost ? ghostMat : (() => { const m = new THREE.MeshPhongMaterial({ color: '#111827', specular: '#88aaff', shininess: 80, side: THREE.DoubleSide }); mats.push(m); return m; })()
  };
  const mesh = (g, m, parent = group) => {
    const o = new THREE.Mesh(g, m);
    parent.add(o);
    return o;
  };

  // Shared geometries.
  const G = {
    // Blocky swaps each round part for a box of the same size (radius r -> width 2r).
    cyl: geo(blocky ? new THREE.BoxGeometry(2, 1, 2) : new THREE.CylinderGeometry(1, 1, 1, 12)),
    limb: geo(blocky ? new THREE.BoxGeometry(2, 1, 2) : new THREE.CylinderGeometry(0.82, 1, 1, 12)),
    ball: geo(blocky ? new THREE.BoxGeometry(2, 2, 2) : new THREE.SphereGeometry(1, 16, 12)),
    torso: geo(blocky ? new THREE.BoxGeometry(0.3, 0.6, 0.17) : new THREE.CapsuleGeometry(0.15, 0.3, 6, 16)),
    box: geo(new THREE.BoxGeometry(1, 1, 1))
  };
  const UP = V(0, 1, 0), tmp = V(0, 0, 0);

  // Place a unit cylinder between two points (position = midpoint, scale.y = length).
  const orient = (o, a, b, r) => {
    tmp.subVectors(b, a);
    const len = tmp.length() || 1e-4;
    o.position.addVectors(a, b).multiplyScalar(0.5);
    o.quaternion.setFromUnitVectors(UP, tmp.divideScalar(len));
    o.scale.set(r, len, r);
    return o;
  };
  const tube = (a, b, radius, material, parent = group) => orient(mesh(G.cyl, material, parent), a, b, radius);

  // ---- Bike frame ----
  const BB = V(0, 0.29, -0.06);
  const rearAx = V(0, WHEEL_R, -0.5), frontAx = V(0, WHEEL_R, 0.5);
  const seatTop = V(0, 0.84, -0.2), htTop = V(0, 0.8, 0.39), htBot = V(0, 0.64, 0.43);
  tube(BB, seatTop, 0.021, M.frame);                         // seat tube
  tube(seatTop, htTop, 0.019, M.frame);                      // top tube
  tube(BB, htBot, 0.027, M.accent);                          // down tube (accent)
  tube(htBot, htTop, 0.028, M.accent);                       // head tube
  for (const s of [-1, 1]) {
    tube(V(s * 0.03, BB.y, BB.z), V(s * 0.06, rearAx.y, rearAx.z), 0.011, M.frame);          // chainstays
    tube(V(s * 0.02, 0.78, -0.22), V(s * 0.06, rearAx.y, rearAx.z), 0.009, M.frame);         // seat stays
    tube(V(s * 0.025, htBot.y, htBot.z), V(s * 0.05, frontAx.y, frontAx.z), 0.012, M.frame); // fork
  }
  tube(V(0, 0.84, -0.2), V(0, 0.9, -0.215), 0.012, M.metal);                 // seat post
  orient(mesh(G.box, M.black), V(0, 0.91, -0.3), V(0, 0.91, -0.08), 1).scale.set(0.07, 0.24, 0.025); // saddle
  const nose = mesh(G.box, M.black); nose.position.set(0, 0.905, -0.2); nose.scale.set(0.1, 0.03, 0.14);
  tube(htTop, V(0, 0.88, 0.47), 0.014, M.frame);                           // stem
  tube(V(-0.21, 0.9, 0.47), V(0.21, 0.9, 0.47), 0.013, M.black);           // bar
  for (const s of [-1, 1]) tube(V(s * 0.2, 0.9, 0.47), V(s * 0.21, 0.94, 0.52), 0.016, M.black); // hoods

  for (const s of [-1, 1]) {                                                 // drops
    tube(V(s * 0.21, 0.9, 0.47), V(s * 0.215, 0.86, 0.55), 0.013, M.black);
    tube(V(s * 0.215, 0.86, 0.55), V(s * 0.215, 0.79, 0.53), 0.013, M.black);
    tube(V(s * 0.215, 0.79, 0.53), V(s * 0.215, 0.78, 0.46), 0.013, M.black);
  }
  tube(V(0.075, BB.y + 0.1, BB.z), V(0.075, rearAx.y + 0.035, rearAx.z), 0.006, M.metal); // chain
  tube(V(0.075, BB.y - 0.1, BB.z), V(0.075, rearAx.y - 0.035, rearAx.z), 0.006, M.metal);
  {                                                                          // bottle on the down tube
    const a = V(0, 0.4, 0.04), b = V(0, 0.55, 0.22);
    const off = V(0, 0.045, -0.03);
    tube(a.clone().add(off), b.clone().add(off), 0.033, M.white);
    tube(b.clone().add(off), b.clone().add(off).add(V(0, 0.02, 0.025)), 0.012, M.accent);
  }

  // ---- Wheels: tyre torus + rim + 3 tri-spoke blades, spinning about x ----
  const tyreG = geo(new THREE.TorusGeometry(WHEEL_R - 0.017, blocky ? 0.022 : 0.018, blocky ? 4 : 8, blocky ? 20 : 40).rotateY(Math.PI / 2));
  const rimG = geo(new THREE.TorusGeometry(WHEEL_R - 0.05, 0.028, 6, 40).rotateY(Math.PI / 2).scale(0.45, 1, 1)); // deep-section rim
  const bladeG = geo(new THREE.BoxGeometry(0.012, WHEEL_R - 0.05, 0.045).translate(0, (WHEEL_R - 0.05) / 2, 0));
  const hubG = geo(new THREE.CylinderGeometry(0.03, 0.03, 0.1, 8).rotateZ(Math.PI / 2));
  // The frame never moves relative to the bike: merge its parts into one mesh per
  // material (about 16 draw calls down to 4 per rider).
  {
    const parts = group.children.filter((o) => o.isMesh);
    const byMat = new Map();
    for (const o of parts) { if (!byMat.has(o.material)) byMat.set(o.material, []); byMat.get(o.material).push(o); }
    for (const [material, list] of byMat) {
      if (list.length < 2) continue;
      const pos = [], nor = [];
      for (const o of list) {
        o.updateMatrix();
        const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrix);
        pos.push(g.attributes.position.array); nor.push(g.attributes.normal.array);
        g.dispose();
        group.remove(o);
      }
      const cat = (arrs) => { const out = new Float32Array(arrs.reduce((n, a) => n + a.length, 0)); let k = 0; for (const a of arrs) { out.set(a, k); k += a.length; } return out; };
      const merged = geo(new THREE.BufferGeometry());
      merged.setAttribute('position', new THREE.BufferAttribute(cat(pos), 3));
      merged.setAttribute('normal', new THREE.BufferAttribute(cat(nor), 3));
      mesh(merged, material);
    }
  }

  const wheels = [rearAx, frontAx].map((p) => {
    const w = new THREE.Group();
    w.position.copy(p);
    group.add(w);
    mesh(tyreG, M.tyre, w);
    mesh(rimG, M.black, w);
    mesh(hubG, M.metal, w);
    for (let i = 0; i < 3; i++) { const bl = mesh(bladeG, i === 0 ? M.accent : M.white, w); bl.rotation.x = (i * 2 * Math.PI) / 3; if (i) small.push(bl); }
    return w;
  });

  // ---- Crankset: rotation.x = crank angle; right arm points +y at angle 0 ----
  const crank = new THREE.Group();
  crank.position.copy(BB);
  group.add(crank);
  mesh(geo(new THREE.CylinderGeometry(0.1, 0.1, 0.012, 10).rotateZ(Math.PI / 2)), M.metal, crank).position.x = 0.07;
  mesh(hubG, M.frame, crank).scale.x = 1.6;
  const armG = geo(new THREE.BoxGeometry(0.018, CRANK_R, 0.03).translate(0, CRANK_R / 2, 0));
  const pedalG = geo(new THREE.BoxGeometry(0.08, 0.015, 0.06));
  for (const s of [1, -1]) {
    const arm = mesh(armG, M.frame, crank);
    arm.position.x = s * 0.09;
    if (s < 0) arm.rotation.x = Math.PI;
    const ped = mesh(pedalG, M.black, crank);
    ped.position.set(s * 0.13, s * CRANK_R, 0);
  }

  // ---- Blob shadow ----
  if (!ghost) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g2 = c.getContext('2d'), grad = g2.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(0,0,0,0.45)');
    grad.addColorStop(0.6, 'rgba(0,0,0,0.2)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g2.fillStyle = grad;
    g2.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    texs.push(tex);
    const sm = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    mats.push(sm);
    const shadow = mesh(geo(new THREE.PlaneGeometry(0.9, 2.0).rotateX(-Math.PI / 2)), sm);
    shadow.position.y = 0.03;
    shadow.renderOrder = -1;
  }

  // ---- Rider upper body: pivot at the hips, leaning forward ~45° ----
  const HIP = V(0, 0.96, -0.21);
  const upper = new THREE.Group();
  upper.position.copy(HIP);
  group.add(upper);
  const lean = Math.PI / 4, TORSO = 0.52;
  const torso = mesh(G.torso, M.jersey, upper);   // waist
  torso.position.set(0, TORSO * 0.4, 0.02);
  torso.scale.set(0.85, (TORSO * 0.7) / 0.6, 0.6);
  const chest = mesh(G.ball, M.jersey, upper);    // ribcage, broader and deeper
  chest.position.set(0, TORSO * 0.7, 0.025);
  chest.scale.set(0.17, 0.17, 0.11);
  for (const s of [-1, 1]) {                      // shoulder caps (deltoids)
    const d = mesh(G.ball, M.jersey, upper);
    d.position.set(s * 0.155, TORSO - 0.04, 0.02);
    d.scale.set(0.06, 0.06, 0.065);
  }
  const pelvis = mesh(G.ball, M.shorts, upper);
  pelvis.position.set(0, 0.05, 0.02);
  pelvis.scale.set(0.14, 0.095, 0.115);
  const collar = mesh(geo(new THREE.TorusGeometry(0.05, 0.012, 6, 16).rotateX(Math.PI / 2)), M.white, upper);
  collar.position.set(0, TORSO + 0.005, 0.035);
  upper.rotation.x = lean;
  // Head group sits on the shoulders; neck up and slightly forward.
  const head = new THREE.Group();
  head.position.set(0, TORSO + 0.05, 0.04);
  head.rotation.x = -0.55;
  upper.add(head);
  const neck = mesh(G.cyl, M.skin, head);
  neck.scale.set(0.042, 0.1, 0.042);
  const skull = mesh(G.ball, M.skin, head);
  skull.position.set(0, 0.11, 0.02);
  skull.scale.set(0.082, 0.098, 0.096);
  const jaw = mesh(G.ball, M.skin, head);         // narrower jaw and chin
  jaw.position.set(0, 0.06, 0.05);
  jaw.scale.set(0.062, 0.05, 0.065);
  const snout = mesh(G.ball, M.skin, head);
  snout.position.set(0, 0.095, 0.115);
  snout.scale.set(0.014, 0.022, 0.02);
  for (const s of [-1, 1]) {
    const ear = mesh(G.ball, M.skin, head);
    ear.position.set(s * 0.082, 0.1, 0.01);
    ear.scale.set(0.012, 0.026, 0.02);
  }
  const hair = mesh(G.ball, M.hair, head);        // a little hair below the helmet
  hair.position.set(0, 0.11, -0.035);
  hair.scale.set(0.078, 0.075, 0.07);
  // Wrap-around sunglasses: a strip of a cylinder hugging the front of the face.
  const glasses = mesh(geo(new THREE.CylinderGeometry(1, 1, 1, 16, 1, true, -1.25, 2.5)), M.lens, head);
  glasses.position.set(0, 0.125, 0.025);
  glasses.scale.set(0.092, 0.03, 0.106);
  const helmetG = geo(new THREE.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2));
  const helmet = mesh(helmetG, M.helmet, head);
  helmet.position.set(0, 0.135, 0.0);
  helmet.scale.set(0.1, 0.095, 0.13);
  helmet.rotation.x = 0.2;
  const tail = mesh(G.ball, M.helmet, head);    // pointy aero tail
  tail.position.set(0, 0.15, -0.11);
  tail.scale.set(0.045, 0.03, 0.055);

  const stripe = mesh(helmetG, M.accent, head);
  stripe.position.copy(helmet.position);
  stripe.rotation.x = helmet.rotation.x;
  stripe.scale.set(0.028, 0.1, 0.135);

  // Shoulder points in the upper body's local frame.
  const shoulderL = [V(0.165, TORSO - 0.05, 0.02), V(-0.165, TORSO - 0.05, 0.02)];
  const handTargets = [V(0.2, 0.92, 0.5), V(-0.2, 0.92, 0.5)];

  // ---- Limbs ----
  const limb = (m, r) => { const o = mesh(G.limb, m); o.userData.r = r; return o; };
  const joint = (m, r) => { const o = mesh(G.ball, m); o.scale.setScalar(r); return o; };
  const legs = [1, -1].map((s) => ({
    s, hip: V(s * 0.09, HIP.y, HIP.z),
    thigh: limb(M.shorts, 0.072), shin: limb(M.skin, 0.04),
    knee: joint(M.skin, 0.047), calf: mesh(G.ball, M.skin), quad: mesh(G.ball, M.shorts),
    shoe: mesh(G.ball, M.shoe), sole: mesh(G.box, M.black), sock: mesh(G.cyl, M.white)
  }));
  const arms = [1, -1].map((s, i) => ({
    s, upperArm: limb(M.skin, 0.042), sleeve: limb(M.jersey, 0.052), fore: limb(M.skin, 0.036),
    elbow: joint(M.skin, 0.036), hand: mesh(G.ball, M.black), thumb: mesh(G.ball, M.black), shoulder: joint(M.jersey, 0.06), i
  }));
  legs.forEach((l) => { l.shoe.scale.set(0.042, 0.038, 0.125); l.sole.scale.set(0.07, 0.012, 0.23); l.calf.scale.set(0.052, 0.11, 0.055); l.quad.scale.set(0.068, 0.07, 0.07); });
  arms.forEach((r) => { r.hand.scale.set(0.035, 0.032, 0.05); r.thumb.scale.set(0.014, 0.014, 0.026); });

  // ---- Blocky (voxel) look: square body and limbs, cube head with a pixel face ----
  if (blocky) {
    for (const o of [...upper.children]) if (o !== torso && o !== pelvis && o !== head) o.visible = false;
    for (const o of [...head.children]) o.visible = false;
    torso.position.set(0, TORSO / 2 + 0.02, 0.02);
    torso.scale.set(1, TORSO / 0.6, 1);
    pelvis.scale.set(0.155, 0.07, 0.09);
    for (const l of legs) {
      l.calf.visible = l.quad.visible = l.sole.visible = false;
      l.thigh.userData.r = 0.062; l.shin.userData.r = 0.055;
      l.knee.scale.setScalar(0.058);
      l.shoe.scale.set(0.058, 0.035, 0.1);
    }
    for (const a of arms) {
      a.thumb.visible = false;
      a.upperArm.userData.r = 0.045; a.sleeve.userData.r = 0.05; a.fore.userData.r = 0.044;
      a.elbow.scale.setScalar(0.046); a.shoulder.scale.setScalar(0.052);
      a.hand.scale.set(0.046, 0.042, 0.05);
    }
    // Pixel textures (8x8) for the head cube's six faces.
    const shade = (hex, f) => '#' + new THREE.Color(hex).multiplyScalar(f).getHexString();
    const skin = kit.skin ?? '#e0ac84', hair = kit.hair ?? '#3b2a1e';
    const pixels = (rows) => {
      const pal = { s: skin, d: shade(skin, 0.8), m: shade(skin, 0.6), h: hair, k: '#111827', l: '#5b7cff', w: '#f4f5f7' };
      const c = document.createElement('canvas');
      c.width = c.height = 8;
      const g = c.getContext('2d');
      rows.forEach((row, y) => [...row].forEach((ch, x) => { g.fillStyle = pal[ch]; g.fillRect(x, y, 1, 1); }));
      const t = new THREE.CanvasTexture(c);
      t.magFilter = t.minFilter = THREE.NearestFilter;
      t.generateMipmaps = false;
      t.colorSpace = THREE.SRGBColorSpace;
      texs.push(t);
      const m = new THREE.MeshLambertMaterial({ map: t });
      mats.push(m);
      return m;
    };
    // Rows top to bottom. s skin, d/m darker skin, h hair, k shades, l lens glint.
    const front = pixels(['hhhhhhhh', 'hhshhshh', 'ssssssss', 'kkkkkkkk', 'skklkkls', 'sssddsss', 'ssmmmmss', 'ssssssss']);
    const gasp = pixels(['hhhhhhhh', 'hhshhshh', 'ssssssss', 'kkkkkkkk', 'skklkkls', 'sssddsss', 'sssmmsss', 'sssmmsss']); // mouth open, working hard
    const side = pixels(['hhhhhhhh', 'hhhhhhhh', 'hhhhhssk', 'hhhhssss', 'hhhdssss', 'hhhdssss', 'hhssssss', 'hsssssss']);
    const back = pixels(['hhhhhhhh', 'hhhhhhhh', 'hhhhhhhh', 'hhhhhhhh', 'hhhhhhhh', 'hhhhhhhh', 'shhhhhhs', 'ssssssss']);
    const top = pixels(['hhhhhhhh', 'hhhhhhhh', 'hhhhhhhh', 'hhhhhhhh', 'hhhhhhhh', 'hhhhhhhh', 'hhhhhhhh', 'hhhhhhhh']);
    const chin = pixels(['ssssssss', 'ssssssss', 'ssssssss', 'ssssssss', 'ssssssss', 'ssssssss', 'ssssssss', 'ssssssss']);
    // Box faces: +x, -x, +y, -y, +z (face), -z.
    const cube = mesh(geo(new THREE.BoxGeometry(0.22, 0.22, 0.22)), ghost ? ghostMat : [side, side, top, chin, front, back], head);
    cube.position.set(0, 0.13, 0.03);
    if (!ghost) face = { cube, front, gasp, skinMats: [side, chin, front, gasp] };
    // Sweat: a few pixel drops that fly off the head when you're working hard.
    if (!ghost) {
      const dropMat = new THREE.MeshLambertMaterial({ color: '#9fd8ff', emissive: '#2a6f9c', transparent: true, opacity: 0.9 });
      mats.push(dropMat);
      for (let i = 0; i < 10; i++) {
        const m = mesh(G.box, dropMat, group);
        m.scale.setScalar(0.032);
        m.visible = false;
        drops.push({ m, life: 0, vel: V(0, 0, 0) });
      }
    }
    // Helmet: a slab on top with a stripe, plus a little peak at the front.
    const lid = mesh(G.box, M.helmet, head);
    lid.position.set(0, 0.255, 0.02); lid.scale.set(0.24, 0.05, 0.25);
    const band = mesh(G.box, M.accent, head);
    band.position.set(0, 0.258, 0.02); band.scale.set(0.06, 0.054, 0.254);
    const peak = mesh(G.box, M.helmet, head);
    peak.position.set(0, 0.235, 0.15); peak.scale.set(0.2, 0.02, 0.04);
    // Jersey details: white collar and a stripe in your colour, darker.
    const collarB = mesh(G.box, M.white, upper);
    collarB.position.set(0, TORSO + 0.01, 0.02); collarB.scale.set(0.16, 0.02, 0.12);
    const stripeB = mesh(G.box, mat(shade(color, 0.7)), upper);
    stripeB.position.set(0, TORSO * 0.55, 0.02); stripeB.scale.set(0.305, 0.05, 0.175);
    head.position.y = TORSO + 0.01;
  }
  const mid = V(0, 0, 0), back = V(0, 0, 0);

  const headY = head.position.y;
  small.push(crank, ...legs.flatMap((l) => [l.knee, l.sock]), ...arms.flatMap((a) => [a.elbow, a.shoulder, a.sleeve]));
  if (blocky) small.push(...head.children.filter((o) => o.visible && o.material !== M.helmet && !Array.isArray(o.material)), ...upper.children.filter((o) => o.visible && o !== torso && o !== pelvis && o !== head));
  let lowDetail = false, skip = 0;
  function setDetail(high) {
    if (lowDetail === !high) return;
    lowDetail = !high;
    for (const o of small) o.visible = high;
  }

  // Two-bone IK: joint position bending towards `pole`.
  const dir = V(0, 0, 0), perp = V(0, 0, 0);
  const solve = (a, t, l1, l2, pole, out) => {
    dir.subVectors(t, a);
    const d = Math.min(Math.max(dir.length(), Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);
    dir.normalize();
    const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(l1 * l1 - along * along, 0));
    perp.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
    return out.copy(a).addScaledVector(dir, along).addScaledVector(perp, h);
  };

  const THIGH = 0.45, SHIN = 0.45, UPARM = 0.3, FORE = 0.29;
  const kneePole = V(0, 0.35, 1), knee = V(0, 0, 0), ankle = V(0, 0, 0), pedal = V(0, 0, 0);
  const elbowPole = V(0, -0.8, -0.4), elbow = V(0, 0, 0), sh = V(0, 0, 0);
  let angle = 0, pedalling = false, effortNow = 1, dropClock = 0;

  function pose() {
    crank.rotation.x = angle;
    // Upper body rock and bob tied to the crank.
    const k = pedalling ? 1 + Math.max(0, effortNow - 3) * 0.9 : 0; // rock harder in zones 4-5
    upper.rotation.z = k * 0.035 * Math.sin(angle);
    upper.position.y = HIP.y + k * 0.008 * Math.abs(Math.cos(angle));
    head.rotation.z = -upper.rotation.z * 0.6;
    head.position.y = headY + k * 0.006 * Math.sin(2 * angle);
    upper.updateMatrix();

    for (const l of legs) {
      const a = l.s > 0 ? angle : angle + Math.PI;
      pedal.set(l.s * 0.13, BB.y + CRANK_R * Math.cos(a), BB.z + CRANK_R * Math.sin(a));
      ankle.set(pedal.x - l.s * 0.01, pedal.y + 0.07, pedal.z - 0.05);
      kneePole.x = l.s * 0.08;
      solve(l.hip, ankle, THIGH, SHIN, kneePole, knee);
      orient(l.thigh, l.hip, knee, l.thigh.userData.r);
      orient(l.shin, knee, ankle, l.shin.userData.r);
      l.knee.position.copy(knee);
      l.shoe.position.set(pedal.x, pedal.y + 0.035, pedal.z + 0.01);
      l.shoe.rotation.x = -0.12;
      l.sole.position.set(pedal.x, pedal.y + 0.012, pedal.z + 0.0);
      l.sole.rotation.x = -0.12;
      // Calf: an oval on the back of the upper shin, along the shin.
      tmp.subVectors(ankle, knee).normalize();
      back.set(0, tmp.z, -tmp.y); if (back.z > 0) back.negate(); back.normalize();
      mid.lerpVectors(knee, ankle, 0.32).addScaledVector(back, 0.022);
      l.calf.position.copy(mid); l.calf.quaternion.setFromUnitVectors(UP, tmp);
      // Quad: fuller just above the knee, on the front of the thigh.
      tmp.subVectors(knee, l.hip).normalize();
      mid.lerpVectors(l.hip, knee, 0.72).addScaledVector(back.set(0, tmp.z, -tmp.y).normalize(), -0.012);
      l.quad.position.copy(mid); l.quad.quaternion.setFromUnitVectors(UP, tmp);
      tmp.subVectors(knee, ankle).normalize();
      l.sock.position.copy(ankle).addScaledVector(tmp, 0.04);
      l.sock.quaternion.setFromUnitVectors(UP, tmp);
      l.sock.scale.set(0.046, 0.07, 0.046);
    }
    for (const r of arms) {
      sh.copy(shoulderL[r.i]).applyMatrix4(upper.matrix);
      elbowPole.x = r.s * 0.7;
      solve(sh, handTargets[r.i], UPARM, FORE, elbowPole, elbow);
      orient(r.upperArm, sh, elbow, r.upperArm.userData.r);
      orient(r.sleeve, sh, mid.lerpVectors(sh, elbow, 0.5), r.sleeve.userData.r);
      orient(r.fore, elbow, handTargets[r.i], r.fore.userData.r);
      r.elbow.position.copy(elbow);
      r.hand.position.copy(handTargets[r.i]).add(back.set(0, 0.012, 0.01));
      r.thumb.position.copy(handTargets[r.i]).add(back.set(-r.s * 0.03, 0.02, 0.0));
      r.shoulder.position.copy(sh);
    }
  }
  pose();

  const headWorld = V(0, 0, 0);
  function update(dt, { cadence, speedMps, effort } = {}) {
    dt = Math.min(Math.max(dt || 0, 0), 0.25);
    // Effort 1-5 (heart-rate zone): eases in so the look doesn't flicker.
    effortNow += ((effort ?? 1) - effortNow) * Math.min(1, dt * 0.4);
    if (face) {
      const flush = Math.max(0, Math.min(1, (effortNow - 2.5) / 2.5)); // reddens from zone 3 up
      for (const m of face.skinMats) m.color.setRGB(1, 1 - flush * 0.28, 1 - flush * 0.32);
      const want = effortNow > 4.2 ? face.gasp : face.front;
      if (face.cube.material[4] !== want) { face.cube.material[4] = want; }
    }
    if (drops.length) {
      dropClock += dt * Math.max(0, effortNow - 2.6) * 3; // none below zone 3; a steady drip in zone 5
      head.updateWorldMatrix(true, false);
      for (const dr of drops) {
        if (dr.life > 0) {
          dr.life -= dt;
          dr.vel.y -= 9.8 * dt;
          dr.m.position.addScaledVector(dr.vel, dt);
          dr.m.visible = dr.life > 0 && dr.m.position.y > 0.02;
        } else if (dropClock >= 1) {
          dropClock -= 1;
          // Start at the head (in the rider's own frame) and fly off sideways and back.
          headWorld.set((Math.random() - 0.5) * 0.18, 0.15, 0.04);
          head.localToWorld(headWorld); group.worldToLocal(headWorld);
          dr.m.position.copy(headWorld);
          dr.vel.set((Math.random() < 0.5 ? -1 : 1) * (0.4 + Math.random() * 0.5), 0.6 + Math.random() * 0.6, -0.6 - Math.random() * 0.6);
          dr.life = 0.9; dr.m.visible = true;
        }
      }
      dropClock = Math.min(dropClock, 2);
    }
    const v = speedMps || 0;
    let rpm = cadence || 0;
    if (!rpm && v > 1) rpm = 85;
    if (v < 0.3) rpm = 0;
    pedalling = rpm > 0;
    angle = (angle + (rpm / 60) * 2 * Math.PI * dt) % (2 * Math.PI);
    for (const w of wheels) w.rotation.x = (w.rotation.x + (v / WHEEL_R) * dt) % (2 * Math.PI);
    if (lowDetail && (skip = (skip + 1) % 3)) return; // far away: legs and arms move at a third of the frame rate
    pose();
  }

  function dispose() {
    group.removeFromParent();
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
    for (const t of texs) t.dispose();
  }

  return { group, update, dispose, setDetail };
}
