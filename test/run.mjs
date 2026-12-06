// Automated checks for dist/curiosity-mars.html
//   wheel contact on a slope, coordinated joint movement, close-up details, flicker,
//   visitor interactions (click to drive, mast, arm, parts, drill replay) and embedding.
// Run from the project root:  node test/run.mjs
import { open } from './smoke.mjs';
import { mkdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const OUT = 'test/out';
mkdirSync(OUT, { recursive: true });
const results = [];
function log(name, pass, details) {
  results.push({ name, pass: !!pass, details });
  console.log((pass ? 'PASS  ' : 'FAIL  ') + name + (details !== undefined ? '  ' + JSON.stringify(details) : ''));
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const r3 = (v) => +v.toFixed(3);

// ---------------------------------------------------------------- helpers installed in the page
const installHelpers = () => {
  const a = window.__CURIOSITY__, THREE = a.THREE, T = window.__T__ = {};
  T.lum = (f) => { const d = f.data, out = new Float32Array(f.w * f.h); for (let i = 0, p = 0; i < out.length; i++, p += 4) out[i] = 0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2]; return out; };
  T.diff = (x, y) => { let s = 0, mx = 0, n = 0; for (let i = 0; i < x.length; i++) { const d = Math.abs(x[i] - y[i]); s += d; if (d > mx) mx = d; if (d > 0) n++; } return { mean: s / x.length, max: mx, changed: n / x.length }; };
  T.stats = (x) => { let s = 0, s2 = 0; for (let i = 0; i < x.length; i++) { s += x[i]; s2 += x[i] * x[i]; } const m = s / x.length; return { mean: m, std: Math.sqrt(Math.max(0, s2 / x.length - m * m)) }; };
  T.region = (lum, w, h, x0, y0, x1, y1) => { let n = 0, dark = 0, bright = 0, s = 0; for (let y = Math.floor(y0 * h); y < Math.floor(y1 * h); y++) for (let x = Math.floor(x0 * w); x < Math.floor(x1 * w); x++) { const v = lum[y * w + x]; n++; s += v; if (v < 45) dark++; if (v > 140) bright++; } return { mean: s / n, dark: dark / n, bright: bright / n }; };
  T.screenOf = (v) => { const p = v.clone().project(a.camera), r = a.renderer.domElement.getBoundingClientRect(); return { x: r.left + (p.x * 0.5 + 0.5) * r.width, y: r.top + (-p.y * 0.5 + 0.5) * r.height, behind: p.z > 1 || p.z < -1 }; };
  T.under = (o, root) => { for (let p = o; p; p = p.parent) if (p === root) return true; return false; };
  T.boxOf = (o) => { o.updateWorldMatrix(true, true); return new THREE.Box3().setFromObject(o); };
  T.localBox = (root) => { root.updateWorldMatrix(true, true); const b = new THREE.Box3(), m = new THREE.Matrix4(), inv = new THREE.Matrix4().copy(root.matrixWorld).invert(); root.traverse(o => { if (o.isMesh) { o.geometry.computeBoundingBox(); m.multiplyMatrices(inv, o.matrixWorld); b.union(o.geometry.boundingBox.clone().applyMatrix4(m)); } }); return b; };
  T.bodyBox = () => { a.rover.root.updateWorldMatrix(true, true); const b = new THREE.Box3(); a.rover.body.traverse(o => { if (o.isMesh && !T.under(o, a.arm.base)) { o.geometry.computeBoundingBox(); b.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld)); } }); return b; };
  T.rim = (k) => {
    const wg = a.rover.wheels[k]; wg.updateWorldMatrix(true, true);
    const R = a.K.R, W = a.K.W, v = new THREE.Vector3(); let min = 1e9;
    for (let i = 0; i < 48; i++) { const t = i / 48 * Math.PI * 2; for (const z of [-W / 2, -W / 4, 0, W / 4, W / 2]) { v.set(R * Math.cos(t), R * Math.sin(t), z).applyMatrix4(wg.matrixWorld); const h = v.y - a.terrain.heightAt(v.x, v.z); if (h < min) min = h; } }
    return min;
  };
  T.bitTip = () => a.arm.bit.localToWorld(new THREE.Vector3(0, -0.36, 0));
  T.bodyBoxes = () => { a.rover.root.updateWorldMatrix(true, true); const out = []; a.rover.body.traverse(o => { if (o.isMesh && !T.under(o, a.arm.base)) { o.geometry.computeBoundingBox(); out.push({ id: o.userData.cid || o.userData.componentId || 'body', box: o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld) }); } }); return out; };
  T.turretPoints = () => {
    const r = a.rover, pts = []; r.body.updateWorldMatrix(true, false);
    for (const k of Object.keys(a.TOOLS)) pts.push(a.arm.fk(a.arm.q, k).tip.clone().applyMatrix4(r.body.matrixWorld));
    a.arm.turret.updateWorldMatrix(true, true);
    pts.push(a.arm.turret.localToWorld(new THREE.Vector3(0.06, 0, 0)), a.arm.turret.localToWorld(new THREE.Vector3(a.ARM.LT, 0, 0)));
    return pts;
  };
  T.bodyClearance = () => {
    const boxes = T.bodyBoxes(); let best = { d: 1e9, id: null };
    for (const p of T.turretPoints()) for (const b of boxes) {
      const dx = Math.max(b.box.min.x - p.x, 0, p.x - b.box.max.x), dy = Math.max(b.box.min.y - p.y, 0, p.y - b.box.max.y), dz = Math.max(b.box.min.z - p.z, 0, p.z - b.box.max.z), d = Math.hypot(dx, dy, dz);
      if (d < best.d) best = { d, id: b.id };
    }
    return best;
  };
  T.contactReport = () => {
    const r = a.rover, t = r.telemetry, K = a.K, len = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const L = r._solveSide(-1, 0), R = r._solveSide(1, 1);
    const up = new THREE.Vector3(0, 1, 0).transformDirection(r.body.matrixWorld), n = a.terrain.normalAt(r.state.x, r.state.z, 0.6);
    return {
      gaps: t.gaps.map(v => +v.toFixed(5)), pen: t.penetration.map(v => +v.toFixed(5)), rim: [0, 1, 2, 3, 4, 5].map(k => +T.rim(k).toFixed(5)),
      pitchDeg: t.pitch * 180 / Math.PI, rollDeg: t.roll * 180 / Math.PI, diffDeg: t.diff * 180 / Math.PI,
      phiR: t.phiR.map(v => v * 180 / Math.PI), phiB: t.phiB.map(v => v * 180 / Math.PI), clearance: t.clearance,
      rigid: {
        rockerFront: [len([L.Du, L.Dv], [L.uF, L.gF]), len([R.Du, R.Dv], [R.uF, R.gF])],
        rockerBogie: [len([L.Du, L.Dv], [L.Bu, L.Bv]), len([R.Du, R.Dv], [R.Bu, R.Bv])],
        bogie: [len([L.Bu, L.Bv], [L.uM, L.gM]), len([L.Bu, L.Bv], [L.uR, L.gR]), len([R.Bu, R.Bv], [R.uM, R.gM]), len([R.Bu, R.Bv], [R.uR, R.gR])]
      },
      expect: { rockerFront: Math.hypot(K.a, K.hf), rockerBogie: Math.hypot(K.b, K.hb2), bogie: Math.hypot(K.lb / 2, K.hb) },
      tiltVsTerrainDeg: Math.acos(Math.min(1, up.dot(n))) * 180 / Math.PI, slopeDeg: a.terrain.slopeDeg(r.state.x, r.state.z)
    };
  };
  T.reset = () => {
    const r = a.rover, s = r.state;
    a.driver.stop(); a.sequence.stop(); a.marker.hide(); a.pathLine.hide(); a.tracks.clear(); a.drillFx.set(0, -1);
    s.x = 0; s.z = 0; s.yaw = 0; s.steer = [0, 0, 0, 0]; s.spin = [0, 0, 0, 0, 0, 0];
    a.arm.setJoints(a.POSES.stow); a.arm.tool = 'drill'; a.arm.feed = 0; a.arm.bitSpin = 0; a.arm.apply();
    a.mast.az = a.mast.azT = 0; a.mast.el = a.mast.elT = -0.14; a.mast.apply();
    r.updateKinematics(); r.root.updateWorldMatrix(false, true);
    a.controls.enableDamping = false; a.setView('overview', true);
  };
  return true;
};

