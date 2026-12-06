// Drive controller: follows waypoints, turns in place when needed, and steers the four
// corner wheels around the instantaneous centre of rotation.
import { K } from './rover.js';
import { clamp, wrapPi } from './noise.js';

const approach = (v, t, step) => v < t ? Math.min(t, v + step) : Math.max(t, v - step);
const US = [K.a, -K.b + K.lb / 2, -K.b - K.lb / 2];
const XS = [K.a, -K.b - K.lb / 2, K.a, -K.b - K.lb / 2];

export class Driver {
  constructor(terrain, planner) {
    this.terrain = terrain; this.planner = planner;
    this.path = null; this.i = 0; this.active = false; this.arrived = false;
    this.v = 0; this.w = 0;
    this.vmax = 0.9; this.wMax = 0.45; this.acc = 0.6; this.wAcc = 0.9; this.steerRate = 0.9;
    this.wheelbase = K.a + K.b + K.lb / 2;
  }
  goTo(state, x, z) {
    const path = this.planner.find(state.x, state.z, x, z);
    if (!path) { this.active = false; return null; }
    this.setPath(path); return path;
  }
  setPath(path) { this.path = path; this.i = 0; this.active = true; this.arrived = false; this.v = 0; this.w = 0; }
  stop() { this.active = false; }
  get remaining() {
    if (!this.active || !this.path) return 0;
    let d = Math.hypot(this.path[this.i].x - this._s.x, this.path[this.i].z - this._s.z);
    for (let k = this.i; k < this.path.length - 1; k++) d += Math.hypot(this.path[k + 1].x - this.path[k].x, this.path[k + 1].z - this.path[k].z);
    return d;
  }

  // dt in seconds; s = rover state {x, z, yaw, steer[4], spin[6]}; manual = {v, w} in -1..1 for keyboard driving.
  update(dt, s, manual) {
    this._s = s; let vT = 0, wT = 0;
    if (manual && (manual.v || manual.w)) {
      vT = manual.v * this.vmax; wT = manual.w * this.wMax;
      if (Math.abs(manual.v) > 0 && Math.abs(manual.w) > 0) wT *= 0.6;
    } else if (this.active && this.path) {
      const wp = this.path[this.i], dx = wp.x - s.x, dz = wp.z - s.z, dist = Math.hypot(dx, dz), last = this.i === this.path.length - 1;
      const reach = wp.alignYaw !== undefined ? 0.35 : (last ? 0.05 : 0.4);   // one threshold, so an alignment stop is never skipped
      if (wp.alignYaw !== undefined && dist < reach) {
        const e = wrapPi(wp.alignYaw - s.yaw);
        if (Math.abs(e) < 0.015) { this.i++; return this.update(dt, s, manual); }
        wT = clamp(e * 2.5, -this.wMax, this.wMax);
      } else if (dist < reach) {
        if (last) { this.active = false; this.arrived = true; this.v = 0; this.w = 0; return; }
        this.i++; return this.update(dt, s, manual);
      } else {
        const err = wrapPi(Math.atan2(-dz, dx) - s.yaw);
        if (Math.abs(err) > 1.0) wT = clamp(err * 2.5, -this.wMax, this.wMax);
        else {
          const steer = clamp(err * 1.8, -0.6, 0.6);
          vT = Math.min(this.vmax, last ? 0.12 + 1.5 * dist : this.vmax) * (1 - 0.5 * Math.abs(steer) / 0.6);
          wT = vT * Math.tan(steer) / this.wheelbase;
        }
      }
    }
    this.v = approach(this.v, vT, this.acc * dt); this.w = approach(this.w, wT, this.wAcc * dt);
    s.x += this.v * Math.cos(s.yaw) * dt; s.z -= this.v * Math.sin(s.yaw) * dt; s.yaw = wrapPi(s.yaw + this.w * dt);
    for (let k = 0; k < 4; k++) {
      const zi = (k < 2 ? -1 : 1) * K.track;
      let d = Math.atan2(XS[k] * this.w, zi * this.w + this.v);
      if (d > Math.PI / 2) d -= Math.PI; if (d < -Math.PI / 2) d += Math.PI;
      s.steer[k] = approach(s.steer[k], clamp(d, -0.84, 0.84), this.steerRate * dt);
    }
    for (let k = 0; k < 6; k++) {
      const zi = (k < 3 ? -1 : 1) * K.track, st = (k % 3 !== 1) ? s.steer[(k < 3 ? 0 : 2) + (k % 3 === 0 ? 0 : 1)] : 0;
      s.spin[k] += ((this.v + this.w * zi) * Math.cos(st) + this.w * US[k % 3] * Math.sin(st)) * dt / K.R;
    }
  }
}
