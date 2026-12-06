// Mars terrain: one analytic height function sampled on a non-uniform grid
// (0.25 m cells in the drivable core, growing outward to the horizon).
import * as THREE from 'three';
import { fbm, vnoise, mulberry32, clamp, lerp, smooth } from './noise.js';
import { makeGroundTextures, makeSlabTexture } from './textures.js';

export const FINE_HALF = 36;      // half-size of the fine (drivable) square, m
export const CELL = 0.25;         // fine grid spacing, m
export const DRIVE_LIMIT = 34;    // rover reference point stays within +-DRIVE_LIMIT
export const HILL = { x: 19, z: -19, sigma: 10.5, h: 5.0 };
export const SLAB = { x: 9.0, z: 3.0, yaw: 0.30, drillLocal: [-0.40, -0.15] };

const CRATERS = [
  { x: -17, z: 15, r: 5.0, d: 0.85 }, { x: 13, z: 21, r: 3.2, d: 0.5 }, { x: -24, z: -20, r: 6.5, d: 1.1 },
  { x: 26, z: 9, r: 2.6, d: 0.38 }, { x: -7, z: -28, r: 4.2, d: 0.7 }, { x: 30, z: 28, r: 8, d: 1.4 }, { x: -30, z: 30, r: 3, d: 0.45 }
];

export function rawHeight(x, z) {
  let h = 1.5 * fbm(x / 75, z / 75, 3, 11) + 0.32 * fbm(x / 18, z / 18, 3, 23) + 0.07 * fbm(x / 5, z / 5, 2, 37) + 0.012 * vnoise(x / 1.4, z / 1.4, 51);
  { const dx = x - HILL.x, dz = z - HILL.z; h += HILL.h * Math.exp(-(dx * dx + dz * dz) / (2 * HILL.sigma * HILL.sigma)); }
  for (const c of CRATERS) {
    const dx = x - c.x, dz = z - c.z; const r = Math.sqrt(dx * dx + dz * dz) / c.r;
    if (r < 2.2) { if (r < 1) h += c.d * (r * r - 1) * (1 - 0.15 * r * r); h += c.d * 0.28 * Math.exp(-((r - 1) * (r - 1)) / 0.045); }
  }
  const d = Math.sqrt(x * x + z * z);
  if (d > 200) {
    const k = smooth(200, 1600, d);
    h += k * (220 * fbm(x / 1100, z / 1100, 4, 71) + 90 * Math.abs(fbm(x / 420, z / 420, 3, 83)) + 30 * fbm(x / 140, z / 140, 3, 97));
    h += smooth(1500, 2900, d) * (300 + 120 * fbm(x / 600, z / 600, 3, 113));
    const mx = x - 2100, mz = z + 1300; h += 780 * Math.exp(-(mx * mx + mz * mz) / (2 * 700 * 700));
  }
  return h;
}

function makeRockGeometry(seed, detail) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position, rnd = mulberry32(seed), v = new THREE.Vector3();
  const planes = [];
  for (let i = 0; i < 7; i++) planes.push({ n: new THREE.Vector3(rnd() * 2 - 1, (rnd() * 2 - 1) * 0.7, rnd() * 2 - 1).normalize(), d: 0.55 + rnd() * 0.35 });
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    for (const pl of planes) { const dd = v.dot(pl.n); if (dd > pl.d) v.addScaledVector(pl.n, pl.d - dd); }
    v.multiplyScalar(0.95 + 0.10 * Math.sin(7 * v.x + seed) * Math.sin(9 * v.y + 2 * seed) * Math.sin(8 * v.z + 3 * seed));
    if (v.y < -0.35) v.y = -0.35;
    v.y *= 0.78;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