// ---------------------------------------------------------------- 1. standalone file
{
  const file = 'dist/curiosity-mars.html', html = readFileSync(file, 'utf8');
  const ext = (html.match(/(?:src|href)\s*=\s*["'](?:https?:)?\/\//gi) || []).length;
  const scriptSrc = (html.match(/<script[^>]+src=/gi) || []).length;
  const linkTags = (html.match(/<link\b/gi) || []).length;
  const imports = (html.match(/@import/gi) || []).length;
  log('standalone file has no external script, style or image references', ext === 0 && scriptSrc === 0 && linkTags === 0 && imports === 0,
    { bytes: statSync(file).size, externalRefs: ext, scriptSrc, linkTags, imports });
}

const requests = [];
const { browser, page, errors } = await open({ requests });
await page.evaluate(installHelpers);

// ---------------------------------------------------------------- 2. load, render, no network
{
  const info = await page.evaluate(() => {
    const a = window.__CURIOSITY__; a.render();
    const f = a.capture(), lum = window.__T__.lum(f), st = window.__T__.stats(lum);
    return { w: f.w, h: f.h, mean: st.mean, std: st.std, stats: a.stats() };
  });
  const external = requests.filter(u => !u.startsWith('file:') && !u.startsWith('data:') && !u.startsWith('blob:'));
  log('scene loads and renders a non-blank frame', info.std > 12 && errors.length === 0, { size: info.w + 'x' + info.h, mean: r3(info.mean), std: r3(info.std), calls: info.stats.calls, triangles: info.stats.triangles, errors });
  log('no network requests beyond the file itself', external.length === 0, { requests: requests.length, external });
}

// ---------------------------------------------------------------- 3. wheel contact on a slope
const slope = await page.evaluate(() => {
  const T = window.__CURIOSITY__.terrain; let best = null;
  for (let x = -30; x <= 30; x += 0.5) for (let z = -30; z <= 30; z += 0.5) {
    const s = T.slopeDeg(x, z); if (s < 10 || s > 16) continue;
    if (T.isBlocked(x, z, 2.4)) continue;
    const n = T.normalAt(x, z, 0.6), ul = Math.hypot(n.x, n.z); if (ul < 1e-3) continue;
    const ux = -n.x / ul, uz = -n.z / ul;
    let ok = true;
    for (let d = -1; d <= 5; d += 0.5) { const px = x + ux * d, pz = z + uz * d; if (T.isBlocked(px, pz, 2.0) || T.slopeDeg(px, pz) < 7) { ok = false; break; } }
    if (!ok) continue;
    const score = Math.abs(s - 13); if (!best || score < best.score) best = { x, z, slope: s, ux, uz, score };
  }
  return best;
});
if (!slope) log('found a drivable slope of 10-16 degrees', false, {});
else {
  const up = await page.evaluate((s) => {
    const a = window.__CURIOSITY__, r = a.rover; r.state.x = s.x; r.state.z = s.z; r.state.yaw = Math.atan2(-s.uz, s.ux); r.state.steer = [0, 0, 0, 0];
    r.updateKinematics(); r.root.updateWorldMatrix(false, true); return window.__T__.contactReport();
  }, slope);
  const maxGap = Math.max(...up.gaps), maxPen = Math.max(...up.pen);
  log('uphill pose: all six wheels touch the terrain', maxGap <= 0.004 && maxPen <= 0.008, { slopeDeg: r3(up.slopeDeg), gaps: up.gaps, penetration: up.pen, rimClearance: up.rim });
  log('uphill pose: wheel rims sit on the rendered mesh (independent check)', up.rim.every(v => v > -0.012 && v < 0.006), { rim: up.rim });
  const rigidErr = Math.max(...up.rigid.rockerFront.map(v => Math.abs(v - up.expect.rockerFront)), ...up.rigid.rockerBogie.map(v => Math.abs(v - up.expect.rockerBogie)), ...up.rigid.bogie.map(v => Math.abs(v - up.expect.bogie)));
  log('rocker and bogie links keep their rigid lengths', rigidErr < 1e-6, { maxErrorM: rigidErr, measured: up.rigid, expected: up.expect });
  log('uphill pose: body follows the slope', up.tiltVsTerrainDeg < 8 && Math.abs(up.pitchDeg) > 4, { pitchDeg: r3(up.pitchDeg), rollDeg: r3(up.rollDeg), bodyTiltVsTerrainDeg: r3(up.tiltVsTerrainDeg), clearanceM: r3(up.clearance) });

  const across = await page.evaluate((s) => {
    const a = window.__CURIOSITY__, r = a.rover; r.state.yaw = Math.atan2(-s.ux, -s.uz); r.updateKinematics(); r.root.updateWorldMatrix(false, true); return window.__T__.contactReport();
  }, slope);
  log('cross-slope pose: all six wheels touch and the body rolls with the hill', Math.max(...across.gaps) <= 0.004 && Math.abs(across.rollDeg) > 5,
    { rollDeg: r3(across.rollDeg), pitchDeg: r3(across.pitchDeg), differentialDeg: r3(across.diffDeg), gaps: across.gaps, rim: across.rim });

  const drive = await page.evaluate((s) => {
    const a = window.__CURIOSITY__, r = a.rover, st = r.state, T = window.__T__;
    st.yaw = Math.atan2(-s.uz, s.ux); r.updateKinematics();
    a.driver.setPath([{ x: st.x, z: st.z }, { x: st.x + s.ux * 4, z: st.z + s.uz * 4 }]);
    let maxGap = 0, minRim = 1e9, steps = 0, maxDiff = 0, maxTilt = 0;
    for (let i = 0; i < 900 && a.driver.active; i++) {
      a.advance(1 / 60, 1); steps++;
      const t = r.telemetry; for (let k = 0; k < 6; k++) { maxGap = Math.max(maxGap, t.gaps[k]); minRim = Math.min(minRim, T.rim(k)); }
      maxDiff = Math.max(maxDiff, Math.abs(t.diff)); const upv = new a.THREE.Vector3(0, 1, 0).transformDirection(r.body.matrixWorld), n = a.terrain.normalAt(st.x, st.z, 0.6);
      maxTilt = Math.max(maxTilt, Math.acos(Math.min(1, upv.dot(n))) * 180 / Math.PI);
    }
    return { steps, travelled: Math.hypot(st.x - s.x, st.z - s.z), maxGap, minRim, maxDiffDeg: maxDiff * 180 / Math.PI, maxTilt, slopeNow: a.terrain.slopeDeg(st.x, st.z) };
  }, slope);
  log('driving up the slope keeps every wheel in contact', drive.maxGap <= 0.004 && drive.minRim > -0.012 && drive.travelled > 3.5,
    { steps: drive.steps, travelledM: r3(drive.travelled), maxGapM: +drive.maxGap.toFixed(5), minRimClearanceM: +drive.minRim.toFixed(5), maxDifferentialDeg: r3(drive.maxDiffDeg), maxBodyTiltDeg: r3(drive.maxTilt), slopeNowDeg: r3(drive.slopeNow) });
}

// ---------------------------------------------------------------- 4. coordinated joint movement
{
  const joint = await page.evaluate(() => {
    const a = window.__CURIOSITY__, arm = a.arm, T = window.__T__;
    T.reset();
    const from = a.POSES.stow.slice(), to = [0, 35, -95, 60, 30].map(d => d * Math.PI / 180);
    arm.setJoints(from); const Tm = arm.moveJoints(to, 0.9);
    const first = [null, null, null, null, null], last = [null, null, null, null, null], mono = [true, true, true, true, true], prev = from.slice();
    let minClear = 1e9, minBody = 1e9, bodyId = null, steps = 0, maxSpread = 0;
    for (let i = 0; i < 2000 && arm.moving; i++) {
      a.advance(1 / 60, 1); steps++;
      const s = [];
      for (let k = 0; k < 5; k++) {
        const d = arm.q[k] - from[k];
        if (Math.abs(d) > 1e-9) { if (first[k] === null) first[k] = i; last[k] = i; s.push(d / (to[k] - from[k])); }
        if ((arm.q[k] - prev[k]) * (to[k] - from[k]) < -1e-12) mono[k] = false;
        prev[k] = arm.q[k];
      }
      if (s.length > 1) maxSpread = Math.max(maxSpread, Math.max(...s) - Math.min(...s));
      const tb = T.boxOf(arm.turret);
      minClear = Math.min(minClear, tb.min.y - a.terrain.heightAt((tb.min.x + tb.max.x) / 2, (tb.min.z + tb.max.z) / 2));
      const c = T.bodyClearance(); if (c.d < minBody) { minBody = c.d; bodyId = c.id; }
    }
    const endErr = Math.max(...arm.q.map((v, k) => Math.abs(v - to[k])));
    return { T: Tm, steps, first, last, mono, endErr, maxSpread, minClear, minBody, bodyId, moving: arm.moving };
  });
  const startsTogether = joint.first.every(v => v === joint.first[0]), endsTogether = joint.last.every(v => v === joint.last[0]);
  log('arm joint move: all five joints start together and finish together', startsTogether && endsTogether && joint.mono.every(Boolean) && joint.endErr < 1e-9 && !joint.moving,
    { durationS: r3(joint.T), firstStep: joint.first, lastStep: joint.last, monotonic: joint.mono, finalErrorRad: joint.endErr });
  log('arm joint move: joints share one progress value (no lag between axes)', joint.maxSpread < 1e-9, { maxProgressSpread: joint.maxSpread });
  log('arm joint move: turret stays clear of the ground and the body', joint.minClear > 0.05 && joint.minBody > 0.02, { minGroundClearanceM: r3(joint.minClear), minBodyClearanceM: r3(joint.minBody), nearestPart: joint.bodyId });

  const pose = await page.evaluate(() => {
    const a = window.__CURIOSITY__, arm = a.arm, T = window.__T__, r = a.rover;
    const goal = a.terrain.slab.goalPose(); r.setPose(goal.x, goal.z, goal.yaw); r.root.updateWorldMatrix(true, true);
    const P = a.terrain.slab.drillPoint, N = a.terrain.slab.drillNormal;
    const tl = r.body.worldToLocal(P.clone()), nl = N.clone().transformDirection(r.body.matrixWorld.clone().invert());
    arm.setJoints(a.POSES.ready);
    const ok = arm.moveToPose(tl, nl, 'drill', { lift: 0.08 });
    let steps = 0, maxMoving = 0, minMoving = 5, minClear = 1e9, minBody = 1e9, bodyId = null;
    const prev = arm.q.slice();
    for (let i = 0; i < 3000 && arm.moving; i++) {
      a.advance(1 / 60, 1); steps++;
      let mv = 0; for (let k = 0; k < 5; k++) { if (Math.abs(arm.q[k] - prev[k]) > 1e-7) mv++; prev[k] = arm.q[k]; }
      if (i > 2) { maxMoving = Math.max(maxMoving, mv); minMoving = Math.min(minMoving, mv); }
      const tb = T.boxOf(arm.turret); minClear = Math.min(minClear, tb.min.y - a.terrain.heightAt((tb.min.x + tb.max.x) / 2, (tb.min.z + tb.max.z) / 2));
      const c = T.bodyClearance(); if (c.d < minBody) { minBody = c.d; bodyId = c.id; }
    }
    const fk = arm.fk(arm.q, 'drill'), tipW = fk.tip.clone().applyMatrix4(r.body.matrixWorld), dirW = fk.dir.clone().transformDirection(r.body.matrixWorld);
    const inLimits = arm.q.every((v, i) => v >= a.LIMITS[i][0] - 1e-9 && v <= a.LIMITS[i][1] + 1e-9);
    return { ok, steps, tipErr: tipW.distanceTo(P), dirErrDeg: Math.acos(Math.min(1, dirW.dot(N.clone().negate()))) * 180 / Math.PI, inLimits, minMoving, maxMoving, minClear, minBody, bodyId, q: arm.q.map(v => v * 180 / Math.PI) };
  });
  log('task-space move: drill tip lands on the rock with the tool square to the surface', pose.ok && pose.tipErr < 0.002 && pose.dirErrDeg < 0.5 && pose.inLimits,
    { tipErrorM: +pose.tipErr.toFixed(5), directionErrorDeg: r3(pose.dirErrDeg), jointsDeg: pose.q.map(r3) });
  log('task-space move: at least four joints move together throughout', pose.minMoving >= 4 && pose.minClear > 0.0, { minJointsMoving: pose.minMoving, maxJointsMoving: pose.maxMoving, minGroundClearanceM: r3(pose.minClear), minBodyClearanceM: r3(pose.minBody), nearestPart: pose.bodyId });

  const tool = await page.evaluate(() => {
    const a = window.__CURIOSITY__, arm = a.arm, r = a.rover;
    const before = arm.fk(arm.q, 'drill').tip.clone().applyMatrix4(r.body.matrixWorld);
    a.app.setTool('mahli');
    let steps = 0; for (let i = 0; i < 3000 && arm.moving; i++) { a.advance(1 / 60, 1); steps++; }
    const after = arm.fk(arm.q, arm.tool).tip.clone().applyMatrix4(r.body.matrixWorld);
    return { steps, tool: arm.tool, shift: after.distanceTo(before), q4: arm.q[4] * 180 / Math.PI };
  });
  log('tool change: turret rolls so the new tool takes over the same spot', tool.tool === 'mahli' && tool.shift < 0.015, { tipShiftM: r3(tool.shift), turretDeg: r3(tool.q4) });

  const mast = await page.evaluate(() => {
    const a = window.__CURIOSITY__, m = a.mast, r = a.rover, THREE = a.THREE;
    a.app.setTool('drill'); m.az = m.azT = 0; m.el = m.elT = 0; m.apply();
    a.app.setMast(70, -30);
    const hist = []; let steps = 0;
    for (let i = 0; i < 600; i++) { a.advance(1 / 60, 1); steps++; hist.push([m.az, m.el]); if (Math.abs(m.az - m.azT) < 1e-9 && Math.abs(m.el - m.elT) < 1e-9) break; }
    const bothMoving = hist.filter(h => Math.abs(h[0]) > 1e-6 && Math.abs(h[1]) > 1e-6).length;
    const fwd = m.forwardWorld();
    const exp = new THREE.Vector3(Math.cos(-30 * Math.PI / 180) * Math.cos(70 * Math.PI / 180), Math.sin(-30 * Math.PI / 180), -Math.cos(-30 * Math.PI / 180) * Math.sin(70 * Math.PI / 180)).transformDirection(r.body.matrixWorld);
    return { steps, azDeg: m.az * 180 / Math.PI, elDeg: m.el * 180 / Math.PI, bothMoving, errDeg: Math.acos(Math.min(1, fwd.dot(exp))) * 180 / Math.PI };
  });
  log('mast: azimuth and elevation slew together and the head camera points where asked', near(mast.azDeg, 70, 0.01) && near(mast.elDeg, -30, 0.01) && mast.errDeg < 0.5 && mast.bothMoving > 10,
    { azimuthDeg: r3(mast.azDeg), elevationDeg: r3(mast.elDeg), stepsWithBothAxesMoving: mast.bothMoving, cameraDirectionErrorDeg: r3(mast.errDeg) });
  // robustness: a target written straight into the state can never drive the head outside its range
  const clampEl = await page.evaluate(() => {
    const a = window.__CURIOSITY__, m = a.mast; m.azT = 0; m.elT = -9;
    for (let i = 0; i < 400; i++) a.advance(1 / 60, 1);
    const low = m.el * 180 / Math.PI; m.elT = 9;
    for (let i = 0; i < 800; i++) a.advance(1 / 60, 1);
    const high = m.el * 180 / Math.PI; m.elT = -0.14;
    for (let i = 0; i < 400; i++) a.advance(1 / 60, 1);
    return { low, high, back: m.el * 180 / Math.PI };
  });
  log('mast elevation stays inside its mechanical range', clampEl.low >= -91.01 && clampEl.high <= 91.01 && near(clampEl.back, -8.02, 0.2), { lowDeg: r3(clampEl.low), highDeg: r3(clampEl.high), backDeg: r3(clampEl.back) });
}

// ---------------------------------------------------------------- 5. close-up details
{
  const geo = await page.evaluate(() => {
    const a = window.__CURIOSITY__, THREE = a.THREE, T = window.__T__, r = a.rover;
    const partOf = (w, name) => { let hit = null; w.userData.spin.traverse(o => { if (o.isMesh && o.userData.part === name) hit = o; }); return hit; };
    const wheels = r.wheels.map(w => { const spin = w.userData.spin, meshes = []; spin.traverse(o => { if (o.isMesh) meshes.push(o); }); const b = T.localBox(spin); return { meshes: meshes.length, parts: meshes.map(m => m.userData.part).sort().join(','), size: [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z], skinR: partOf(w, 'skin').geometry.parameters.radiusTop }; });
    // measure the tread from the rendered geometry: grouser tops are the vertices at the outer radius
    const tread = partOf(r.wheels[0], 'tread'), tp = tread.geometry.attributes.position, TWO = Math.PI * 2;
    const sp = partOf(r.wheels[0], 'spokes').geometry.attributes.position;
    const tops = [], inner = [], outer = []; let maxR = 0;
    for (let i = 0; i < tp.count; i++) {
      const x = tp.getX(i), y = tp.getY(i), rad = Math.hypot(x, y); if (rad > maxR) maxR = rad;
      const th = ((Math.atan2(y, x) - 0.1309) % TWO + TWO) % TWO;
      if (rad > 0.2495) tops.push({ th, z: tp.getZ(i) });
    }
    // the six flexures live in their own mesh: measure where they leave the hub and where they meet the rim
    for (let i = 0; i < sp.count; i++) {
      const x = sp.getX(i), y = sp.getY(i), rad = Math.hypot(x, y), th = ((Math.atan2(y, x) - 0.1309) % TWO + TWO) % TWO;
      if (rad < 0.09) inner.push(th); else if (rad > 0.2380 && rad < 0.2390) outer.push(th);
    }
    const rowList = []; for (const t of tops.slice().sort((m, n) => m.th - n.th)) { const last = rowList[rowList.length - 1]; if (last && t.th - last.maxTh < 0.05) { last.n++; last.maxTh = t.th; last.ths.push(t.th); last.zs.push(t.z); } else rowList.push({ n: 1, maxTh: t.th, ths: [t.th], zs: [t.z] }); }
    const rows = rowList.map(rw => {
      const byZ = new Map(); for (let i = 0; i < rw.zs.length; i++) { const k = rw.zs[i].toFixed(2); if (!byZ.has(k)) byZ.set(k, []); byZ.get(k).push(rw.ths[i]); }
      const keys = [...byZ.keys()].map(Number).sort((m, n) => m - n), centre = rw.ths.reduce((s, v) => s + v, 0) / rw.ths.length;
      const distinct = []; for (let i = 0; i < rw.ths.length; i++) if (!distinct.some(d => Math.abs(d.th - rw.ths[i]) < 0.004 && Math.abs(d.z - rw.zs[i]) < 0.004)) distinct.push({ th: rw.ths[i], z: rw.zs[i] });
      return { n: rw.n, distinct: distinct.length, centre, zs: keys, offs: keys.map(k => byZ.get(k.toFixed(2)).reduce((s, v) => s + v, 0) / byZ.get(k.toFixed(2)).length - centre) };
    });
    const centres = rows.map(r => r.centre); let rowSpacing = 0; for (let i = 1; i < centres.length; i++) rowSpacing += centres[i] - centres[i - 1]; rowSpacing /= Math.max(1, centres.length - 1);
    const clus = (arr, gap) => { const out = []; for (const t of arr.slice().sort((m, n) => m - n)) { const last = out[out.length - 1]; if (last && t - last.max < gap) { last.max = t; last.sum += t; last.n++; } else out.push({ max: t, sum: t, n: 1 }); } return out.map(c => c.sum / c.n); };
    // a spoke is 6 mm thick, which spans 0.07 rad at the hub; spokes are 1.047 rad apart
    const innerC = clus(inner, 0.2), outerC = clus(outer, 0.2);
    // each flexure leaves the hub at +0.42 rad and reaches the rim 0.84 rad (48 degrees) further round
    const wraps = (d) => { while (d > Math.PI) d -= TWO; while (d < -Math.PI) d += TWO; return d; };
    const swing = innerC.map(t => { const o = outerC.map(x => wraps(x - t)).filter(d => Math.abs(d + 0.84) < 0.2); return o.length ? o[0] : null; });
    const flexures = { inner: innerC.length, outer: outerC.length, swing };
    const head = a.mast.head; head.updateWorldMatrix(true, true);
    const mastcamGlass = [], navLenses = [];
    head.traverse(o => { if (!o.isMesh) return; const p = o.geometry.parameters || {}; if (p.width === 0.006) mastcamGlass.push(o.getWorldPosition(new THREE.Vector3())); if (p.radiusTop === 0.017) navLenses.push(o); });
    const booms = []; a.mast.group.traverse(o => { if (o.isGroup && o.userData.componentId === 'rems') { const tube = o.children[0]; booms.push(new THREE.Vector3(tube.position.x, 0, tube.position.z).normalize()); } });
    const tools = a.arm.turret.children.filter(c => c.userData && c.userData.componentId).map(c => c.userData.componentId);
    return {
      wheels, rows, rowSpacing, maxR, flexures,
      mastcamBaseline: mastcamGlass.length === 2 ? mastcamGlass[0].distanceTo(mastcamGlass[1]) : null, navLenses: navLenses.length,
      boomAngleDeg: booms.length === 2 ? Math.acos(Math.min(1, booms[0].dot(booms[1]))) * 180 / Math.PI : null,
      tools, components: r.components.length, named: r.components.filter(c => c.name && c.desc).length,
      reach: a.ARM.L1 + a.ARM.L2 + a.ARM.L3 + a.ARM.LT, parts: { rockers: r.rockers.length, bogies: r.bogies.length, wheels: r.wheels.length }
    };
  });
  const w0 = geo.wheels[0];
  log('six wheels, each with rim, grousers, flexures, hub, odometry marks and a drive-end web', geo.wheels.length === 6 && geo.wheels.every(w => w.meshes >= 3 && w.meshes <= 8 && w.parts === 'hub,hubcap,marks,skin,spokes,tread,web') && geo.wheels.every(w => near(w.size[0], 0.5, 0.002) && near(w.size[1], 0.5, 0.002) && near(w.size[2], 0.4, 0.002)),
    { wheelSizeM: w0.size.map(r3), meshesPerWheel: w0.meshes, parts: w0.parts });
  const zsOk = geo.rows.every(r => r.zs.length === 6 && r.zs.every((z, i) => near(z, [-0.19, -0.114, -0.038, 0.038, 0.114, 0.19][i], 0.006)));
  const chevOk = geo.rows.every(r => Math.abs(r.offs[0]) < 0.012 && r.offs[1] > 0.04 && r.offs[2] < -0.04 && r.offs[3] > 0.04 && r.offs[4] < -0.04 && Math.abs(r.offs[5]) < 0.012);
  log('tread: 24 grouser rows with four chevron bends, 7.5 mm proud', geo.rows.length === 24 && geo.rows.every(r => r.distinct >= 6) && zsOk && chevOk && near(geo.maxR - w0.skinR, 0.0075, 0.0006),
    { rows: geo.rows.length, verticesPerRow: geo.rows[0] ? geo.rows[0].distinct : 0, rowSpacingDeg: r3(geo.rowSpacing * 180 / Math.PI), chevronOffsetsDeg: geo.rows[0] ? geo.rows[0].offs.map(v => r3(v * 180 / Math.PI)) : [], proudM: +(geo.maxR - w0.skinR).toFixed(4), rowWidthM: geo.rows[0] ? geo.rows[0].zs.map(r3) : [] });
  log('tread: six S-curved flexures per wheel', geo.flexures.inner === 6 && geo.flexures.outer === 6 && geo.flexures.swing.every(s => s !== null && near(s, -0.84, 0.02)), { flexures: geo.flexures.inner, sCurveSwingDeg: geo.flexures.swing.map(s => s === null ? null : r3(s * 180 / Math.PI)) });
  log('mast head: Mastcam pair 24.5 cm apart, four Navcams, REMS booms 120 degrees apart', near(geo.mastcamBaseline, 0.245, 0.002) && geo.navLenses === 4 && near(geo.boomAngleDeg, 120, 1),
    { mastcamBaselineM: r3(geo.mastcamBaseline), navcamLenses: geo.navLenses, remsBoomAngleDeg: r3(geo.boomAngleDeg) });
  log('turret carries five tools; rocker-bogie has two rockers, two bogies, six wheels', geo.tools.length === 5 && geo.parts.rockers === 2 && geo.parts.bogies === 2 && geo.parts.wheels === 6 && near(geo.reach, 2.18, 0.01),
    { tools: geo.tools, reachM: r3(geo.reach), rockers: geo.parts.rockers, bogies: geo.parts.bogies, wheels: geo.parts.wheels });
  log('component list covers the hardware with names and descriptions', geo.components >= 15 && geo.named === geo.components, { components: geo.components });

  const views = ['wheels', 'suspension', 'mast', 'arm', 'drill', 'deck'];
  const shots = [];
  for (const v of views) {
    const s = await page.evaluate((v) => {
      const a = window.__CURIOSITY__, THREE = a.THREE, T = window.__T__;
      a.setView(v, true); a.render(); a.render();
      const f = a.capture(), lum = T.lum(f), st = T.stats(lum), c = T.region(lum, f.w, f.h, 0.3, 0.25, 0.7, 0.75);
      // the subject of the close-up has to sit in the middle of the frame
      const anchor = {
        wheels: () => a.rover.telemetry.hubs[4].clone().add(new THREE.Vector3(0, 0.03, 0)),
        suspension: () => a.rover.bodyWorld(new THREE.Vector3(0, -0.35, 0.6)),
        mast: () => a.mast.head.getWorldPosition(new THREE.Vector3()),
        arm: () => { a.arm.turret.updateWorldMatrix(true, true); return a.arm.turret.localToWorld(new THREE.Vector3(a.ARM.LT, 0, 0)); },
        drill: () => { a.arm.bit.updateWorldMatrix(true, true); return a.arm.bit.localToWorld(new THREE.Vector3(0, -0.36, 0)); },
        deck: () => a.rover.bodyWorld(new THREE.Vector3(0, 0.2, 0))
      }[v]();
      const p = T.screenOf(anchor), rect = a.renderer.domElement.getBoundingClientRect();
      const inFrame = !p.behind && p.x > rect.left + rect.width * 0.2 && p.x < rect.left + rect.width * 0.8 && p.y > rect.top + rect.height * 0.15 && p.y < rect.top + rect.height * 0.85;
      // the camera lenses have to face the viewer: sample the pixels where they project
      let lenses = null;
      if (v === 'mast') {
        // the lenses have to face the viewer: nothing may sit between the camera and each lens
        const pts = []; a.mast.head.traverse(o => { if (!o.isMesh) return; const q = o.geometry.parameters || {}; if (q.width === 0.006 || q.radiusTop === 0.017) pts.push(o.getWorldPosition(new THREE.Vector3())); });
        const ray = new THREE.Raycaster(); let inView = 0, clear = 0;
        for (const q of pts) {
          const sp = T.screenOf(q); if (sp.behind) continue;
          const px = (sp.x - rect.left) / rect.width * f.w, py = (sp.y - rect.top) / rect.height * f.h;
          if (px < 3 || py < 3 || px > f.w - 4 || py > f.h - 4) continue;
          inView++;
          const d = q.distanceTo(a.camera.position); ray.set(a.camera.position, q.clone().sub(a.camera.position).normalize());
          const hits = ray.intersectObject(a.rover.root, true);
          if (!hits.length || hits[0].distance >= d - 0.03) clear++;
        }
        lenses = { total: pts.length, inView, clear };
      }
      return { w: f.w, h: f.h, mean: st.mean, std: st.std, centre: c, inFrame, ax: +((p.x - rect.left) / rect.width).toFixed(3), ay: +((p.y - rect.top) / rect.height).toFixed(3), lenses };
    }, v);
    await page.screenshot({ path: OUT + '/closeup-' + v + '.png' });
    shots.push({ view: v, ...s });
  }
  const mastShot = shots.find(s => s.view === 'mast');
  const okShots = shots.every(s => s.std > 10 && s.inFrame) && shots.find(s => s.view === 'wheels').centre.dark > 0.15 && mastShot.centre.bright > 0.12 && shots.find(s => s.view === 'deck').centre.bright > 0.15
    && mastShot.lenses.clear >= 4;
  log('close-up views frame their subject, and the mast lenses face the camera', okShots, shots.map(s => ({ view: s.view, std: r3(s.std), subjectInFrame: s.inFrame, anchorXY: [s.ax, s.ay], centreDark: r3(s.centre.dark), centreBright: r3(s.centre.bright), lensesUnobstructed: s.lenses ? s.lenses.clear + '/' + s.lenses.total : undefined })));
}

// ---------------------------------------------------------------- 5b. horizon view shows the sky
{
  const sky = await page.evaluate(() => {
    const a = window.__CURIOSITY__; a.setView('horizon', true); a.render(); a.render();
    const f = a.capture(), d = f.data; let tb = 0, tl = 0, tn = 0, bb = 0, bn = 0;
    const r1 = Math.floor(f.h * 0.12), r2 = Math.floor(f.h * 0.6);
    for (let y = 0; y < r1; y++) for (let x = 0; x < f.w; x += 2) { const p = (y * f.w + x) * 4; tb += d[p + 2]; tl += 0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2]; tn++; }
    for (let y = r2; y < f.h; y++) for (let x = 0; x < f.w; x += 2) { const p = (y * f.w + x) * 4; bb += d[p + 2]; bn++; }
    return { topBlue: tb / tn, bottomBlue: bb / bn, topLum: tl / tn };
  });
  log('the horizon view shows sky above the terrain', sky.topBlue > sky.bottomBlue + 20 && sky.topLum > 120, { topBlue: r3(sky.topBlue), bottomBlue: r3(sky.bottomBlue), topLuminance: r3(sky.topLum) });
}

// ---------------------------------------------------------------- 5c. visual regression guard (golden images)
// Golden thumbnails are written on the first run; later runs compare against them, so a change in
// framing, materials or pose that nobody intended shows up as a failing check. Regenerate with
// `node test/run.mjs --update-golden` after an intentional visual change.
{
  const GOLD = 'test/golden'; mkdirSync(GOLD, { recursive: true });
  const UPDATE = process.argv.includes('--update-golden');
  const names = await page.evaluate(() => Object.keys(window.__CURIOSITY__.VIEWS));
  await page.evaluate(() => window.__T__.reset());   // goldens must show the presets as a visitor first sees them, not the leftover state of earlier checks
  const rows = [];
  for (const v of names) {
    const url = await page.evaluate((v) => {
      const a = window.__CURIOSITY__, T = window.__T__;
      a.setView(v, true); a.render(); a.render();
      const f = a.capture(), TW = 320, TH = 180;
      const tmp = document.createElement('canvas'); tmp.width = f.w; tmp.height = f.h;
      const tg = tmp.getContext('2d'), img = tg.createImageData(f.w, f.h);
      for (let i = 0; i < f.data.length; i += 4) { img.data[i] = f.data[i]; img.data[i + 1] = f.data[i + 1]; img.data[i + 2] = f.data[i + 2]; img.data[i + 3] = 255; }
      tg.putImageData(img, 0, 0);
      const c = document.createElement('canvas'); c.width = TW; c.height = TH; const g = c.getContext('2d');
      g.drawImage(tmp, 0, 0, TW, TH);
      // a 3x3 blur keeps the comparison portable: antialiasing and rasteriser differences between machines shrink,
      // while a real change in framing, pose or material still moves whole regions
      T.box = (d) => { const o = new Uint8ClampedArray(d.length); for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) { for (let ch = 0; ch < 3; ch++) { let s = 0, n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= TW || yy >= TH) continue; s += d[(yy * TW + xx) * 4 + ch]; n++; } o[(y * TW + x) * 4 + ch] = s / n; } o[(y * TW + x) * 4 + 3] = 255; } return o; };
      T.thumbs = T.thumbs || {}; T.thumbs[v] = T.box(g.getImageData(0, 0, TW, TH).data);
      return c.toDataURL('image/png');
    }, v);
    const file = GOLD + '/' + v + '.png';
    let golden = null;
    if (UPDATE || !existsSync(file)) writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
    else golden = 'data:image/png;base64,' + readFileSync(file).toString('base64');
    if (!golden) { rows.push({ view: v, written: true }); continue; }
    const cmp = await page.evaluate(async ([v, url]) => {
      const T = window.__T__, im = new Image(); im.src = url; await im.decode();
      const c = document.createElement('canvas'); c.width = 320; c.height = 180; const g = c.getContext('2d'); g.drawImage(im, 0, 0, 320, 180);
      const gold = T.box(g.getImageData(0, 0, 320, 180).data), cur = T.thumbs[v], px = gold.length / 4;
      let s = 0, n = 0;
      for (let i = 0; i < gold.length; i += 4) { const d = Math.abs(gold[i] - cur[i]) + Math.abs(gold[i + 1] - cur[i + 1]) + Math.abs(gold[i + 2] - cur[i + 2]); s += d; if (d > 30) n++; }
      return { mean: s / px / 3, changed: n / px };
    }, [v, golden]);
    rows.push({ view: v, meanAbsDiff: r3(cmp.mean), changedFraction: r3(cmp.changed) });
  }
  const ok = rows.every(r => r.written || (r.meanAbsDiff < 6 && r.changedFraction < 0.06));
  log('preset views match their golden images (visual regression guard)', ok, rows);
}

