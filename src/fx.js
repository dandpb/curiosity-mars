// Visual effects: click marker, planned-route line, wheel tracks, drill hole, cuttings and dust.
import * as THREE from 'three';
import { makeTreadTexture, makeTailingsTexture, makeDustTexture } from './textures.js';
import { hash2 } from './noise.js';

export class Marker {
  constructor(scene) {
    const mat = new THREE.MeshBasicMaterial({ color: 0x8fe9ff, transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.group = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.24, 0.31, 48), mat); ring.rotation.x = -Math.PI / 2; this.group.add(ring);
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.07, 24), mat); dot.rotation.x = -Math.PI / 2; this.group.add(dot);
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.2, 8), new THREE.MeshBasicMaterial({ color: 0x8fe9ff, transparent: true, opacity: 0.35, depthWrite: false }));
    this.beam.position.y = 0.6; this.group.add(this.beam);
    this.group.visible = false; this.ring = ring; this.mat = mat; scene.add(this.group);
  }
  show(p, normal) { this.group.position.copy(p).addScaledVector(normal, 0.03); this.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal); this.group.visible = true; }
  hide() { this.group.visible = false; }
  update(time) { const k = 0.5 + 0.5 * Math.sin(time * 4); this.ring.scale.setScalar(0.85 + 0.35 * k); this.mat.opacity = 0.55 + 0.35 * (1 - k); }
}

export class PathLine {
  constructor(scene, terrain) {
    this.terrain = terrain; this.line = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x8fe9ff, transparent: true, opacity: 0.75 }));
    this.line.frustumCulled = false; this.line.visible = false; scene.add(this.line);
  }
  setPath(path) {
    if (!path || path.length < 2) { this.line.visible = false; return; }
    const pts = [];
    for (let k = 0; k < path.length - 1; k++) {
      const a = path[k], b = path[k + 1], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.25));
      for (let i = 0; i < n; i++) { const x = a.x + (b.x - a.x) * i / n, z = a.z + (b.z - a.z) * i / n; pts.push(new THREE.Vector3(x, this.terrain.heightAt(x, z) + 0.06, z)); }
    }
    const e = path[path.length - 1]; pts.push(new THREE.Vector3(e.x, this.terrain.heightAt(e.x, e.z) + 0.06, e.z));
    this.line.geometry.dispose(); this.line.geometry = new THREE.BufferGeometry().setFromPoints(pts); this.line.visible = true;
  }
  hide() { this.line.visible = false; }
}

// One imprint per grouser pass: the chevron tread pressed into the soil.
export class Tracks {
  constructor(scene, terrain, max = 9000) {
    this.terrain = terrain; this.max = max; this.next = 0; this.last = [null, null, null, null, null, null];
    const geo = new THREE.PlaneGeometry(0.42, 0.075); geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ map: makeTreadTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, roughness: 1, metalness: 0 });
    this.mesh = new THREE.InstancedMesh(geo, mat, max); this.mesh.count = 0; this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.mesh.renderOrder = 1;
    scene.add(this.mesh);
    this._m = new THREE.Matrix4(); this._x = new THREE.Vector3(); this._z = new THREE.Vector3();
  }
  update(rover) {
    const t = rover.telemetry, s = rover.state, cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
    for (let k = 0; k < 6; k++) {
      const hub = t.hubs[k];
      if (t.gaps[k] > 0.012) { this.last[k] = null; continue; }
      const l = this.last[k];
      if (l && Math.hypot(hub.x - l.x, hub.z - l.z) < 0.0654) continue;
      const st = (k % 3 !== 1) ? s.steer[(k < 3 ? 0 : 2) + (k % 3 === 0 ? 0 : 1)] : 0, c = Math.cos(st), sn = Math.sin(st);
      const lx = sy * c + cy * sn, lz = cy * c - sy * sn;
      const n = this.terrain.normalAt(hub.x, hub.z, 0.15);
      this._x.set(lx, 0, lz).addScaledVector(n, -(lx * n.x + lz * n.z)).normalize();
      this._z.crossVectors(this._x, n).normalize();
      this._m.makeBasis(this._x, n, this._z).setPosition(hub.x + n.x * 0.004, this.terrain.heightAt(hub.x, hub.z) + n.y * 0.004, hub.z + n.z * 0.004);
      this.mesh.setMatrixAt(this.next, this._m); this.next = (this.next + 1) % this.max;
      this.mesh.count = Math.min(this.max, this.mesh.count + 1); this.mesh.instanceMatrix.needsUpdate = true;
      this.last[k] = { x: hub.x, z: hub.z };
    }
  }
  clear() { this.mesh.count = 0; this.next = 0; this.last = [null, null, null, null, null, null]; }
}

