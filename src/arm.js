// Robotic arm: 5 joints (shoulder azimuth, shoulder elevation, elbow, wrist, turret roll).
// Closed-form FK/IK in body-local coordinates; all joints are driven together (coordinated moves).
import * as THREE from 'three';
import { roverMaterials } from './rover.js';
import { clamp, ease, wrapPi } from './noise.js';

export const ARM = { S: new THREE.Vector3(1.02, 0.12, -0.38), L1: 0.88, L2: 0.82, L3: 0.26, LT: 0.22, FEED: 0.045 };
// Tool layout around the turret axis. phi is measured from the drill ("six o'clock") position.
// r = distance from the turret centre to the tool tip.
export const TOOLS = {
  drill: { name: 'Drill', phi: 0, r: 0.36 },
  chimra: { name: 'CHIMRA', phi: Math.PI / 3, r: 0.35 },
  apxs: { name: 'APXS', phi: 2 * Math.PI / 3, r: 0.355 },
  mahli: { name: 'MAHLI', phi: 200 * Math.PI / 180, r: 0.36 },
  drt: { name: 'DRT', phi: 240 * Math.PI / 180, r: 0.3425 }
};
export const LIMITS = [[-Math.PI, Math.PI], [-1.35, 1.75], [-2.95, 2.95], [-2.95, 2.95], [-3.05, 3.05]];  // rad
export const POSES = {
  stow: [-65, 32, -150, 118, 0].map(d => d * Math.PI / 180),
  ready: [0, 35, -95, 60, 0].map(d => d * Math.PI / 180)
};
const D2R = Math.PI / 180;

function cylY(r, len, mat, seg = 20, r2 = r) { return new THREE.Mesh(new THREE.CylinderGeometry(r2, r, len, seg), mat); }
function cylZ(r, len, mat, seg = 24) { const g = new THREE.CylinderGeometry(r, r, len, seg); g.rotateX(Math.PI / 2); return new THREE.Mesh(g, mat); }
function cylX(r, len, mat, seg = 24) { const g = new THREE.CylinderGeometry(r, r, len, seg); g.rotateZ(Math.PI / 2); return new THREE.Mesh(g, mat); }
function box(w, h, d, mat) { return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); }
function at(mesh, x, y, z) { mesh.position.set(x, y, z); return mesh; }
function tag(obj, id) { obj.userData.componentId = id; return obj; }
function tubeX(len, r, mat) { const g = new THREE.CylinderGeometry(r, r, len, 16); g.rotateZ(Math.PI / 2); g.translate(len / 2, 0, 0); return new THREE.Mesh(g, mat); }

