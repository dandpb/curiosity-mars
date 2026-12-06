// Curiosity rover: procedural model + rocker-bogie kinematics solved against the terrain mesh.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makePanelTexture } from './textures.js';
import { clamp } from './noise.js';

// Geometry constants in metres. Side-plane coordinates: u forward, v up, relative to the
// differential pivot (which sits 0.93 m above flat ground).
export const K = {
  R: 0.25,        // wheel radius over the grousers
  RC: 0.2465,     // contact radius (grousers sink 3.5 mm into the soil)
  W: 0.40,        // wheel width
  track: 1.10,    // wheel centre plane, +-z
  pivotZ: 0.70,   // rocker pivot housing plane
  bogieZ: 1.00,   // bogie pivot plane
  a: 1.07, hf: 0.68,     // front hub in the rocker frame: (a, -hf)
  b: 0.835, hb2: 0.23,   // bogie pivot in the rocker frame: (-b, -hb2)
  lb: 0.71, hb: 0.45,    // bogie hubs in the bogie frame: (+-lb/2, -hb)
  pivotY: 0.93
};
const UP = new THREE.Vector3(0, 1, 0), _v = new THREE.Vector3();

let M = null;
function materials() {
  if (M) return M;
  M = {
    white: new THREE.MeshStandardMaterial({ color: 0xe6e3dc, roughness: 0.58, metalness: 0.05 }),
    panel: new THREE.MeshStandardMaterial({ map: makePanelTexture(), color: 0xffffff, roughness: 0.62, metalness: 0.05 }),
    black: new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.5, metalness: 0.35 }),
    wheel: new THREE.MeshStandardMaterial({ color: 0x262422, roughness: 0.58, metalness: 0.5, side: THREE.DoubleSide }),
    metal: new THREE.MeshStandardMaterial({ color: 0xb4b7bd, roughness: 0.36, metalness: 0.85 }),
    gray: new THREE.MeshStandardMaterial({ color: 0x9a9da2, roughness: 0.5, metalness: 0.5 }),
    hub: new THREE.MeshStandardMaterial({ color: 0x4a4b4e, roughness: 0.55, metalness: 0.6 }),   // dark steel, so the hub does not read as a bright disc
    flexure: new THREE.MeshStandardMaterial({ color: 0x8b8e93, roughness: 0.42, metalness: 0.75 }),   // bare aluminium spokes, as in the mission photos
    gold: new THREE.MeshStandardMaterial({ color: 0xc58a2a, roughness: 0.42, metalness: 0.6 }),
    orange: new THREE.MeshStandardMaterial({ color: 0xd07a1e, roughness: 0.6, metalness: 0.2 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x07090d, roughness: 0.08, metalness: 0.9 }),
    hole: new THREE.MeshStandardMaterial({ color: 0x040404, roughness: 0.9, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })
  };
  return M;
}
export const roverMaterials = materials;

function tubeBetween(a, b, r, mat, radial = 14) {
  const dir = new THREE.Vector3().subVectors(b, a), len = dir.length();
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, radial), mat);
  m.position.copy(a).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(UP, dir.normalize());
  return m;
}
function cylZ(r, len, mat, seg = 28) { const g = new THREE.CylinderGeometry(r, r, len, seg); g.rotateX(Math.PI / 2); return new THREE.Mesh(g, mat); }
function cylY(r, len, mat, seg = 24, r2 = r) { return new THREE.Mesh(new THREE.CylinderGeometry(r2, r, len, seg), mat); }
function cylX(r, len, mat, seg = 24) { const g = new THREE.CylinderGeometry(r, r, len, seg); g.rotateZ(Math.PI / 2); return new THREE.Mesh(g, mat); }
function box(w, h, d, mat) { return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); }
function at(mesh, x, y, z) { mesh.position.set(x, y, z); return mesh; }
function tag(obj, id) { obj.userData.componentId = id; return obj; }
function setBone(mesh, a, b) {
  const d = _v.subVectors(b, a), len = d.length();
  mesh.position.copy(a).addScaledVector(d, 0.5);
  mesh.quaternion.setFromUnitVectors(UP, d.multiplyScalar(1 / len));
  mesh.scale.set(1, len, 1);
}
function applyBoxUV(geo, scale) {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = p.getX(i); v = p.getZ(i); }
    else if (ax >= az) { u = p.getZ(i); v = p.getY(i); }
    else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u * scale; uv[i * 2 + 1] = v * scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

