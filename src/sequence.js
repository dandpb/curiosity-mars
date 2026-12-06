// Scripted "approach, drill, retract" sequence. The whole run is simulated once into a table of
// frames, so it can be played, paused and scrubbed forwards or backwards deterministically.
import * as THREE from 'three';
import { Driver } from './driver.js';
import { POSES, ARM } from './arm.js';
import { clamp, ease, wrapPi, lerp } from './noise.js';

const DT = 1 / 30;

export class DrillSequence {
  constructor(ctx) {
    Object.assign(this, ctx);
    this.state = 'idle'; this.t = 0; this.duration = 0; this.frames = []; this.phases = [];
    this.speed = 1; this.cine = true; this.reachable = true; this.path = null; this.goal = null;
  }

  prepare() {
    const { rover, arm, mast, terrain, planner } = this;
    const goal = terrain.slab.goalPose(), s = rover.state;
    const s0 = { x: s.x, z: s.z, yaw: s.yaw, steer: s.steer.slice(), spin: s.spin.slice() };
    const q0 = arm.q.slice(), tool0 = arm.tool, az0 = mast.az, el0 = mast.el, feed0 = arm.feed, bit0 = arm.bitSpin;
    const gs = { x: s0.x, z: s0.z, yaw: s0.yaw, steer: s0.steer.slice(), spin: s0.spin.slice() };
    const gd = new Driver(terrain, planner);
    const near = Math.hypot(s0.x - goal.x, s0.z - goal.z) < 0.3 && Math.abs(wrapPi(goal.yaw - s0.yaw)) < 0.12;
    let path = null;
    if (!near) {
      path = planner.find(s0.x, s0.z, goal.x - Math.cos(goal.yaw) * 1.6, goal.z + Math.sin(goal.yaw) * 1.6) || [{ x: goal.x - Math.cos(goal.yaw) * 1.6, z: goal.z + Math.sin(goal.yaw) * 1.6 }];
      path = path.map(p => ({ x: p.x, z: p.z }));
      path[path.length - 1].alignYaw = goal.yaw; path.push({ x: goal.x, z: goal.z });
      gd.setPath(path);
    }
    // ghost arm: same code as the real arm, private state
    const ga = Object.create(arm); ga.q = q0.slice(); ga.move = null; ga.tool = tool0; ga.feed = feed0; ga.bitSpin = bit0;
    const frames = [], phases = []; let az = az0, el = el0, T = 0;
    const rec = () => frames.push({ x: gs.x, z: gs.z, yaw: gs.yaw, steer: gs.steer.slice(), spin: gs.spin.slice(), q: ga.q.slice(), feed: ga.feed, bit: ga.bitSpin, az, el });
    for (let guard = 0; gd.active && guard < 12000; guard++) { gd.update(DT, gs); rec(); }
    // square up: turn on the spot at the goal until the heading matches the drill pose
    for (let guard = 0; guard < 900; guard++) {
      const e = wrapPi(goal.yaw - gs.yaw); if (Math.abs(e) < 0.008) break;
      gd.update(DT, gs, { v: 0, w: clamp(e * 2.5, -gd.wMax, gd.wMax) }); rec();
    }
    phases.push({ name: 'Approach', t0: 0, t1: T = frames.length * DT });
    const driveT = T;
    // target expressed in the body frame at the final pose
    rover.state.x = gs.x; rover.state.z = gs.z; rover.state.yaw = gs.yaw; rover.state.steer = gs.steer.slice(); rover.state.spin = gs.spin.slice();
    rover.updateKinematics(); rover.body.updateWorldMatrix(true, false);
    const P = terrain.slab.drillPoint, N = terrain.slab.drillNormal;
    const tLocal = rover.body.worldToLocal(P.clone());
    const nLocal = N.clone().transformDirection(rover.body.matrixWorld.clone().invert());
    const hover = tLocal.clone().addScaledVector(nLocal, 0.10);
    const reachable = !!ga.solveIK(tLocal, nLocal, 'drill');
    mast.lookAtWorld(P); const mT = [mast.azT, mast.elT];
    const slew = (target) => { const da = wrapPi(target[0] - az), de = target[1] - el, mx = mast.rate * DT; az = wrapPi(az + clamp(da, -mx, mx)); el += clamp(de, -mx, mx); };
    const phase = (name, dur, tick) => { const n = Math.max(1, Math.round(dur / DT)), t0 = T; for (let i = 0; i < n; i++) { tick((i + 1) / n, DT); slew(mT); rec(); } T += n * DT; phases.push({ name, t0, t1: T }); };
    const run = (name, start) => { start(); const n = Math.max(1, Math.round(ga.move.T / DT)), t0 = T; for (let i = 0; i < n; i++) { ga.update(DT); slew(mT); rec(); } T += n * DT; phases.push({ name, t0, t1: T }); };
    if (reachable) {
      run('Deploy arm', () => ga.moveJoints(POSES.ready, 0.9));
      run('Position turret', () => ga.moveToPose(hover, nLocal, 'drill', { lift: 0.06 }));
      run('Contact', () => ga.moveToPose(tLocal, nLocal, 'drill', { lift: 0 }));
      phase('Drilling', 7.0, (k, dt) => { ga.feed = ARM.FEED * ease(clamp(k * 1.15, 0, 1)); ga.bitSpin += (k < 0.9 ? 45 : 450 * (1 - k)) * dt; ga.apply(); });
      phase('Retract bit', 1.5, (k, dt) => { ga.feed = ARM.FEED * (1 - ease(k)); ga.bitSpin += 30 * (1 - k) * dt; ga.apply(); });
      run('Lift turret', () => ga.moveToPose(hover, nLocal, 'drill', { lift: 0 }));
      run('Arm to ready', () => ga.moveJoints(POSES.ready, 0.9));
      run('Stow arm', () => ga.moveJoints(POSES.stow, 0.9));
    }
    phase('Back off', 2.6, (k, dt) => { gd.update(DT, gs, { v: -0.55 * Math.sin(Math.PI * k), w: 0 }); });
    // restore the live state
    Object.assign(rover.state, s0); rover.updateKinematics();
    arm.q = q0; arm.tool = tool0; arm.move = null; arm.feed = feed0; arm.bitSpin = bit0; arm.apply();
    mast.az = az0; mast.el = el0; mast.azT = az0; mast.elT = el0; mast.apply();
    this.frames = frames; this.phases = phases; this.duration = T; this.goal = goal; this.path = path; this.reachable = reachable;
    this.speed = driveT > 14 ? driveT / 14 : 1; this.tLocal = tLocal; this.nLocal = nLocal;
    this.drillPhase = phases.find(p => p.name === 'Drilling') || null;
    return this;
  }

