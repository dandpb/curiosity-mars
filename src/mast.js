// Remote Sensing Mast: fixed column with the two REMS booms, azimuth drum, elevating head with
// ChemCam, Mastcams and Navcams, plus the mast camera used for the picture-in-picture view.
import * as THREE from 'three';
import { roverMaterials } from './rover.js';
import { clamp, wrapPi } from './noise.js';

export const MAST = { base: new THREE.Vector3(0.64, 0.21, 0.40), elevY: 0.84 };
const D2R = Math.PI / 180, EL_LIMIT = 91 * D2R;
function cylY(r, len, mat, seg = 24, r2 = r) { return new THREE.Mesh(new THREE.CylinderGeometry(r2, r, len, seg), mat); }
function cylZ(r, len, mat, seg = 24) { const g = new THREE.CylinderGeometry(r, r, len, seg); g.rotateX(Math.PI / 2); return new THREE.Mesh(g, mat); }
function cylX(r, len, mat, seg = 24) { const g = new THREE.CylinderGeometry(r, r, len, seg); g.rotateZ(Math.PI / 2); return new THREE.Mesh(g, mat); }
function box(w, h, d, mat) { return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); }
function at(mesh, x, y, z) { mesh.position.set(x, y, z); return mesh; }
function tag(obj, id) { obj.userData.componentId = id; return obj; }