export class Arm {
  constructor(rover) {
    const m = roverMaterials(), A = ARM;
    this.rover = rover;
    this.q = POSES.stow.slice();
    this.tool = 'drill';
    this.move = null; this.feed = 0; this.bitSpin = 0;
    this.base = new THREE.Group(); this.base.position.copy(A.S); rover.body.add(this.base);
    this.shoulder = new THREE.Group(); this.base.add(this.shoulder);
    this.elbow = new THREE.Group(); this.elbow.position.set(A.L1, 0, 0); this.shoulder.add(this.elbow);
    this.wrist = new THREE.Group(); this.wrist.position.set(A.L2, 0, 0); this.elbow.add(this.wrist);
    this.turret = new THREE.Group(); this.turret.position.set(A.L3, 0, 0); this.wrist.add(this.turret);
    const root = this.base; tag(root, 'arm');
    // shoulder azimuth + elevation housings
    root.add(at(cylY(0.085, 0.09, m.white), 0, 0.045, 0)); root.add(at(cylY(0.087, 0.02, m.black), 0, 0.07, 0));
    this.shoulder.add(cylZ(0.075, 0.17, m.black)); this.shoulder.add(at(cylZ(0.05, 0.19, m.gold), 0, 0, 0));
    this.shoulder.add(tubeX(A.L1, 0.045, m.white)); this.shoulder.add(at(box(0.05, 0.05, 0.05, m.orange), A.L1 * 0.5, 0.05, 0));
    this.elbow.add(cylZ(0.065, 0.15, m.black)); this.elbow.add(at(cylZ(0.04, 0.17, m.gold), 0, 0, 0));
    this.elbow.add(tubeX(A.L2, 0.04, m.white)); this.elbow.add(at(box(0.05, 0.05, 0.05, m.orange), A.L2 * 0.45, 0.045, 0));
    this.wrist.add(cylZ(0.055, 0.13, m.black)); this.wrist.add(tubeX(A.L3, 0.035, m.white));
    // turret hub
    const t = this.turret; tag(t, 'turret');
    t.add(at(cylX(0.06, 0.10, m.gray), 0.05, 0, 0)); t.add(at(cylX(0.09, 0.10, m.metal), 0.17, 0, 0));
    const dev = (key) => { const g = new THREE.Group(); g.position.set(A.LT, 0, 0); g.rotation.x = -TOOLS[key].phi; tag(g, key); t.add(g); g.add(at(box(0.05, 0.15, 0.06, m.gray), 0, -0.13, 0)); return g; };
    // drill (PADS): body, chuck, two stabilizer prongs, bit that feeds into the rock
    const dr = dev('drill');
    dr.add(at(box(0.16, 0.17, 0.14, m.white), 0, -0.21, 0)); dr.add(at(box(0.06, 0.12, 0.05, m.gray), 0.10, -0.20, 0)); dr.add(at(box(0.04, 0.04, 0.15, m.gold), -0.07, -0.15, 0));
    dr.add(at(cylY(0.034, 0.07, m.metal), 0, -0.315, 0));
    for (const z of [-0.04, 0.04]) dr.add(at(cylY(0.005, 0.08, m.metal, 8), 0, -0.32, z));
    dr.add(at(box(0.03, 0.012, 0.10, m.gray), 0, -0.283, 0));
    this.feedGroup = new THREE.Group(); dr.add(this.feedGroup);
    this.bit = new THREE.Group(); this.feedGroup.add(this.bit);
    this.bit.add(at(cylY(0.008, 0.124, m.metal, 12), 0, -0.287, 0)); this.bit.add(at(cylY(0.002, 0.012, m.metal, 12, 0.008), 0, -0.355, 0));  // tip flush with the prongs at zero feed
    this.bit.add(at(box(0.02, 0.05, 0.004, m.gray), 0, -0.33, 0));  // flutes make the spin visible
    // CHIMRA: box with sieve stack and scoop
    const ch = dev('chimra');
    ch.add(at(box(0.22, 0.18, 0.17, m.white), 0, -0.22, 0)); ch.add(at(cylY(0.06, 0.05, m.metal), 0.0, -0.325, 0.04)); ch.add(at(box(0.10, 0.08, 0.10, m.gray), 0.13, -0.26, 0)); ch.add(at(box(0.085, 0.01, 0.085, m.glass), 0.13, -0.301, 0));
    // APXS
    const ap = dev('apxs');
    ap.add(at(box(0.07, 0.10, 0.07, m.gray), 0, -0.20, 0)); ap.add(at(cylY(0.04, 0.10, m.white), 0, -0.30, 0)); ap.add(at(cylY(0.048, 0.015, m.metal), 0, -0.347, 0));
    // MAHLI
    const ma = dev('mahli');
    ma.add(at(box(0.08, 0.09, 0.08, m.gray), 0, -0.18, 0)); ma.add(at(cylY(0.038, 0.13, m.white), 0, -0.29, 0)); ma.add(at(cylY(0.03, 0.004, m.glass), 0, -0.357, 0));
    const cover = at(cylY(0.042, 0.006, m.gray), 0.07, -0.33, 0); cover.rotation.z = 1.1; ma.add(cover);
    // DRT brush
    const dt = dev('drt');
    dt.add(at(cylY(0.03, 0.09, m.gray), 0, -0.27, 0)); dt.add(at(cylY(0.034, 0.025, m.black), 0, -0.33, 0)); dt.add(at(cylY(0.036, 0.006, m.metal), 0, -0.316, 0));
    this.apply();
    rover.addComponent('arm', 'Robotic arm', 'Five joints (shoulder azimuth, shoulder elevation, elbow, wrist, turret) with a 2.1 m reach, used to place instruments on rocks.', this.elbow, new THREE.Vector3(0.3, 0.05, 0), 2.6);
    rover.addComponent('turret', 'Turret', 'A 60 cm cross-shaped tool head that rotates 350 degrees to bring each instrument to the work surface.', t, new THREE.Vector3(0.2, 0.1, 0), 1.4);
    rover.addComponent('drill', 'Drill (PADS)', 'Rotary-percussive drill that makes a 1.6 cm hole up to about 6 cm deep; two prongs brace it against the rock.', dr, new THREE.Vector3(0, -0.3, 0), 0.9);
    rover.addComponent('apxs', 'APXS', 'Alpha Particle X-ray Spectrometer: measures the elemental composition of rock or soil.', ap, new THREE.Vector3(0, -0.3, 0), 0.9);
    rover.addComponent('chimra', 'CHIMRA', 'Scoop, sieves and portioners that prepare samples for the SAM and CheMin laboratories.', ch, new THREE.Vector3(0, -0.25, 0), 1.0);
    rover.addComponent('mahli', 'MAHLI', 'Mars Hand Lens Imager: a focusable macro camera with its own dust cover.', ma, new THREE.Vector3(0, -0.3, 0), 0.9);
    rover.addComponent('drt', 'Dust Removal Tool', 'A spinning brush that clears dust from rock surfaces.', dt, new THREE.Vector3(0, -0.3, 0), 0.9);
  }