export class DrillFx {
  constructor(scene) {
    this.group = new THREE.Group(); this.group.visible = false; scene.add(this.group);
    const hole = new THREE.Mesh(new THREE.CircleGeometry(0.0095, 28), new THREE.MeshBasicMaterial({ color: 0x0a0806, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    hole.position.z = 0.0012; this.hole = hole; this.group.add(hole);
    const tail = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.17), new THREE.MeshStandardMaterial({ map: makeTailingsTexture(), transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    tail.position.z = 0.0016; tail.receiveShadow = true; this.tail = tail; this.group.add(tail);
    const N = 150; this.N = N;
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3)); geo.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(N), 1));
    this.dust = new THREE.Points(geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { map: { value: makeDustTexture() }, scale: { value: 600 } },
      vertexShader: 'attribute float alpha; varying float vA; uniform float scale; void main(){ vA = alpha; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = 0.03 * scale / max(0.05, -mv.z); gl_Position = projectionMatrix * mv; }',
      fragmentShader: `uniform sampler2D map; varying float vA; void main(){ float a = texture2D(map, gl_PointCoord).a * vA; if (a < 0.003) discard; gl_FragColor = vec4(vec3(0.80,0.68,0.57), a);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`
    }));
    this.dust.frustumCulled = false; this.dust.visible = false; scene.add(this.dust);
    this.site = new THREE.Vector3(); this.normal = new THREE.Vector3(0, 1, 0); this.t1 = new THREE.Vector3(); this.t2 = new THREE.Vector3();
    this.progress = 0; this.time = -1;
  }
  setSite(p, n) {
    this.site.copy(p); this.normal.copy(n).normalize();
    this.group.position.copy(this.site); this.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.normal);
    this.t1.crossVectors(this.normal, Math.abs(this.normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
    this.t2.crossVectors(this.normal, this.t1).normalize();
  }
  // p: 0..1 drilling progress; t: seconds since the bit touched the rock (negative = no dust).
  set(progress, t) {
    this.progress = progress; this.time = t;
    this.group.visible = progress > 0.01; this.hole.visible = progress > 0.03;
    this.tail.scale.setScalar(0.25 + 0.75 * Math.min(1, progress * 1.3));
    const pos = this.dust.geometry.attributes.position, al = this.dust.geometry.attributes.alpha;
    const active = t >= 0 && t < 9.5, fade = t > 7 ? Math.max(0, 1 - (t - 7) / 2.5) : 1;
    this.dust.visible = active && progress > 0.02;
    if (!this.dust.visible) return;
    for (let i = 0; i < this.N; i++) {
      const h1 = hash2(i, 1, 7), h2 = hash2(i, 2, 7), h3 = hash2(i, 3, 7);
      const period = 0.7 + 0.9 * h1, age = ((t / period) + h2) % 1, ang = h3 * Math.PI * 2, rad = 0.008 + (0.025 + 0.085 * h1) * age;
      const up = 0.012 + 0.05 * h3 * Math.sin(Math.PI * age);
      pos.setXYZ(i, this.site.x + this.t1.x * Math.cos(ang) * rad + this.t2.x * Math.sin(ang) * rad + this.normal.x * up,
        this.site.y + this.t1.y * Math.cos(ang) * rad + this.t2.y * Math.sin(ang) * rad + this.normal.y * up,
        this.site.z + this.t1.z * Math.cos(ang) * rad + this.t2.z * Math.sin(ang) * rad + this.normal.z * up);
      al.setX(i, (1 - age) * Math.min(1, t * 2) * 0.6 * fade);
    }
    pos.needsUpdate = true; al.needsUpdate = true;
  }
  setScale(v) { this.dust.material.uniforms.scale.value = v; }
}