function makeSlabGeometry(seed, ex, ez) {
  const rnd = mulberry32(seed), N = 34, ring = [], pos = [], uv = [];
  const top = (lx, lz) => 0.24 - 0.04 * lx + 0.025 * lz;
  const ph1 = rnd() * 6, ph2 = rnd() * 6;
  for (let k = 0; k < N; k++) {
    const a = k / N * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    const r = Math.pow(Math.pow(Math.abs(ca) / ex, 2.5) + Math.pow(Math.abs(sa) / ez, 2.5), -1 / 2.5) * (0.95 + 0.09 * Math.sin(a * 3 + ph1) + 0.05 * Math.sin(a * 7 + ph2));
    ring.push([r * ca, r * sa]);
  }
  const tri = (a, b, c) => { for (const q of [a, b, c]) { pos.push(q[0], q[1], q[2]); uv.push(q[0] * 0.55 + 0.5, q[2] * 0.55 + 0.5); } };
  const c0 = [0, top(0, 0), 0];
  for (let k = 0; k < N; k++) {
    const [x0, z0] = ring[k], [x1, z1] = ring[(k + 1) % N];
    const t0 = [x0, top(x0, z0), z0], t1 = [x1, top(x1, z1), z1];
    const m0 = [x0 * 1.06, top(x0, z0) - 0.05, z0 * 1.06], m1 = [x1 * 1.06, top(x1, z1) - 0.05, z1 * 1.06];
    const b0 = [x0 * 1.22, -0.42, z0 * 1.22], b1 = [x1 * 1.22, -0.42, z1 * 1.22];
    tri(c0, t1, t0); tri(t0, t1, m1); tri(t0, m1, m0); tri(m0, m1, b1); tri(m0, b1, b0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

export class Terrain {
  constructor() {
    const fineN = Math.round(2 * FINE_HALF / CELL);   // cells across the fine square
    const outer = [];
    let step = CELL, pos = FINE_HALF;
    while (step < 80) { step *= 1.22; pos += step; outer.push(pos); }
    while (pos < 3000) { pos += 80; outer.push(pos); }
    const axis = [];
    for (let i = outer.length - 1; i >= 0; i--) axis.push(-outer[i]);
    for (let i = 0; i <= fineN; i++) axis.push(-FINE_HALF + i * CELL);
    for (let i = 0; i < outer.length; i++) axis.push(outer[i]);
    this.axis = Float64Array.from(axis);
    this.n = axis.length; this.fine0 = outer.length; this.fineN = fineN;
    const n = this.n, H = this.h = new Float32Array(n * n);
    for (let j = 0; j < n; j++) { const z = axis[j]; for (let i = 0; i < n; i++) H[j * n + i] = rawHeight(axis[i], z); }
    this.group = new THREE.Group();
    this.obstacles = [];
    this._buildMesh();
    this._buildSlab();
    this._buildRocks();
  }

  _locate(v) {
    const ax = this.axis; let lo = 0, hi = this.n - 1;
    if (v <= ax[0]) return 0; if (v >= ax[hi]) return hi - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ax[m] <= v) lo = m; else hi = m; }
    return lo;
  }

  // Height of the rendered triangle mesh at (x, z): exact match with the geometry.
  heightAt(x, z) {
    const ax = this.axis, n = this.n, H = this.h;
    let i = (x >= -FINE_HALF && x < FINE_HALF) ? this.fine0 + Math.floor((x + FINE_HALF) / CELL) : this._locate(x);
    let j = (z >= -FINE_HALF && z < FINE_HALF) ? this.fine0 + Math.floor((z + FINE_HALF) / CELL) : this._locate(z);
    if (i > n - 2) i = n - 2; if (j > n - 2) j = n - 2;
    const x0 = ax[i], x1 = ax[i + 1], z0 = ax[j], z1 = ax[j + 1];
    const fx = (x - x0) / (x1 - x0), fz = (z - z0) / (z1 - z0);
    const k = j * n + i, h00 = H[k], h10 = H[k + 1], h01 = H[k + n], h11 = H[k + n + 1];
    return fx + fz <= 1 ? h00 + (h10 - h00) * fx + (h01 - h00) * fz : h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
  }

  normalAt(x, z, e = 0.2) {
    const hx = this.heightAt(x + e, z) - this.heightAt(x - e, z), hz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    return new THREE.Vector3(-hx, 2 * e, -hz).normalize();
  }
  slopeDeg(x, z) { return Math.acos(clamp(this.normalAt(x, z).y, -1, 1)) * 180 / Math.PI; }

  // March a ray against the height field.
  raycast(o, d, maxT = 900) {
    let t = 0, prev = 0;
    while (t < maxT) {
      if (o.y + d.y * t < this.heightAt(o.x + d.x * t, o.z + d.z * t)) {
        let a = prev, b = t;
        for (let i = 0; i < 26; i++) { const m = (a + b) / 2; if (o.y + d.y * m < this.heightAt(o.x + d.x * m, o.z + d.z * m)) b = m; else a = m; }
        return new THREE.Vector3(o.x + d.x * b, o.y + d.y * b, o.z + d.z * b);
      }
      prev = t; t += clamp(t * 0.02, 0.06, 4);
    }
    return null;
  }

  _buildMesh() {
    const n = this.n, ax = this.axis, H = this.h;
    const pos = new Float32Array(n * n * 3), nor = new Float32Array(n * n * 3), col = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2);
    const C = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
    const cBase = C(0xb5774c), cDark = C(0x8f5a3a), cDust = C(0xd09a6c), cRock = C(0x6f5244), cS2 = C(0xc9956a), cS3 = C(0x7a5038);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, x = ax[i], z = ax[j], h = H[k];
      pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;
      const il = Math.max(0, i - 1), ir = Math.min(n - 1, i + 1), jd = Math.max(0, j - 1), ju = Math.min(n - 1, j + 1);
      const dhdx = (H[j * n + ir] - H[j * n + il]) / (ax[ir] - ax[il]);
      const dhdz = (H[ju * n + i] - H[jd * n + i]) / (ax[ju] - ax[jd]);
      const l = Math.hypot(dhdx, 1, dhdz);
      nor[k * 3] = -dhdx / l; nor[k * 3 + 1] = 1 / l; nor[k * 3 + 2] = -dhdz / l;
      uv[k * 2] = x / 3.0; uv[k * 2 + 1] = z / 3.0;
      const d2 = Math.hypot(x, z), slope = 1 - 1 / l;
      const t = 0.5 + 0.5 * fbm(x / 11, z / 11, 2, 201);
      let r = lerp(cDark[0], cBase[0], t), g = lerp(cDark[1], cBase[1], t), b = lerp(cDark[2], cBase[2], t);
      const dust = smooth(0.012, 0.0, slope) * (0.35 + 0.65 * (0.5 + 0.5 * fbm(x / 3.7, z / 3.7, 2, 211))) * 0.7;
      r = lerp(r, cDust[0], dust); g = lerp(g, cDust[1], dust); b = lerp(b, cDust[2], dust);
      const rock = smooth(0.02, 0.07, slope) * 0.75;
      r = lerp(r, cRock[0], rock); g = lerp(g, cRock[1], rock); b = lerp(b, cRock[2], rock);
      // mid-field albedo: wind-scoured darker patches break up the uniform orange
      // (warped and soft-edged, so the patches read as geology rather than as flat decals)
      const wx = 7 * fbm(x / 60, z / 60, 2, 231), wz = 7 * fbm(x / 60 + 40, z / 60 - 40, 2, 233);
      const patch = smooth(0.46, 0.80, fbm((x + wx) / 30, (z + wz) / 30, 4, 223)) * smooth(40, 110, d2) * 0.42;
      r = lerp(r, cS3[0], patch); g = lerp(g, cS3[1], patch); b = lerp(b, cS3[2], patch);
      if (d2 > 150) {
        const band = 0.5 + 0.5 * Math.sin(h / 22 + 2.5 * fbm(x / 500, z / 500, 2, 301));
        const far = smooth(150, 700, d2) * 0.8;
        r = lerp(r, lerp(cS3[0], cS2[0], band), far); g = lerp(g, lerp(cS3[1], cS2[1], band), far); b = lerp(b, lerp(cS3[2], cS2[2], band), far);
      }
      col[k * 3] = r * 1.22; col[k * 3 + 1] = g * 1.22; col[k * 3 + 2] = b * 1.22;
    }
    const idx = new Uint32Array((n - 1) * (n - 1) * 6); let p = 0;
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      idx[p++] = a; idx[p++] = c; idx[p++] = b; idx[p++] = b; idx[p++] = c; idx[p++] = d;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    const tex = makeGroundTextures();
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, map: tex.map, normalMap: tex.normalMap, normalScale: new THREE.Vector2(0.7, 0.7), roughness: 0.96, metalness: 0 });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.receiveShadow = true; this.mesh.name = 'terrain';
    this.group.add(this.mesh);
  }

  _buildSlab() {
    const group = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ map: makeSlabTexture(), color: 0xe8e0d6, roughness: 0.92, metalness: 0 });
    const top = (lx, lz) => 0.24 - 0.04 * lx + 0.025 * lz;
    const main = new THREE.Mesh(makeSlabGeometry(11, 0.80, 0.68), mat);
    main.castShadow = true; main.receiveShadow = true; main.userData.componentId = 'slab'; main.name = 'drill-slab';
    group.add(main);
    for (const [lx, lz, ex, ez, sd] of [[1.55, 0.95, 0.42, 0.34, 12], [0.95, -1.35, 0.36, 0.30, 13], [-0.2, 1.5, 0.30, 0.26, 14]]) {
      const m = new THREE.Mesh(makeSlabGeometry(sd, ex, ez), mat);
      m.position.set(lx, -0.05, lz); m.rotation.y = sd * 0.7; m.scale.setScalar(0.9); m.castShadow = true; m.receiveShadow = true;
      group.add(m);
    }
    group.position.set(SLAB.x, this.heightAt(SLAB.x, SLAB.z) - 0.03, SLAB.z);
    group.rotation.y = SLAB.yaw;
    group.updateMatrixWorld(true);
    this.group.add(group);
    const nLocal = new THREE.Vector3(0.04, 1, -0.025).normalize();
    this.slab = {
      group, mesh: main, top,
      drillLocal: new THREE.Vector3(SLAB.drillLocal[0], top(SLAB.drillLocal[0], SLAB.drillLocal[1]), SLAB.drillLocal[1]),
      drillPoint: group.localToWorld(new THREE.Vector3(SLAB.drillLocal[0], top(SLAB.drillLocal[0], SLAB.drillLocal[1]), SLAB.drillLocal[1])),
      drillNormal: nLocal.clone().transformDirection(group.matrixWorld),
      // rover pose that puts the drill point 1.95 m ahead and 0.15 m left of the rover reference
      goalPose() {
        const u = SLAB.drillLocal[0] - 1.95, zl = SLAB.drillLocal[1] + 0.15, c = Math.cos(SLAB.yaw), s = Math.sin(SLAB.yaw);
        return { x: SLAB.x + u * c + zl * s, z: SLAB.z - u * s + zl * c, yaw: SLAB.yaw };
      }
    };
    this.obstacles.push({ x: SLAB.x, z: SLAB.z, r: 0.85, slab: true });
  }

  _buildRocks() {
    const rnd = mulberry32(2024);
    const goal = this.slab.goalPose();
    const gx0 = goal.x - Math.cos(goal.yaw) * 1.6, gz0 = goal.z + Math.sin(goal.yaw) * 1.6;
    const segDist = (px, pz, ax, az, bx, bz) => {
      const dx = bx - ax, dz = bz - az; const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz), 0, 1);
      return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
    };
    const reserved = (x, z, r) => {
      if (Math.hypot(x, z) < 4.5 + r) return true;
      if (Math.hypot(x - SLAB.x, z - SLAB.z) < 5.4 + r) return true;
      if (segDist(x, z, 0, 0, gx0, gz0) < 2.8 + r) return true;
      if (segDist(x, z, gx0, gz0, goal.x, goal.z) < 3.2 + r) return true;
      return false;
    };
    const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.93, metalness: 0, flatShading: true });
    const lists = { boulder: [[], [], []], near: [[], [], []], small: [[], [], []], pebble: [[], []] };
    const add = (kind, r) => {
      for (let tries = 0; tries < 40; tries++) {
        const x = (rnd() * 2 - 1) * (FINE_HALF - 1), z = (rnd() * 2 - 1) * (FINE_HALF - 1);
        if (kind === 'boulder' && (reserved(x, z, r) || this.slopeDeg(x, z) > 20)) continue;
        if (kind === 'boulder' && this.obstacles.some(o => Math.hypot(o.x - x, o.z - z) < o.r + r + 0.25)) continue;
        if (kind === 'pebble' && Math.hypot(x - SLAB.x, z - SLAB.z) < 1.3) continue;
        const v = kind === 'boulder' ? (rnd() * 3) | 0 : (rnd() * 2) | 0;
        const y = this.heightAt(x, z);
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler((rnd() - 0.5) * 0.5, rnd() * 6.283, (rnd() - 0.5) * 0.5);
        q.setFromEuler(e);
        const sy = 0.55 + rnd() * 0.35;
        m.compose(new THREE.Vector3(x, y - 0.22 * r * sy, z), q, new THREE.Vector3(r * (0.85 + rnd() * 0.4), r * sy, r * (0.85 + rnd() * 0.4)));
        const c = new THREE.Color(0x7a6253).lerp(new THREE.Color(0x8a5f45), rnd()).multiplyScalar(0.7 + rnd() * 0.55);
        lists[kind !== 'boulder' ? kind : (r > 0.25 ? 'boulder' : (Math.hypot(x, z) < 14 ? 'near' : 'small'))][v].push({ m, c });
        if (kind === 'boulder') this.obstacles.push({ x, z, r });
        return;
      }
    };
    for (let i = 0; i < 70; i++) add('boulder', 0.26 + Math.pow(rnd(), 2) * 0.75);
    for (let i = 0; i < 300; i++) add('boulder', 0.09 + rnd() * 0.15);
    for (let i = 0; i < 2600; i++) add('pebble', 0.018 + rnd() * 0.04);
    const geoB = [makeRockGeometry(1, 2), makeRockGeometry(2, 2), makeRockGeometry(3, 2)];
    const geoS = [makeRockGeometry(6, 1), makeRockGeometry(7, 1), makeRockGeometry(8, 1)];   // small rocks need far fewer facets
    const geoN = [makeRockGeometry(9, 2), makeRockGeometry(10, 2), makeRockGeometry(11, 2)];   // small rocks close to the rover keep full detail
    const geoP = [makeRockGeometry(4, 0), makeRockGeometry(5, 0)];
    this.rockMeshes = [];
    const build = (geos, items, shadow) => geos.forEach((g, i) => {
      const list = items[i]; if (!list.length) return;
      const im = new THREE.InstancedMesh(g, rockMat, list.length);
      list.forEach((it, k) => { im.setMatrixAt(k, it.m); im.setColorAt(k, it.c); });
      im.instanceMatrix.needsUpdate = true; im.castShadow = shadow; im.receiveShadow = true;
      im.computeBoundingSphere(); im.name = 'rocks';
      this.group.add(im); this.rockMeshes.push(im);
    });
    build(geoB, lists.boulder, true);
    build(geoN, lists.near, true);
    build(geoS, lists.small, false);
    build(geoP, lists.pebble, false);
  }

  // True when the rover reference point may not stand at (x, z).
  isBlocked(x, z, roverR = 1.6) {
    if (Math.abs(x) > DRIVE_LIMIT || Math.abs(z) > DRIVE_LIMIT) return true;
    for (const o of this.obstacles) if (Math.hypot(o.x - x, o.z - z) < o.r + roverR) return true;
    return false;
  }
}