  apply() {
    const q = this.q;
    this.base.rotation.y = q[0]; this.shoulder.rotation.z = q[1]; this.elbow.rotation.z = q[2]; this.wrist.rotation.z = q[3]; this.turret.rotation.x = q[4];
    this.feedGroup.position.y = -this.feed; this.bit.rotation.y = this.bitSpin;
  }
  setJoints(q) { for (let i = 0; i < 5; i++) this.q[i] = clamp(q[i], LIMITS[i][0], LIMITS[i][1]); this.move = null; this.apply(); }

  // Forward kinematics in body-local coordinates.
  fk(q = this.q, tool = this.tool) {
    const A = ARM, a2 = q[1], a23 = q[1] + q[2], a = q[1] + q[2] + q[3], T = TOOLS[tool];
    const u = A.L1 * Math.cos(a2) + A.L2 * Math.cos(a23) + (A.L3 + A.LT) * Math.cos(a);
    const v = A.L1 * Math.sin(a2) + A.L2 * Math.sin(a23) + (A.L3 + A.LT) * Math.sin(a);
    const ex = new THREE.Vector3(Math.cos(q[0]), 0, -Math.sin(q[0])), ey = new THREE.Vector3(0, 1, 0), ez = new THREE.Vector3(Math.sin(q[0]), 0, Math.cos(q[0]));
    const center = A.S.clone().addScaledVector(ex, u).addScaledVector(ey, v);
    const axis = ex.clone().multiplyScalar(Math.cos(a)).addScaledVector(ey, Math.sin(a));
    const ph = ex.clone().multiplyScalar(Math.cos(a + Math.PI / 2)).addScaledVector(ey, Math.sin(a + Math.PI / 2));
    const ang = q[4] - T.phi;
    const dir = ph.clone().multiplyScalar(-Math.cos(ang)).addScaledVector(ez, -Math.sin(ang));
    return { center, axis, ph, ez, dir, tip: center.clone().addScaledVector(dir, T.r) };
  }