// ---------------------------------------------------------------- 5d. interface layout
{
  const lay = await page.evaluate(() => {
    const r = (id) => { const el = document.getElementById(id); if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; };
    const c = document.getElementById('gl').getBoundingClientRect();
    return { panel: r('panel'), tabs: r('tabs'), telemetry: r('telemetry'), seqbar: r('seqbar'), pip: r('pip'), canvas: { w: Math.round(c.width), h: Math.round(c.height) } };
  });
  const inside = (b) => !!b && b.x >= 0 && b.y >= 0 && b.x + b.w <= lay.canvas.w && b.y + b.h <= lay.canvas.h;
  const ok = inside(lay.panel) && inside(lay.telemetry) && inside(lay.seqbar) && inside(lay.pip) && lay.panel.x < 40 && lay.tabs.y < 60
    && lay.telemetry.y > lay.canvas.h * 0.7 && lay.seqbar.y > lay.canvas.h * 0.8 && lay.pip.x > lay.canvas.w * 0.7;
  log('interface panels sit inside the viewport in their expected places', ok, lay);
}

// ---------------------------------------------------------------- 6. flicker
{
  await page.setViewportSize({ width: 960, height: 540 });
  const stat = await page.evaluate(() => {
    const a = window.__CURIOSITY__, T = window.__T__; T.reset(); a.app.togglePip(); a.render();
    const f1 = T.lum(a.capture()), f2 = T.lum(a.capture()), f3 = T.lum(a.capture());
    return { d12: T.diff(f1, f2), d23: T.diff(f2, f3) };
  });
  log('static scene renders identically frame to frame', stat.d12.changed === 0 && stat.d23.changed === 0, { changedFraction: [stat.d12.changed, stat.d23.changed] });

  const anim = await page.evaluate(() => {
    const a = window.__CURIOSITY__, T = window.__T__; T.reset();
    a.driver.setPath([{ x: 0, z: 0 }, { x: 5, z: 0.4 }]);
    const N = 36; let prev = null, maxMean = 0, minMean = 1e9, maxLum = 0, prevLum = null;
    for (let i = 0; i < N; i++) {
      a.advance(1 / 60, 1); const f = T.lum(a.capture()), st = T.stats(f);
      if (prev) { const d = T.diff(prev, f); maxMean = Math.max(maxMean, d.mean); minMean = Math.min(minMean, d.mean); }
      if (prevLum !== null) maxLum = Math.max(maxLum, Math.abs(st.mean - prevLum));
      prev = f; prevLum = st.mean;
    }
    a.driver.stop();
    return { maxMean, minMean, maxLum };
  });
  log('driving: frame-to-frame change stays small with no global brightness jumps', anim.maxMean < 3 && anim.maxLum < 0.6 && anim.minMean > 0, { maxMeanAbsDiff: r3(anim.maxMean), minMeanAbsDiff: r3(anim.minMean), maxLuminanceStep: r3(anim.maxLum) });

  const orbit = await page.evaluate(() => {
    const a = window.__CURIOSITY__, T = window.__T__, cam = a.camera, ctr = a.controls; T.reset();
    const target = a.rover.bodyWorld(new a.THREE.Vector3(0, -0.1, 0));
    const R = 5.0, H = 1.5, N = 60, dth = 0.04 * Math.PI / 180, frames = [];
    let W = 0, Hh = 0;
    for (let i = 0; i < N; i++) {
      const th = 0.6 + i * dth;
      cam.position.set(target.x + R * Math.cos(th), target.y + H, target.z + R * Math.sin(th)); ctr.target.copy(target); ctr.update();
      const f = a.capture(); W = f.w; Hh = f.h; frames.push(T.lum(f));
    }
    const n = frames[0].length, cnt = new Uint8Array(n), TH = 40; let events = 0;
    for (let i = 1; i < N - 1; i++) {
      const A = frames[i - 1], B = frames[i], C = frames[i + 1];
      for (let p = 0; p < n; p++) { const d1 = Math.abs(B[p] - A[p]), d2 = Math.abs(C[p] - B[p]); if (d1 > TH && d2 > TH && Math.abs(C[p] - A[p]) < TH * 0.5) { cnt[p]++; events++; } }
    }
    let any = 0, many = 0, centre = 0, lumSum = 0;
    for (let p = 0; p < n; p++) { if (cnt[p] > 0) { any++; const x = (p % W) / W, y = Math.floor(p / W) / Hh; if (x > 0.3 && x < 0.7 && y > 0.25 && y < 0.75) centre++; lumSum += frames[0][p]; } if (cnt[p] >= 3) many++; }
    return { pixels: n, frames: N, anyFrac: any / n, manyFrac: many / n, events, centreFrac: centre / Math.max(1, any), meanLum: lumSum / Math.max(1, any) };
  });
  log('slow orbit: no pixel alternates between two values (z-fighting or shimmer)', orbit.anyFrac < 0.002 && orbit.manyFrac < 0.0002,
    { frames: orbit.frames, pixels: orbit.pixels, flickeringPixelFraction: +orbit.anyFrac.toFixed(6), repeatedFlickerFraction: +orbit.manyFrac.toFixed(6), flipEvents: orbit.events, inCentreFraction: r3(orbit.centreFrac), meanLuminance: r3(orbit.meanLum) });
  await page.setViewportSize({ width: 1280, height: 720 });
}