  play() { if (this.state === 'idle' && this.t >= this.duration - 1e-6) { this.prepare(); this.t = 0; } this.state = 'playing'; }
  pause() { if (this.state === 'playing') this.state = 'paused'; }
  restart() { this.prepare(); this.t = 0; this.state = 'playing'; }
  stop() { this.state = 'idle'; }
  update(dt) { if (this.state !== 'playing') return; this.seek(this.t + dt * this.speed); if (this.t >= this.duration) this.state = 'idle'; }

  seek(t) {
    t = this.t = clamp(t, 0, this.duration);
    const f = t / DT, i = Math.min(this.frames.length - 1, Math.floor(f)), j = Math.min(this.frames.length - 1, i + 1), a = f - i;
    if (!this.frames.length) return;
    const A = this.frames[i], B = this.frames[j], s = this.rover.state;
    s.x = lerp(A.x, B.x, a); s.z = lerp(A.z, B.z, a); s.yaw = A.yaw + wrapPi(B.yaw - A.yaw) * a;
    for (let k = 0; k < 4; k++) s.steer[k] = lerp(A.steer[k], B.steer[k], a);
    for (let k = 0; k < 6; k++) s.spin[k] = lerp(A.spin[k], B.spin[k], a);
    this.rover.updateKinematics();
    const arm = this.arm; arm.move = null; arm.tool = 'drill';
    for (let k = 0; k < 5; k++) arm.q[k] = A.q[k] + wrapPi(B.q[k] - A.q[k]) * a;
    arm.feed = lerp(A.feed, B.feed, a); arm.bitSpin = lerp(A.bit, B.bit, a); arm.apply();
    const mast = this.mast; mast.az = A.az + wrapPi(B.az - A.az) * a; mast.el = lerp(A.el, B.el, a); mast.azT = mast.az; mast.elT = mast.el; mast.apply();
    const dp = this.drillPhase;
    if (dp && t >= dp.t0) {
      const k = clamp((t - dp.t0) / (dp.t1 - dp.t0), 0, 1);
      this.fx.set(ease(clamp(k * 1.15, 0, 1)), t - dp.t0);
    } else this.fx.set(0, -1);
  }

  phaseAt(t) {
    for (const p of this.phases) if (t < p.t1) return p.name;
    return this.phases.length ? this.phases[this.phases.length - 1].name : '';
  }
  // Camera suggestion for the cinematic follow: {kind, dist, az, el} with az measured from rover forward toward its right.
  cameraAt(t) {
    const ph = this.phases.find(p => t < p.t1) || this.phases[this.phases.length - 1];
    if (!ph) return null;
    if (ph.name === 'Approach' || ph.name === 'Back off') return { kind: 'body', dist: 7.0, az: 35, el: 17 };
    if (ph.name === 'Deploy arm' || ph.name === 'Stow arm' || ph.name === 'Arm to ready') return { kind: 'body', dist: 4.2, az: -30, el: 16 };
    return { kind: 'drill', dist: ph.name === 'Drilling' ? 1.35 : 1.9, az: -38, el: ph.name === 'Drilling' ? 24 : 18 };
  }
}