  // Inverse kinematics: put the tool tip at target with the tool pointing along -normal (body-local).
  solveIK(target, normal, tool = this.tool) {
    const A = ARM, T = TOOLS[tool];
    // The tool points along -normal, so the turret centre sits one tool length back along the normal.
    // The arm only moves in a vertical plane through the shoulder, so that plane is aimed at the centre.
    const cx = target.x + normal.x * T.r - A.S.x, cy = target.y + normal.y * T.r - A.S.y, cz = target.z + normal.z * T.r - A.S.z;
    const r = Math.hypot(cx, cz);
    if (r < 1e-4) return null;
    const q1 = Math.atan2(-cz, cx), exx = cx / r, exz = cz / r;
    const nu = normal.x * exx + normal.z * exz, nv = normal.y, nl = Math.hypot(nu, nv) || 1;
    const cu = r, cv = cy;
    let au = nv / nl, av = -nu / nl; if (au < -1e-6 || (Math.abs(au) <= 1e-6 && av < 0)) { au = -au; av = -av; }
    const wu = cu - au * (A.L3 + A.LT), wv = cv - av * (A.L3 + A.LT), dist = Math.hypot(wu, wv);
    if (dist > A.L1 + A.L2 - 0.005 || dist < Math.abs(A.L1 - A.L2) + 0.02) return null;
    const q3 = -Math.acos(clamp((dist * dist - A.L1 * A.L1 - A.L2 * A.L2) / (2 * A.L1 * A.L2), -1, 1));
    const q2 = Math.atan2(wv, wu) - Math.atan2(A.L2 * Math.sin(q3), A.L1 + A.L2 * Math.cos(q3));
    const a = Math.atan2(av, au), q4 = wrapPi(a - (q2 + q3));
    const ez = new THREE.Vector3(Math.sin(q1), 0, Math.cos(q1));
    const ph = new THREE.Vector3(exx * Math.cos(a + Math.PI / 2), Math.sin(a + Math.PI / 2), exz * Math.cos(a + Math.PI / 2));
    const q5 = wrapPi(Math.atan2(normal.dot(ez), normal.dot(ph)) + T.phi);
    const q = [q1, q2, q3, q4, q5];
    return q.every((v, i) => v >= LIMITS[i][0] - 1e-6 && v <= LIMITS[i][1] + 1e-6) ? q : null;
  }

  // Coordinated joint-space move: every joint starts and finishes together.
  moveJoints(target, speed = 0.7) {
    const from = this.q.slice(), to = target.map((v, i) => clamp(v, LIMITS[i][0], LIMITS[i][1]));
    let maxD = 0; for (let i = 0; i < 5; i++) maxD = Math.max(maxD, Math.abs(wrapPi(to[i] - from[i])));
    this.move = { kind: 'joint', from, to, T: Math.max(0.8, maxD / speed), t: 0 };
    return this.move.T;
  }
  // Coordinated task-space move: the tool tip travels a lifted path while staying oriented toward the goal.
  moveToPose(target, normal, tool = this.tool, opts = {}) {
    const goal = this.solveIK(target, normal, tool); if (!goal) return false;
    const start = this.fk(this.q, tool), dGoal = normal.clone().negate();
    const dist = start.tip.distanceTo(target), ang = start.dir.angleTo(dGoal);
    const T = opts.duration || Math.max(1.2, dist / 0.22 + ang * 1.4);
    this.move = { kind: 'pose', start, startQ: this.q.slice(), goal, target: target.clone(), dGoal, tool, lift: opts.lift === undefined ? 0.10 : opts.lift, T, t: 0 };
    this.tool = tool; return true;
  }
  get moving() { return !!this.move; }

  update(dt) {
    const mv = this.move;
    if (mv) {
      mv.t += dt; const s = ease(clamp(mv.t / mv.T, 0, 1));
      if (mv.kind === 'joint') { for (let i = 0; i < 5; i++) this.q[i] = mv.from[i] + wrapPi(mv.to[i] - mv.from[i]) * s; }
      else {
        const p = mv.start.tip.clone().lerp(mv.target, s); p.y += mv.lift * Math.sin(Math.PI * s);
        const d = slerpDir(mv.start.dir, mv.dGoal, s);
        const q = this.solveIK(p, d.negate(), mv.tool);
        if (q) this.q = q; else for (let i = 0; i < 5; i++) this.q[i] = mv.startQ[i] + wrapPi(mv.goal[i] - mv.startQ[i]) * s;
      }
      if (mv.t >= mv.T) { this.q = (mv.kind === 'joint' ? mv.to : mv.goal).slice(); this.move = null; }
    }
    this.apply();
  }
}

function slerpDir(a, b, s) {
  const dot = clamp(a.dot(b), -1, 1), th = Math.acos(dot);
  if (th < 1e-4) return a.clone().lerp(b, s).normalize();
  if (th > Math.PI - 1e-3) { const ax = Math.abs(a.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0); const n = new THREE.Vector3().crossVectors(a, ax).normalize(); return a.clone().applyAxisAngle(n, th * s); }
  const sa = Math.sin(th);
  return a.clone().multiplyScalar(Math.sin((1 - s) * th) / sa).addScaledVector(b, Math.sin(s * th) / sa).normalize();
}