// ---------------------------------------------------------------- 7. visitor interactions
{
  const target = await page.evaluate(() => {
    const a = window.__CURIOSITY__, T = window.__T__; T.reset(); a.render();
    const s = a.rover.state;
    for (const d of [5, 6, 4, 7, 8]) for (let ang = -180; ang < 180; ang += 15) {
      const x = s.x + d * Math.cos(ang * Math.PI / 180), z = s.z + d * Math.sin(ang * Math.PI / 180);
      if (a.terrain.isBlocked(x, z, 2.0)) continue;
      const p = T.screenOf(new a.THREE.Vector3(x, a.terrain.heightAt(x, z), z));
      if (p.behind || p.x < 320 || p.x > 900 || p.y < 90 || p.y > 560) continue;
      return { x, z, sx: p.x, sy: p.y };
    }
    return null;
  });
  if (!target) log('click to drive: found a visible terrain target', false, {});
  else {
    await page.mouse.click(target.sx, target.sy);
    const started = await page.evaluate(() => ({ active: window.__CURIOSITY__.driver.active, marker: window.__CURIOSITY__.marker.group.visible, line: window.__CURIOSITY__.pathLine.line.visible }));
    const drive = await page.evaluate((t) => {
      const a = window.__CURIOSITY__, s = a.rover.state; let steps = 0;
      for (let i = 0; i < 3000 && a.driver.active; i++) { a.advance(1 / 60, 1); steps++; }
      const im = a.tracks.mesh, m = new a.THREE.Matrix4(), pts = [];
      for (let i = 0; i < im.count; i++) { im.getMatrixAt(i, m); pts.push(new a.THREE.Vector3().setFromMatrixPosition(m)); }
      const gaps = pts.map((p, i) => { let best = 1e9; for (let j = 0; j < pts.length; j++) if (j !== i) { const d = p.distanceTo(pts[j]); if (d < best) best = d; } return best; });
      gaps.sort((x, y) => x - y);
      return { steps, dist: Math.hypot(s.x - t.x, s.z - t.z), imprints: im.count, medianSpacing: gaps.length ? gaps[gaps.length >> 1] : null, marker: a.marker.group.position.toArray(), status: document.getElementById('driveStatus').textContent };
    }, target);
    log('click on the terrain starts a drive with a marker and a route line', started.active && started.marker && started.line, started);
    log('click to drive: the rover reaches the clicked point', drive.dist < 0.15, { targetXZ: [r3(target.x), r3(target.z)], screenXY: [Math.round(target.sx), Math.round(target.sy)], finalErrorM: r3(drive.dist), simSeconds: r3(drive.steps / 60), status: drive.status });
    log('wheel tracks: one imprint per grouser pass', drive.imprints > 50 && near(drive.medianSpacing, 0.0654, 0.012), { imprints: drive.imprints, medianSpacingM: r3(drive.medianSpacing), grouserPitchM: 0.0654 });
  }

  await page.click('#tabs button[data-tab="mast"]');
  await page.$eval('#mastAz', el => { el.value = 90; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.$eval('#mastEl', el => { el.value = -20; el.dispatchEvent(new Event('input', { bubbles: true })); });
  const mastUi = await page.evaluate(() => {
    const a = window.__CURIOSITY__, m = a.mast; for (let i = 0; i < 600; i++) { a.advance(1 / 60, 1); if (Math.abs(m.az - m.azT) < 1e-9 && Math.abs(m.el - m.elT) < 1e-9) break; }
    return { az: m.az * 180 / Math.PI, el: m.el * 180 / Math.PI, azOut: document.getElementById('mastAzOut').textContent, elOut: document.getElementById('mastElOut').textContent };
  });
  log('mast sliders rotate the head camera', near(mastUi.az, 90, 0.01) && near(mastUi.el, -20, 0.01), mastUi);

  await page.click('#mastDrill');
  const look = await page.evaluate(() => {
    const a = window.__CURIOSITY__, m = a.mast, THREE = a.THREE; for (let i = 0; i < 900; i++) { a.advance(1 / 60, 1); if (Math.abs(m.az - m.azT) < 1e-9 && Math.abs(m.el - m.elT) < 1e-9) break; }
    const eye = m.camera.getWorldPosition(new THREE.Vector3()), fwd = m.forwardWorld(), to = a.terrain.slab.drillPoint.clone().sub(eye).normalize();
    return { errDeg: Math.acos(Math.min(1, fwd.dot(to))) * 180 / Math.PI };
  });
  log('"Drill site" aims the mast camera at the rock', look.errDeg < 1.5, { pointingErrorDeg: r3(look.errDeg) });

  await page.click('#tabs button[data-tab="arm"]');
  await page.click('#armReady');
  const ready = await page.evaluate(() => { const a = window.__CURIOSITY__; for (let i = 0; i < 3000 && a.arm.moving; i++) a.advance(1 / 60, 1); return a.arm.q.map(v => v * 180 / Math.PI); });
  log('"Ready" button moves the arm to the ready pose', ready.every((v, i) => near(v, [0, 35, -95, 60, 0][i], 0.01)), { jointsDeg: ready.map(r3) });
  await page.$eval('#tab-arm input[data-joint="2"]', el => { el.value = -70; el.dispatchEvent(new Event('input', { bubbles: true })); });
  const elbow = await page.evaluate(() => { const a = window.__CURIOSITY__; a.advance(1 / 60, 2); return a.arm.q[2] * 180 / Math.PI; });
  log('joint slider drives the elbow', near(elbow, -70, 0.01), { elbowDeg: r3(elbow) });
  await page.click('#armTools button[data-tool="mahli"]');
  const mahli = await page.evaluate(() => { const a = window.__CURIOSITY__; for (let i = 0; i < 3000 && a.arm.moving; i++) a.advance(1 / 60, 1); return { tool: a.arm.tool, on: document.querySelector('#armTools button[data-tool="mahli"]').classList.contains('on') }; });
  log('tool buttons select the instrument on the turret', mahli.tool === 'mahli' && mahli.on, mahli);
  await page.click('#armStow');
  await page.evaluate(() => { const a = window.__CURIOSITY__; for (let i = 0; i < 3000 && a.arm.moving; i++) a.advance(1 / 60, 1); });

  const part = await page.evaluate(() => {
    const a = window.__CURIOSITY__, T = window.__T__; a.render();
    const c = a.rover.components.find(k => k.id === 'chemcam'); c.object.updateWorldMatrix(true, true);
    const p = T.screenOf(c.object.localToWorld(c.offset.clone()));
    return { x: p.x, y: p.y, names: a.rover.components.map(k => k.name) };
  });
  await page.mouse.move(part.x - 3, part.y - 3); await page.mouse.move(part.x, part.y);
  await page.waitForTimeout(150);
  const tipText = await page.$eval('#tip', el => (el.style.display === 'none' ? '' : el.textContent));
  await page.mouse.click(part.x, part.y);
  const afterClick = await page.evaluate(() => ({ tab: document.getElementById('tab-parts').classList.contains('on'), detail: document.getElementById('partDetail').textContent, selected: document.querySelector('#partsList .part.on') ? document.querySelector('#partsList .part.on').dataset.id : null }));
  log('hovering a part names it', part.names.includes(tipText), { tooltip: tipText });
  log('clicking a part opens the parts list and describes it', afterClick.tab && /ChemCam/.test(afterClick.detail) && afterClick.selected === 'chemcam', afterClick);
  await page.mouse.move(150, 400);
  await page.click('#partsList .part[data-id="wheel"]');
  const hl = await page.evaluate(() => {
    const a = window.__CURIOSITY__; a.render();
    let lit = 0, meshes = 0; for (const w of a.rover.wheels) w.traverse(o => { if (o.isMesh && o.userData.cid === 'wheel') { meshes++; if (o.material.emissive && o.material.emissive.getHex() !== 0) lit++; } });
    return { lit, meshes, detail: document.getElementById('partDetail').textContent };
  });
  log('selecting a part from the list highlights it on the rover', hl.lit === hl.meshes && hl.meshes > 20 && /Wheels/.test(hl.detail), { highlightedMeshes: hl.lit, of: hl.meshes, detail: hl.detail.slice(0, 60) });
  await page.click('#labelsToggle');
  const labels = await page.evaluate(() => { const a = window.__CURIOSITY__; a.render(); a.render(); const pins = [...document.querySelectorAll('#labels .pin')]; return { on: document.getElementById('labels').classList.contains('on'), total: pins.length, shown: pins.filter(p => p.style.display === 'block').length }; });
  log('"Show labels" pins the component names onto the scene', labels.on && labels.shown >= 8, labels);
  await page.click('#labelsToggle');
}

// ---------------------------------------------------------------- 8. drill sequence replay
{
  await page.evaluate(() => window.__T__.reset());
  await page.click('#tabs button[data-tab="drive"]');
  await page.click('#btnSeq');
  const seq = await page.evaluate(() => {
    const a = window.__CURIOSITY__, s = a.sequence, arm = a.arm, T = window.__T__, P = a.terrain.slab.drillPoint;
    const order = []; let minTip = 1e9, maxFeed = 0, steps = 0, holeAtDrill = false, tipAtDrill = 0;
    for (let i = 0; i < 6000 && s.state === 'playing'; i++) {
      a.advance(1 / 30, 1); steps++;
      const ph = s.phaseAt(s.t); if (order[order.length - 1] !== ph) order.push(ph);
      const d = T.bitTip().distanceTo(P); minTip = Math.min(minTip, d);
      if (ph === 'Drilling') { maxFeed = Math.max(maxFeed, arm.feed); tipAtDrill = Math.max(tipAtDrill, d); holeAtDrill = holeAtDrill || a.drillFx.hole.visible; }
    }
    const goal = a.terrain.slab.goalPose(), st = a.rover.state;
    const end = { endFeed: arm.feed, endQ: arm.q.map(v => v * 180 / Math.PI), backoff: Math.hypot(st.x - goal.x, st.z - goal.z), endYawErr: Math.abs(Math.atan2(Math.sin(st.yaw - goal.yaw), Math.cos(st.yaw - goal.yaw))) * 180 / Math.PI, holeEnd: a.drillFx.group.visible && a.drillFx.hole.visible, endHole: a.drillFx.hole.visible };
    const snap = () => JSON.stringify([st.x, st.z, st.yaw, st.steer, st.spin, arm.q, arm.feed]);
    s.pause(); s.seek(s.duration * 0.5); const mid1 = snap(); s.seek(s.duration); s.seek(s.duration * 0.5); const mid2 = snap();
    s.seek(0);
    return Object.assign({ state: s.state, order, minTip, maxFeed, tipAtDrill, holeAtDrill, steps, duration: s.duration, reachable: s.reachable, deterministic: mid1 === mid2 }, end);
  });
  const expected = ['Approach', 'Deploy arm', 'Position turret', 'Contact', 'Drilling', 'Retract bit', 'Lift turret', 'Arm to ready', 'Stow arm', 'Back off'];
  log('replay runs approach, drill and retract in order', JSON.stringify(seq.order) === JSON.stringify(expected) && seq.reachable, { phases: seq.order, durationS: r3(seq.duration) });
  log('the bit reaches the rock and feeds to full depth', seq.minTip < 0.006 && near(seq.maxFeed, 0.045, 0.001) && near(seq.tipAtDrill, 0.045, 0.006), { minTipToRockM: +seq.minTip.toFixed(4), maxFeedM: r3(seq.maxFeed), bitDepthM: +seq.tipAtDrill.toFixed(4) });
  log('the hole is left in the rock and the bit is withdrawn', seq.holeEnd && seq.holeAtDrill && seq.endFeed < 0.001 && seq.endQ.every((v, i) => near(v, [-65, 32, -150, 118, 0][i], 0.01)), { holeVisible: seq.holeEnd, endFeedM: r3(seq.endFeed), endJointsDeg: seq.endQ.map(r3) });
  log('the rover squares up to the rock and then backs away', seq.backoff > 0.4 && seq.backoff < 1.5 && seq.endYawErr < 1, { backoffM: r3(seq.backoff), headingErrorDeg: r3(seq.endYawErr) });
  log('scrubbing is deterministic forwards and backwards', seq.deterministic, { deterministic: seq.deterministic });
  const bar = await page.evaluate(() => ({ phase: document.getElementById('seqPhase').textContent, time: document.getElementById('seqTime').textContent, play: document.getElementById('seqPlay').textContent }));
  log('sequence bar reports the replay state', bar.time.includes('/') && bar.play.length > 0, bar);
  await page.click('#seqReplay');
  const again = await page.evaluate(() => { const a = window.__CURIOSITY__, s = a.sequence; for (let i = 0; i < 6000 && s.state === 'playing'; i++) a.advance(1 / 30, 1); return { state: s.state, phases: s.phases.map(p => p.name) }; });
  log('replay can be restarted', again.state === 'idle' && again.phases.length === 10, { phases: again.phases.length });
}

// ---------------------------------------------------------------- 8b. switching views must not disturb the rover
{
  const pt = await page.evaluate(() => {
    const a = window.__CURIOSITY__, THREE = a.THREE, T = window.__T__; T.reset();
    const g = a.terrain.slab.goalPose(); a.rover.setPose(g.x, g.z, g.yaw); a.rover.root.updateWorldMatrix(false, true);
    const P = a.terrain.slab.drillPoint.clone();
    a.camera.position.set(P.x + 1.0, P.y + 2.0, P.z - 1.0); a.controls.target.copy(P); a.controls.update(); a.render(); a.render();   // beyond the slab, clear of the mast
    const s = T.screenOf(P.clone().add(new THREE.Vector3(0, 0.02, 0)));
    return { x: s.x, y: s.y, behind: s.behind };
  });
  await page.click('#tabs button[data-tab="arm"]');
  await page.click('#armPlace');
  await page.mouse.click(pt.x, pt.y);
  const before = await page.evaluate(() => { const a = window.__CURIOSITY__; for (let i = 0; i < 900 && a.arm.moving; i++) a.advance(1 / 60, 1); a.render(); return { q: a.arm.q.map(v => v * 180 / Math.PI), ready: !document.getElementById('armDrill').disabled }; });
  const after = await page.evaluate(() => { const a = window.__CURIOSITY__; a.app.setView('drill'); const moving = a.arm.moving; for (let i = 0; i < 300; i++) a.advance(1 / 60, 1); return { moving, q: a.arm.q.map(v => v * 180 / Math.PI), ready: !document.getElementById('armDrill').disabled }; });
  const moved = await page.evaluate(() => {
    const a = window.__CURIOSITY__; a.app.armPose('stow'); for (let i = 0; i < 900 && a.arm.moving; i++) a.advance(1 / 60, 1);
    a.app.setView('arm'); const moving = a.arm.moving; for (let i = 0; i < 900 && a.arm.moving; i++) a.advance(1 / 60, 1);
    return { moving, q: a.arm.q.map(v => v * 180 / Math.PI) };
  });
  log('switching views keeps a placed tool and never teleports the arm', before.ready && after.ready && !after.moving && after.q.every((v, i) => near(v, before.q[i], 0.01)) && moved.moving && near(moved.q[1], 35, 0.01) && near(moved.q[2], -95, 0.01),
    { drillPlaced: before.ready, stillPlacedAfterViewSwitch: after.ready, armHeldItsPose: after.q.map(r3), coordinatedMoveWhenIdle: moved.moving, readyPoseDeg: moved.q.map(r3) });
}

// ---------------------------------------------------------------- 9. embed
{
  const html = pathToFileURL(path.resolve('dist/curiosity-mars.html')).href;
  const host = '<!doctype html><html><body style="margin:0;background:#111"><iframe id="f" src="' + html + '?embed" style="width:800px;height:450px;border:0" title="Curiosity on Mars"></iframe></body></html>';
  writeFileSync(OUT + '/embed-host.html', host);
  const e = await open({ w: 900, h: 600, query: '&embed&ui=0' });
  await e.page.evaluate(installHelpers);
  const embedInfo = await e.page.evaluate(() => {
    const a = window.__CURIOSITY__; a.render();
    const f = a.capture(), st = window.__T__.stats(window.__T__.lum(f));
    const c = document.getElementById('gl').getBoundingClientRect();
    return { classes: document.getElementById('app').className, panel: getComputedStyle(document.getElementById('panel')).display, canvas: [c.width, c.height], std: st.std };
  });
  log('embed mode: UI hidden, canvas fills the frame', /embed/.test(embedInfo.classes) && /ui-off/.test(embedInfo.classes) && embedInfo.panel === 'none' && embedInfo.canvas[0] === 900 && embedInfo.canvas[1] === 600 && embedInfo.std > 12 && e.errors.length === 0,
    { classes: embedInfo.classes, panelDisplay: embedInfo.panel, canvas: embedInfo.canvas, std: r3(embedInfo.std), errors: e.errors });
  await e.page.goto(pathToFileURL(path.resolve(OUT + '/embed-host.html')).href);
  const frame = e.page.frames().find(f => f.url().includes('curiosity-mars.html'));
  await frame.waitForFunction(() => window.__CURIOSITY__ && window.__CURIOSITY__.ready, null, { timeout: 180000 });
  await frame.evaluate(installHelpers);
  const inFrame = await frame.evaluate(() => {
    const a = window.__CURIOSITY__; a.render(); const f = a.capture(), st = window.__T__.stats(window.__T__.lum(f));
    const c = document.getElementById('gl').getBoundingClientRect();
    return { canvas: [c.width, c.height], std: st.std, classes: document.getElementById('app').className };
  });
  log('the file runs inside an iframe at 800x450', inFrame.canvas[0] === 800 && inFrame.canvas[1] === 450 && inFrame.std > 12 && e.errors.length === 0, { canvas: inFrame.canvas, std: r3(inFrame.std), errors: e.errors });
  await e.browser.close();
}

// ---------------------------------------------------------------- summary
const failed = results.filter(r => !r.pass);
console.log('');
console.log((results.length - failed.length) + ' / ' + results.length + ' checks passed');
if (failed.length) console.log('FAILED:');
for (const f of failed) console.log('  - ' + f.name + '  ' + JSON.stringify(f.details));
if (errors.length) console.log('console errors: ' + JSON.stringify(errors));
await browser.close();
process.exit(failed.length ? 1 : 0);