// 24 grouser rows, each a zigzag with four chevron bends (matches the flight wheels).
function grouserGeometry(R0, R1, t) {
  const pos = [], N = 24, d = 0.017;
  const zs = [-0.19, -0.114, -0.038, 0.038, 0.114, 0.19], ss = [0, d, -d, d, -d, 0];
  const quad = (a, b, c, e) => { pos.push(...a, ...b, ...c, ...a, ...c, ...e); };
  for (let row = 0; row < N; row++) {
    const th0 = row / N * Math.PI * 2;
    const pts = zs.map((z, k) => ({ th: th0 + ss[k] / R1, z }));
    const rings = pts.map((p, k) => {
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
      let dA = (b.th - a.th) * R1, dZ = b.z - a.z; const l = Math.hypot(dA, dZ); dA /= l; dZ /= l;
      const nA = -dZ, nZ = dA;
      const mk = (o, R) => { const ang = p.th + o * nA / R1; return [R * Math.cos(ang), R * Math.sin(ang), p.z + o * nZ]; };
      return [mk(-t / 2, R0), mk(t / 2, R0), mk(t / 2, R1), mk(-t / 2, R1)];
    });
    for (let k = 0; k < rings.length - 1; k++) {
      const A = rings[k], B = rings[k + 1];
      quad(A[3], A[2], B[2], B[3]); quad(A[1], A[2], B[2], B[1]); quad(A[0], A[3], B[3], B[0]);
    }
    const F = rings[0], L = rings[rings.length - 1];
    quad(F[0], F[1], F[2], F[3]); quad(L[3], L[2], L[1], L[0]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// Six S-curved flexures ("spokes") between hub flange and stiffening ring.
function spokeGeometry(r0, r1, zc, w, t) {
  const pos = [], N = 6, S = 14, A = 0.42;
  const quad = (a, b, c, e) => { pos.push(...a, ...b, ...c, ...a, ...c, ...e); };
  for (let s = 0; s < N; s++) {
    const th0 = s / N * Math.PI * 2;
    const pt = (u) => { const r = r0 + (r1 - r0) * u, th = th0 + A * Math.cos(Math.PI * u); return [r * Math.cos(th), r * Math.sin(th)]; };
    const rings = [];
    for (let k = 0; k <= S; k++) {
      const u = k / S, p = pt(u), pa = pt(Math.max(0, u - 0.02)), pb = pt(Math.min(1, u + 0.02));
      let tx = pb[0] - pa[0], ty = pb[1] - pa[1]; const l = Math.hypot(tx, ty); tx /= l; ty /= l;
      const nx = -ty, ny = tx, mk = (o, z) => [p[0] + nx * o, p[1] + ny * o, z];
      rings.push([mk(-t / 2, zc - w / 2), mk(t / 2, zc - w / 2), mk(t / 2, zc + w / 2), mk(-t / 2, zc + w / 2)]);
    }
    for (let k = 0; k < S; k++) { const A2 = rings[k], B = rings[k + 1]; for (let f = 0; f < 4; f++) { const g = (f + 1) % 4; quad(A2[f], A2[g], B[g], B[f]); } }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

let wheelParts = null;
function buildWheel() {
  if (wheelParts) return wheelParts.clone();
  const m = materials(), R0 = K.R - 0.0075, R1 = K.R, g = new THREE.Group();
  const flat = (geo) => { const q = geo.index ? geo.toNonIndexed() : geo; q.deleteAttribute('uv'); return q; };
  const part = (mesh, name) => { mesh.userData.part = name; return mesh; };   // lets tests find a part without relying on child order
  const skin = new THREE.CylinderGeometry(R0, R0, K.W, 96, 1, true); skin.rotateX(Math.PI / 2); g.add(part(new THREE.Mesh(skin, m.wheel), 'skin'));
  const tread = [];
  const band = (r, w, z) => { const b = new THREE.CylinderGeometry(r, r, w, 96, 1, true); b.rotateX(Math.PI / 2); b.translate(0, 0, z); tread.push(flat(b)); };
  band(R0 + 0.004, 0.012, -K.W / 2 + 0.006); band(R0 + 0.004, 0.012, K.W / 2 - 0.006);   // edge rims
  band(R0 - 0.003, 0.012, -0.082); band(R0 - 0.003, 0.012, -0.052);                      // double stiffening ring
  tread.push(flat(grouserGeometry(R0 - 0.0005, R1, 0.008)));
  g.add(part(new THREE.Mesh(mergeGeometries(tread), m.wheel), 'tread'));
  // wide curved bands, as on the flight wheels; bare aluminium, so they catch the light inside the dark drum
  g.add(part(new THREE.Mesh(flat(spokeGeometry(0.085, R0 - 0.004, -0.067, 0.125, 0.008)), m.flexure), 'spokes'));
  // odometry marker slots (JPL in Morse code) on one section of the skin
  const marks = [[0, 0], [1, 0], [1, 1], [1, 1], [1, 1], [1, 0], [1, 1], [1, 1], [1, 0], [1, 0], [1, 1], [1, 1]];
  const slots = marks.map((mk, i) => {
    const ang = (0.5 + i * 0.42) * 15 * Math.PI / 180 + (mk[1] ? 0.02 : 0);
    const p = new THREE.BoxGeometry(0.014, 0.004, mk[1] ? 0.03 : 0.012); p.rotateZ(ang + Math.PI / 2);
    p.translate((R0 + 0.0006) * Math.cos(ang), (R0 + 0.0006) * Math.sin(ang), 0.13);
    return flat(p);
  });
  g.add(part(new THREE.Mesh(mergeGeometries(slots), m.hole), 'marks'));
  // hub
  const hubM = [flat(cylZ(0.125, 0.014, m.hub).geometry.translate(0, 0, -0.067)), flat(cylZ(0.075, 0.13, m.hub).geometry.translate(0, 0, -0.10)), flat(cylZ(0.058, 0.05, m.hub).geometry.translate(0, 0, -0.012))];
  g.add(part(new THREE.Mesh(mergeGeometries(hubM), m.hub), 'hub'));
  const hubG = [];
  for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; hubG.push(flat(cylZ(0.008, 0.014, m.gray, 8).geometry.translate(0.088 * Math.cos(a), 0.088 * Math.sin(a), -0.055))); }
  g.add(part(new THREE.Mesh(mergeGeometries(hubG), m.gray), 'hubcap'));
  // drive-end web: closes the drum on the rover side, so the ground is never visible through the wheel
  g.add(part(new THREE.Mesh(cylZ(0.2420, 0.006, m.wheel, 48).geometry.translate(0, 0, -0.193), m.wheel), 'web'));
  wheelParts = g;
  return g.clone();   // shared geometry/materials, separate node per wheel
}

export class Rover {
  constructor(terrain) {
    this.terrain = terrain;
    this.root = new THREE.Group(); this.root.name = 'curiosity';
    this.body = new THREE.Group(); this.body.rotation.order = 'ZXY'; this.root.add(this.body);
    // wheel order: 0 LF, 1 LM, 2 LR, 3 RF, 4 RM, 5 RR ; steer order: LF, LR, RF, RR
    this.state = { x: 0, z: 0, yaw: 0, steer: [0, 0, 0, 0], spin: [0, 0, 0, 0, 0, 0] };
    this.components = [];
    this.rockers = []; this.bogies = []; this.wheels = []; this.links = [];
    this.telemetry = { hubs: [], pitch: 0, roll: 0, diff: 0, phiR: [0, 0], phiB: [0, 0], gaps: [0, 0, 0, 0, 0, 0], penetration: [0, 0, 0, 0, 0, 0], clearance: 0 };
    this._buildBody(); this._buildSuspension(); this._buildWheels(); this._buildDifferential();
    this.root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    this.updateKinematics();
  }

  addComponent(id, name, desc, object, offset, viewDist = 2.2) {
    this.components.push({ id, name, desc, object, offset: offset.clone(), viewDist });
  }

  _buildBody() {
    const m = materials(), b = this.body, deck = 0.21;
    // insulated body (WEB): side profile extruded across the width
    const sh = new THREE.Shape();
    [[-0.76, -0.31], [0.80, -0.31], [0.95, -0.10], [0.95, 0.21], [-0.82, 0.21], [-0.82, -0.22]].forEach((p, i) => i ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1]));
    const bg = new THREE.ExtrudeGeometry(sh, { depth: 1.2, bevelEnabled: false }); bg.translate(0, 0, -0.6); applyBoxUV(bg, 1 / 1.6);
    const body = new THREE.Mesh(bg, m.panel); tag(body, 'body'); b.add(body);
    for (const sd of [-1, 1]) { const s = tag(at(box(0.40, 0.32, 0.05, m.white), 0, -0.02, sd * 0.61), 'body'); b.add(s); }
    // --- deck equipment
    const hga = new THREE.Group(); hga.position.set(-0.50, deck, 0.36);
    hga.add(at(cylY(0.035, 0.10, m.white), 0, 0.05, 0)); hga.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.04, 16, 12), m.metal), 0, 0.12, 0));
    const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.018, 6), m.white); dish.position.set(0, 0.17, 0); dish.rotation.x = -0.9; hga.add(dish);
    const back = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.006, 6), m.gray); back.position.set(0.006, 0.165, 0.006); back.rotation.x = -0.9; hga.add(back);
    tag(hga, 'hga'); b.add(hga);
    this.addComponent('hga', 'High-gain antenna', 'Steerable hexagonal X-band antenna for direct links to Earth.', hga, new THREE.Vector3(0, 0.2, 0), 1.4);
    const uhf = new THREE.Group(); uhf.position.set(-0.66, deck, -0.40);
    uhf.add(at(cylY(0.06, 0.02, m.gray), 0, 0.01, 0)); uhf.add(at(cylY(0.045, 0.30, m.black), 0, 0.17, 0)); uhf.add(at(cylY(0.048, 0.02, m.gray), 0, 0.33, 0));
    tag(uhf, 'uhf'); b.add(uhf);
    this.addComponent('uhf', 'UHF antenna', 'Relays data through Mars-orbiting spacecraft at about 2 Mbit/s.', uhf, new THREE.Vector3(0, 0.25, 0), 1.4);
    b.add(tag(at(cylY(0.03, 0.08, m.gold, 16, 0.012), -0.28, deck + 0.04, -0.52), 'lga'));
    const cal = new THREE.Group(); cal.position.set(-0.60, deck, 0.04);
    cal.add(at(box(0.13, 0.012, 0.13, m.white), 0, 0.006, 0)); cal.add(at(cylY(0.006, 0.05, m.metal, 8), 0, 0.037, 0));
    cal.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.01, 10, 8), m.metal), 0, 0.066, 0));
    [[0xc0392b, -0.04, -0.04], [0xe2b93b, 0.04, -0.04], [0x2e6fb5, -0.04, 0.04], [0x8a8f96, 0.04, 0.04]].forEach(([c, x, z]) => cal.add(at(box(0.025, 0.004, 0.025, new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 })), x, 0.014, z)));
    tag(cal, 'caltarget'); b.add(cal);
    this.addComponent('caltarget', 'Calibration target', 'A sundial with colour and grey-scale chips used to calibrate Mastcam.', cal, new THREE.Vector3(0, 0.05, 0), 0.9);
    b.add(tag(at(box(0.09, 0.03, 0.07, m.white), 0.10, deck + 0.015, -0.06), 'rems')); b.add(tag(at(box(0.05, 0.004, 0.04, m.glass), 0.10, deck + 0.032, -0.06), 'rems'));
    for (const [x, z] of [[-0.10, 0.20], [-0.28, -0.10]]) b.add(tag(at(new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.026, 0.03, 18, 1, true), new THREE.MeshStandardMaterial({ color: 0xb4b7bd, roughness: 0.36, metalness: 0.85, side: THREE.DoubleSide })), x, deck + 0.015, z), 'body'));
    const rad = new THREE.Group(); rad.position.set(-0.42, deck, -0.22);
    rad.add(at(box(0.18, 0.10, 0.13, m.white), 0, 0.05, 0)); rad.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.04, 14, 10), m.gray), 0.03, 0.10, 0));
    tag(rad, 'rad'); b.add(rad);
    this.addComponent('rad', 'RAD', 'Radiation Assessment Detector: measures high-energy radiation at the surface.', rad, new THREE.Vector3(0, 0.1, 0), 1.2);
    b.add(at(box(0.95, 0.018, 0.05, m.orange), 0.05, deck + 0.009, 0.30)); b.add(at(box(0.5, 0.018, 0.04, m.orange), -0.25, deck + 0.009, -0.30));
    // --- front: Hazcams + arm mount
    const haz = new THREE.Group(); haz.position.set(0.965, -0.02, 0);
    haz.add(at(box(0.05, 0.07, 0.86, m.gray), 0, 0, 0));
    for (const z of [-0.21, -0.13, 0.13, 0.21]) { haz.add(at(cylX(0.022, 0.05, m.black), 0.03, 0, z)); haz.add(at(cylX(0.015, 0.004, m.glass), 0.056, 0, z)); }
    tag(haz, 'hazcam'); b.add(haz);
    this.addComponent('hazcam', 'Hazcams', 'Eight engineering cameras (four front, four rear) that watch the ground near the wheels.', haz, new THREE.Vector3(0.05, 0, 0.2), 1.3);
    b.add(tag(at(cylY(0.10, 0.18, m.white), 1.02, 0.03, -0.38), 'arm')); b.add(tag(at(cylY(0.102, 0.03, m.black), 1.02, -0.03, -0.38), 'arm'));
    // --- rear: RTG, rear Hazcams, DAN
    const rtg = new THREE.Group(); rtg.position.set(-0.86, 0.02, 0); rtg.rotation.z = 1.134;
    rtg.add(at(cylY(0.13, 0.10, m.black), 0, 0.03, 0)); rtg.add(at(cylY(0.11, 0.60, m.white), 0, 0.38, 0)); rtg.add(at(cylY(0.118, 0.04, m.gray), 0, 0.70, 0));
    for (let i = 0; i < 8; i++) { const f = box(0.012, 0.52, 0.11, m.white); const a = i / 8 * Math.PI * 2; f.position.set(0.15 * Math.cos(a), 0.38, 0.15 * Math.sin(a)); f.rotation.y = -a; rtg.add(f); }
    tag(rtg, 'rtg'); b.add(rtg);
    this.addComponent('rtg', 'MMRTG', 'Radioisotope power source: about 100 W from plutonium-238 decay, with eight cooling fins.', rtg, new THREE.Vector3(0, 0.45, 0), 1.8);
    const rh = new THREE.Group(); rh.position.set(-0.825, -0.05, 0);
    rh.add(at(box(0.04, 0.06, 0.62, m.gray), 0, 0, 0));
    for (const z of [-0.21, -0.13, 0.13, 0.21]) { rh.add(at(cylX(0.02, 0.045, m.black), -0.025, 0, z)); rh.add(at(cylX(0.014, 0.004, m.glass), -0.049, 0, z)); }
    tag(rh, 'hazcam'); b.add(rh);
    b.add(tag(at(box(0.06, 0.10, 0.14, m.gray), -0.83, -0.22, 0.25), 'dan'));
    b.add(tag(at(box(0.09, 0.05, 0.09, m.black), 0.50, -0.335, 0.22), 'mardi')); b.add(tag(at(cylY(0.02, 0.03, m.glass), 0.50, -0.37, 0.22), 'mardi'));
    this.addComponent('body', 'Warm Electronics Box', 'The insulated body holding the computers, batteries, and the SAM and CheMin laboratories.', body, new THREE.Vector3(0.1, 0.1, 0), 3.2);
  }

  _buildSuspension() {
    const m = materials();
    for (const sd of [-1, 1]) {
      const rk = new THREE.Group(); tag(rk, 'rocker');
      rk.add(at(cylZ(0.13, 0.16, m.black), 0, 0, sd * K.pivotZ)); rk.add(at(cylZ(0.085, 0.03, m.metal), 0, 0, sd * 0.795));
      rk.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), m.black), 0, 0, sd * 0.76));
      rk.add(tubeBetween(new THREE.Vector3(0, 0, sd * 0.76), new THREE.Vector3(K.a, -K.hf + 0.50, sd * K.track), 0.042, m.black));
      rk.add(tubeBetween(new THREE.Vector3(0, 0, sd * 0.76), new THREE.Vector3(-K.b, -K.hb2, sd * K.bogieZ), 0.042, m.black));
      rk.add(tubeBetween(new THREE.Vector3(0.42, -0.075, sd * 0.90), new THREE.Vector3(-0.02, 0.12, sd * 0.76), 0.024, m.black));
      rk.add(at(box(0.07, 0.26, 0.05, m.black), 0, 0.14, sd * 0.76)); rk.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 10), m.metal), 0, 0.27, sd * 0.76));
      this.root.add(rk); this.rockers.push(rk);
      const bg = new THREE.Group(); tag(bg, 'bogie');
      bg.add(at(cylZ(0.075, 0.14, m.black), 0, 0, sd * K.bogieZ)); bg.add(at(cylZ(0.05, 0.02, m.metal), 0, 0, sd * (K.bogieZ + 0.08)));
      bg.add(tubeBetween(new THREE.Vector3(0, 0, sd * K.bogieZ), new THREE.Vector3(K.lb / 2, -K.hb + 0.40, sd * (K.track - 0.25)), 0.038, m.black));
      bg.add(tubeBetween(new THREE.Vector3(0, 0, sd * K.bogieZ), new THREE.Vector3(-K.lb / 2, -K.hb + 0.50, sd * K.track), 0.038, m.black));
      this.root.add(bg); this.bogies.push(bg);
    }
    const L = this.rockers[1], B = this.bogies[1];
    this.addComponent('rocker', 'Rocker', 'One per side, pivoting on the body at the differential. It carries the front wheel and the bogie pivot.', L, new THREE.Vector3(0.5, -0.1, 0.9), 2.4);
    this.addComponent('bogie', 'Bogie', 'Pivots freely on the rocker and carries the middle and rear wheels, so all six wheels stay on the ground.', B, new THREE.Vector3(0, -0.05, 1.0), 2.2);
  }

  _buildWheels() {
    const m = materials();
    const us = [K.a, -K.b + K.lb / 2, -K.b - K.lb / 2];
    for (let k = 0; k < 6; k++) {
      const sd = k < 3 ? -1 : 1, steered = (k % 3) !== 1;
      const wg = new THREE.Group(); tag(wg, 'wheel');
      const st = new THREE.Group(); wg.add(st);
      const yTop = steered ? 0.50 : 0.40;
      if (steered) {
        st.add(tag(at(cylY(0.058, 0.24, m.black), 0, 0.47, 0), 'steer')); st.add(tag(at(cylY(0.05, 0.02, m.metal), 0, 0.60, 0), 'steer'));
        st.add(tag(at(box(0.05, 0.05, 0.07, m.gray), 0.07, 0.44, 0), 'steer'));
      } else st.add(at(cylZ(0.045, 0.07, m.metal), 0, 0.40, -sd * 0.25));
      st.add(at(box(0.07, 0.04, 0.30, m.black), 0, yTop - 0.165, -sd * 0.13));
      st.add(at(box(0.07, yTop - 0.13, 0.03, m.black), 0, (yTop - 0.165) / 2, -sd * 0.255));
      st.add(at(cylZ(0.075, 0.09, m.black), 0, 0, -sd * 0.245));
      const spin = new THREE.Group(); const wheel = buildWheel(); if (sd < 0) wheel.rotation.y = Math.PI; spin.add(wheel); wg.add(spin);
      Object.assign(wg.userData, { sd, u: us[k % 3], spin, steered });   // keep the componentId set by tag()
      this.root.add(wg); this.wheels.push(wg);
    }
    const w = this.wheels[4];
    this.addComponent('wheel', 'Wheels', 'Six 50 cm x 40 cm machined aluminium wheels. Each has 24 grouser rows with four chevron bends standing 7.5 mm proud, odometry marker slots, and S-curved flexures for spokes.', w, new THREE.Vector3(0, 0.05, 0.25), 1.3);
    this.addComponent('steer', 'Steering actuators', 'The front and rear wheels steer up to 45 degrees, so the rover can turn on the spot.', this.wheels[3], new THREE.Vector3(0, 0.5, 0), 1.4);
  }

  _buildDifferential() {
    const m = materials(), d = new THREE.Group(); d.position.set(0, 0.30, 0); tag(d, 'diff');
    d.add(at(box(0.07, 0.05, 1.36, m.white), 0, 0, 0)); d.add(at(cylY(0.06, 0.09, m.black), 0, -0.02, 0));
    for (const z of [-0.68, 0.68]) d.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 10), m.metal), 0, 0, z));
    this.body.add(d); this.diff = d;
    for (const sd of [-1, 1]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1, 10), m.metal); tag(l, 'diff'); this.root.add(l); this.links.push(l); }
    this.addComponent('diff', 'Differential', 'A bar across the deck links the two rockers: when one side climbs, the other pitches down, so the body stays at the average angle.', d, new THREE.Vector3(0, 0.05, 0.3), 2.4);
  }

  // Hub height at which a wheel of radius RC just touches the terrain (wheel envelope vs. height field).
  _contact(hx, hz, dx, dz, lx, lz) {
    const T = this.terrain, R2 = K.RC * K.RC; let best = -1e9;
    for (let a = -2; a <= 2; a++) { const w = a * 0.1; for (let b = -3; b <= 3; b++) { const d = b * 0.07; const h = T.heightAt(hx + dx * d + lx * w, hz + dz * d + lz * w) + Math.sqrt(R2 - d * d); if (h > best) best = h; } }
    return best;
  }

  _solveSide(sd, k) {
    const s = this.state, cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
    const sF = s.steer[k * 2], sR = s.steer[k * 2 + 1];
    const hx0 = s.x + sd * K.track * sy, hz0 = s.z + sd * K.track * cy;
    const hub = (u, st) => {
      const c = Math.cos(st), sn = Math.sin(st);
      const dx = cy * c - sy * sn, dz = -sy * c - cy * sn, lx = sy * c + cy * sn, lz = cy * c - sy * sn;
      return this._contact(hx0 + u * cy, hz0 - u * sy, dx, dz, lx, lz);
    };
    let uF = K.a, uM = -K.b + K.lb / 2, uR = -K.b - K.lb / 2, gF = 0, gM = 0, gR = 0, phiB = 0, phiR = 0, Bu = 0, Bv = 0, Du = 0, Dv = 0;
    const Lr = Math.hypot(K.a + K.b, K.hf - K.hb2), base = Math.atan2(K.hb2 - K.hf, K.a + K.b);
    for (let it = 0; it < 6; it++) {
      if (it) { const uc = (uM + uR) / 2, c = Math.cos(phiB); uM = uc + K.lb / 2 * c; uR = uc - K.lb / 2 * c; }   // keep the bogie rigid
      gF = hub(uF, sF); gM = hub(uM, 0); gR = hub(uR, sR);
      phiB = Math.atan2(gM - gR, uM - uR);
      const cb = Math.cos(phiB), sb = Math.sin(phiB);
      Bu = uM - K.lb / 2 * cb - K.hb * sb; Bv = gM - K.lb / 2 * sb + K.hb * cb;
      const dv = gF - Bv, du = Math.sqrt(Math.max(1e-6, Lr * Lr - dv * dv));
      uF = Bu + du; phiR = Math.atan2(dv, du) - base;
      const cr = Math.cos(phiR), sr = Math.sin(phiR);
      Du = uF - (K.a * cr + K.hf * sr); Dv = gF - (K.a * sr - K.hf * cr);
    }
    return { uF, gF, uM, gM, uR, gR, phiB, phiR, Bu, Bv, Du, Dv };
  }

  updateKinematics() {
    const s = this.state, t = this.telemetry;
    this.root.position.set(s.x, 0, s.z); this.root.rotation.y = s.yaw;
    const L = this._solveSide(-1, 0), R = this._solveSide(1, 1);
    const pitch = (L.phiR + R.phiR) / 2;
    const roll = Math.asin(clamp((L.Dv - R.Dv) / (2 * K.pivotZ), -1, 1));
    this.body.position.set((L.Du + R.Du) / 2, (L.Dv + R.Dv) / 2, 0);
    this.body.rotation.set(roll, 0, pitch);
    this.rockers[0].position.set(L.Du, L.Dv, 0); this.rockers[0].rotation.z = L.phiR;
    this.rockers[1].position.set(R.Du, R.Dv, 0); this.rockers[1].rotation.z = R.phiR;
    this.bogies[0].position.set(L.Bu, L.Bv, 0); this.bogies[0].rotation.z = L.phiB;
    this.bogies[1].position.set(R.Bu, R.Bv, 0); this.bogies[1].rotation.z = R.phiB;
    const pts = [[L.uF, L.gF], [L.uM, L.gM], [L.uR, L.gR], [R.uF, R.gF], [R.uM, R.gM], [R.uR, R.gR]];
    const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
    for (let k = 0; k < 6; k++) {
      const wg = this.wheels[k], ud = wg.userData, p = pts[k];
      wg.position.set(p[0], p[1], ud.sd * K.track);
      const st = ud.steered ? s.steer[(k < 3 ? 0 : 2) + (k % 3 === 0 ? 0 : 1)] : 0;
      wg.rotation.y = st; ud.spin.rotation.z = -ud.sd * s.spin[k];
      const hx = s.x + p[0] * cy + ud.sd * K.track * sy, hz = s.z - p[0] * sy + ud.sd * K.track * cy;
      t.hubs[k] = new THREE.Vector3(hx, p[1], hz);
      // contact metrics against the rendered terrain
      const c = Math.cos(st), sn = Math.sin(st), dx = cy * c - sy * sn, dz = -sy * c - cy * sn, lx = sy * c + cy * sn, lz = cy * c - sy * sn;
      let gap = 1e9, pen = -1e9;
      for (let a = -2; a <= 2; a++) for (let b = -3; b <= 3; b++) {
        const d = b * 0.07, w = a * 0.1, arc = Math.sqrt(K.R * K.R - d * d);
        const g = p[1] - arc - this.terrain.heightAt(hx + dx * d + lx * w, hz + dz * d + lz * w);
        if (g < gap) gap = g; if (-g > pen) pen = -g;
      }
      t.gaps[k] = gap; t.penetration[k] = pen;
    }
    // differential bar + links
    const delta = (L.phiR - R.phiR) / 2;
    this.diff.rotation.y = delta;
    this.body.updateMatrix();
    for (let k = 0; k < 2; k++) {
      const sd = k === 0 ? -1 : 1, S = k === 0 ? L : R;
      const lug = new THREE.Vector3(S.Du - 0.27 * Math.sin(S.phiR), S.Dv + 0.27 * Math.cos(S.phiR), sd * 0.76);
      const end = new THREE.Vector3(sd * 0.68 * Math.sin(delta), 0.30, sd * 0.68 * Math.cos(delta)).applyMatrix4(this.body.matrix);
      setBone(this.links[k], end, lug);
    }
    t.pitch = pitch; t.roll = roll; t.diff = delta; t.phiR = [L.phiR, R.phiR]; t.phiB = [L.phiB, R.phiB];
    const bc = this.bodyWorld(new THREE.Vector3(0, -0.31, 0));
    t.clearance = bc.y - this.terrain.heightAt(bc.x, bc.z);
    t.bodyY = this.bodyWorld(new THREE.Vector3(0, 0, 0)).y;
    return t;
  }

  bodyWorld(v) { this.body.updateWorldMatrix(true, false); return v.applyMatrix4(this.body.matrixWorld); }
  setPose(x, z, yaw) { this.state.x = x; this.state.z = z; this.state.yaw = yaw; return this.updateKinematics(); }
}