export class Mast {
  constructor(rover) {
    this.rover = rover;
    const m = roverMaterials(), g = this.group = new THREE.Group();
    g.position.copy(MAST.base); rover.body.add(g); tag(g, 'mast');
    // fixed column
    g.add(at(cylY(0.085, 0.05, m.white), 0, 0.025, 0)); g.add(at(cylY(0.06, 0.62, m.white, 24, 0.05), 0, 0.36, 0));
    g.add(at(cylY(0.063, 0.03, m.orange), 0, 0.20, 0)); g.add(at(cylY(0.055, 0.03, m.orange), 0, 0.56, 0));
    // REMS booms, ~1.5 m above the ground, 120 degrees apart
    const boom = (dx, dz) => {
      const b = new THREE.Group(); tag(b, 'rems');
      const dir = new THREE.Vector3(dx, 0, dz).normalize();
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.31, 10), m.gray);
      tube.position.copy(dir).multiplyScalar(0.055 + 0.155); tube.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); b.add(tube);
      const head = box(0.035, 0.03, 0.035, m.white); head.position.copy(dir).multiplyScalar(0.375); b.add(head);
      b.add(at(box(0.05, 0.05, 0.05, m.gray), dir.x * 0.07, 0, dir.z * 0.07));
      b.position.y = 0.36; g.add(b); return b;
    };
    boom(1, 0); boom(-0.5, 0.866);   // 120 degrees apart
    // azimuth stage
    const az = this.azGroup = new THREE.Group(); g.add(az); tag(az, 'mast');
    az.add(at(cylY(0.075, 0.07, m.gray), 0, 0.705, 0)); az.add(at(cylY(0.078, 0.012, m.black), 0, 0.745, 0));
    for (const z of [-0.19, 0.19]) az.add(at(box(0.07, 0.13, 0.02, m.white), 0, 0.80, z));
    // elevating head
    const h = this.head = new THREE.Group(); h.position.y = MAST.elevY; az.add(h);
    h.add(cylZ(0.03, 0.40, m.gray));
    h.add(tag(at(box(0.22, 0.22, 0.34, m.white), 0.02, 0.05, 0), 'chemcam'));
    const eye = new THREE.Group(); eye.position.set(0.132, 0.085, 0); tag(eye, 'chemcam'); h.add(eye);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.012, 12, 36), m.metal); ring.rotation.y = Math.PI / 2; eye.add(ring);
    eye.add(at(cylX(0.052, 0.012, m.glass), 0, 0, 0)); eye.add(at(cylX(0.018, 0.02, m.metal), 0.008, 0, 0));
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; eye.add(at(cylX(0.005, 0.01, m.gray, 6), 0.008, 0.075 * Math.cos(a), 0.075 * Math.sin(a))); }
    // camera bar: Mastcams (24.5 cm baseline) inside, Navcam pairs outside
    const bar = new THREE.Group(); bar.position.set(0.085, -0.075, 0); h.add(bar);
    bar.add(tag(at(box(0.10, 0.10, 0.50, m.white), 0, 0, 0), 'mastcam'));
    bar.add(tag(at(box(0.06, 0.05, 0.07, m.gray), 0.025, -0.005, 0), 'mastcam'));
    const mc = new THREE.Group(); mc.position.set(0.052, 0, 0); tag(mc, 'mastcam'); bar.add(mc);
    for (const [z, s] of [[-0.1225, 0.075], [0.1225, 0.055]]) { mc.add(at(box(0.012, s + 0.015, s + 0.015, m.gray), 0, 0, z)); mc.add(at(box(0.006, s, s, m.glass), 0.006, 0, z)); }
    const nv = new THREE.Group(); nv.position.set(0.0, 0, 0); tag(nv, 'navcam'); bar.add(nv);
    for (const z of [-0.275, 0.275]) {
      nv.add(at(box(0.075, 0.115, 0.075, m.gray), 0.005, 0, z));
      for (const y of [0.03, -0.03]) { nv.add(at(cylX(0.017, 0.02, m.black), 0.045, y, z)); nv.add(at(cylX(0.012, 0.004, m.glass), 0.056, y, z)); }
      const loop = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.006, 8, 20, Math.PI), m.orange); loop.position.set(0, 0, z + Math.sign(z) * 0.04); loop.rotation.y = Math.PI / 2; bar.add(loop);
    }
    this.camera = new THREE.PerspectiveCamera(34, 4 / 3, 0.12, 9000);
    this.camera.position.set(0.21, -0.03, 0); this.camera.rotation.y = -Math.PI / 2; h.add(this.camera);
    this.az = 0; this.el = 0; this.azT = 0; this.elT = 0; this.rate = 1.5;
    this.apply();
    rover.addComponent('mast', 'Remote Sensing Mast', 'Azimuth and elevation gimbal giving the camera head a full 360 degree view from about 2 m above the ground.', az, new THREE.Vector3(0, 0.2, 0), 1.8);
    rover.addComponent('chemcam', 'ChemCam', 'A 110 mm telescope that fires a laser at a rock and reads the spectrum of the resulting plasma.', eye, new THREE.Vector3(0.05, 0, 0), 0.8);
    rover.addComponent('mastcam', 'Mastcam', 'Two colour cameras (34 mm and 100 mm lenses) 24.5 cm apart for stereo panoramas.', mc, new THREE.Vector3(0.05, 0, 0), 0.8);
    rover.addComponent('navcam', 'Navcams', 'Two stereo pairs of 45 degree black-and-white cameras used for driving.', nv, new THREE.Vector3(0.05, 0, 0.275), 0.8);
    rover.addComponent('rems', 'REMS wind booms', 'Wind, humidity and ground-temperature sensors on the mast, about 1.5 m up and 120 degrees apart.', g, new THREE.Vector3(0.38, 0.36, 0), 1.2);
  }
  apply() { this.azGroup.rotation.y = this.az; this.head.rotation.z = this.el; }
  setTargets(azDeg, elDeg) { this.azT = azDeg * D2R; this.elT = clamp(elDeg * D2R, -91 * D2R, 91 * D2R); }
  // Slew both axes together toward their targets at a limited rate.
  update(dt) {
    const da = wrapPi(this.azT - this.az), de = this.elT - this.el, max = this.rate * dt;
    this.az = wrapPi(this.az + clamp(da, -max, max)); this.el = clamp(this.el + clamp(de, -max, max), -EL_LIMIT, EL_LIMIT);
    if (Math.abs(da) < 1e-5) this.az = this.azT; if (Math.abs(de) < 1e-5) this.el = clamp(this.elT, -EL_LIMIT, EL_LIMIT);
    this.apply();
  }
  lookAtWorld(p) {
    this.rover.body.updateWorldMatrix(true, false);
    const d = this.rover.body.worldToLocal(p.clone()).sub(MAST.base); d.y -= MAST.elevY;
    this.azT = Math.atan2(-d.z, d.x); this.elT = clamp(Math.atan2(d.y, Math.hypot(d.x, d.z)), -91 * D2R, 91 * D2R);
  }
  forwardWorld() { this.camera.updateWorldMatrix(true, false); return new THREE.Vector3(0, 0, -1).transformDirection(this.camera.matrixWorld); }
}
