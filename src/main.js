// Curiosity on Mars: application entry point.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Terrain } from './terrain.js';
import { Rover } from './rover.js';
import { Arm, TOOLS, POSES, LIMITS, ARM } from './arm.js';
import { K } from './rover.js';
import { Mast } from './mast.js';
import { buildSky } from './sky.js';
import { Planner } from './planner.js';
import { Driver } from './driver.js';
import { Tracks, DrillFx, Marker, PathLine } from './fx.js';
import { DrillSequence } from './sequence.js';
import { createUI } from './ui.js';
import { clamp, wrapPi } from './noise.js';

const D2R = Math.PI / 180;
const qs = new URLSearchParams(location.search);
const TEST = qs.has('test');
const canvas = document.getElementById('gl'), appEl = document.getElementById('app');
if (qs.get('ui') === '0') appEl.classList.add('ui-off');
if (qs.has('embed')) appEl.classList.add('embed');

let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); }
catch (e) { document.getElementById('fallback').hidden = false; throw e; }
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.95;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
renderer.info.autoReset = false;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, 1, 0.08, 9000);
const terrain = new Terrain(); scene.add(terrain.group);
const rover = new Rover(terrain); scene.add(rover.root);
const arm = new Arm(rover), mast = new Mast(rover);
const sky = buildSky(scene, renderer);
const planner = new Planner(terrain);
const driver = new Driver(terrain, planner);
const tracks = new Tracks(scene, terrain), marker = new Marker(scene), pathLine = new PathLine(scene, terrain), drillFx = new DrillFx(scene);
const sequence = new DrillSequence({ rover, arm, mast, terrain, planner, fx: drillFx });

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = 0.08; controls.minDistance = 0.3; controls.maxDistance = 140;
controls.maxPolarAngle = Math.PI * 0.497; controls.rotateSpeed = 0.7; controls.zoomSpeed = 0.9; controls.screenSpacePanning = true;

const VIEWS = {
  overview: { kind: 'body', az: 35, el: 15, dist: 6.4, ty: -0.15 },
  wheels: { kind: 'wheel', az: 100, el: 8, dist: 1.25 },
  suspension: { kind: 'body', az: 92, el: 5, dist: 3.4, ty: -0.35, tz: 0.6 },
  mast: { kind: 'mast', az: 25, el: 4, dist: 1.25 },
  arm: { kind: 'turret', az: -40, el: 14, dist: 2.0 },
  drill: { kind: 'bit', az: -70, el: 8, dist: 0.85 },   // the drill body, its two stabiliser prongs and the bit
  horizon: { kind: 'body', az: 20, el: 2, dist: 8, ty: 0.8 },
  deck: { kind: 'body', az: 150, el: 38, dist: 3.6, ty: 0.2 },
  slope: { kind: 'body', az: 60, el: 28, dist: 10, ty: -0.1 }
};

let time = 0, paused = TEST, autoRender = false, mastFull = false, pipOn = true, labelsOn = false, shadowsOn = true, placeMode = false, cine = false;
let camGoal = null, drillJob = null, drillSite = null, selected = null, hoverId = null, hlId = null;
const roverCenter = new THREE.Vector3(), followPos = new THREE.Vector3(); let followInit = false;

function viewGoal(v) {
  const s = rover.state, f = new THREE.Vector3(Math.cos(s.yaw), 0, -Math.sin(s.yaw)), r = new THREE.Vector3(Math.sin(s.yaw), 0, Math.cos(s.yaw));
  let target;
  if (v.kind === 'wheel') target = rover.telemetry.hubs[4].clone().add(new THREE.Vector3(0, 0.03, 0));
  else if (v.kind === 'mast') target = mast.head.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.02, 0));
  else if (v.kind === 'turret') { arm.turret.updateWorldMatrix(true, true); target = arm.turret.localToWorld(new THREE.Vector3(ARM.LT, 0, 0)); }
  else if (v.kind === 'drill') target = terrain.slab.drillPoint.clone();   // drill site on the rock (replay camera)
  else if (v.kind === 'bit') { arm.bit.updateWorldMatrix(true, true); target = arm.bit.localToWorld(new THREE.Vector3(0, -0.30, 0)); }
  else target = rover.bodyWorld(new THREE.Vector3(0, v.ty || 0, v.tz || 0));
  const a = v.az * D2R, e = v.el * D2R;
  const pos = target.clone().addScaledVector(f.multiplyScalar(Math.cos(a)).addScaledVector(r, Math.sin(a)), v.dist * Math.cos(e));
  pos.y += v.dist * Math.sin(e);
  return { pos, target };
}
function setView(name, instant) {
  const v = VIEWS[name]; if (!v) return;
  // every close-up starts from a known pose, so the subject really is in frame
  if (v.kind === 'mast') { mast.az = mast.azT = 0; mast.el = mast.elT = -0.14; mast.apply(); }
  // the arm is only posed when the view needs it, never while a tool is placed on a rock or mid-move,
  // and it travels there with a coordinated move instead of teleporting
  if ((v.kind === 'turret' || v.kind === 'bit') && !drillSite && !arm.moving) {
    if (v.kind === 'bit' && arm.tool !== 'drill') { arm.tool = 'drill'; ui.setTool('drill'); }
    const q = POSES.ready.slice(); q[4] = wrapPi(TOOLS[arm.tool].phi);
    if (instant) arm.setJoints(q); else arm.moveJoints(q, 0.9);
  }
  if (instant) { const g = viewGoal(v); camera.position.copy(g.pos); controls.target.copy(g.target); camGoal = null; controls.update(); }
  else camGoal = { v, t: 0 };
}

// ---------- picking and highlighting
const raycaster = new THREE.Raycaster(), ndc = new THREE.Vector2();
function componentOf(o) { while (o) { if (o.userData && o.userData.componentId) return o.userData.componentId; o = o.parent; } return null; }
rover.root.traverse(o => { if (o.isMesh) { o.userData.orig = o.material; o.userData.cid = componentOf(o); } });
const hlCache = new WeakMap();
function hlMat(m) { let h = hlCache.get(m); if (!h) { h = m.clone(); h.emissive = new THREE.Color(0x1f6f86); h.emissiveIntensity = 0.9; hlCache.set(m, h); } return h; }
function highlight(id) {
  if (id === hlId) return; hlId = id;
  rover.root.traverse(o => { if (o.isMesh) o.material = (id && o.userData.cid === id) ? hlMat(o.userData.orig) : o.userData.orig; });
}
function mainCam() { return mastFull ? mast.camera : camera; }
function pick(x, y, roverOnly) {
  const rect = canvas.getBoundingClientRect();
  ndc.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, mainCam());
  const hits = raycaster.intersectObject(rover.root, true);
  if (hits.length) return { type: 'rover', id: hits[0].object.userData.cid, point: hits[0].point };
  if (roverOnly) return null;
  const o = raycaster.ray.origin, d = raycaster.ray.direction, ground = terrain.raycast(o, d);
  const rh = raycaster.intersectObjects([...terrain.rockMeshes, terrain.slab.mesh], false);
  if (rh.length && (!ground || rh[0].distance < ground.distanceTo(o))) {
    const h = rh[0]; let n;
    if (h.object.isInstancedMesh) {
      const m = new THREE.Matrix4(); h.object.getMatrixAt(h.instanceId, m);
      n = h.point.clone().sub(new THREE.Vector3().setFromMatrixPosition(m)).normalize().add(new THREE.Vector3(0, 1.2, 0)).normalize();
    } else n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
    return { type: 'rock', object: h.object, point: h.point, normal: n };
  }
  if (ground) return { type: 'ground', point: ground, normal: terrain.normalAt(ground.x, ground.z) };
  return null;
}
function selectComponent(id, focus) {
  selected = id; ui.setSelected(id); highlight(hoverId || selected);
  if (!id || !focus) return;
  const c = app.componentById(id); if (!c) return;
  c.object.updateWorldMatrix(true, true);
  const p = c.object.localToWorld(c.offset.clone());
  camGoal = { v: null, t: 0, target: p, dist: c.viewDist }; cine = false;
}

// ---------- app actions (used by the UI)
const app = {
  componentById: (id) => rover.components.find(c => c.id === id),
  stop() { driver.stop(); if (sequence.state === 'playing') sequence.pause(); marker.hide(); pathLine.hide(); },
  goToDrillSite() {
    if (sequence.state !== 'idle') return;
    const goal = terrain.slab.goalPose(), s = rover.state;
    const path = planner.find(s.x, s.z, goal.x - Math.cos(goal.yaw) * 1.6, goal.z + Math.sin(goal.yaw) * 1.6);
    if (!path) { ui.toast('No drivable route to the drill site'); return; }
    path[path.length - 1].alignYaw = goal.yaw; path.push({ x: goal.x, z: goal.z });
    driver.setPath(path); marker.show(terrain.slab.drillPoint, terrain.slab.drillNormal); pathLine.setPath(path);
  },
  seqToggle() {
    if (sequence.state === 'playing') { sequence.pause(); return; }
    if (sequence.state === 'idle') { sequence.prepare(); sequence.t = 0; drillJob = null; driver.stop(); marker.hide(); pathLine.setPath(sequence.path); if (!sequence.reachable) ui.toast('Drill target out of reach from the final pose'); }
    sequence.play(); cine = true; camGoal = null;
  },
  seqRestart() { sequence.restart(); drillJob = null; driver.stop(); marker.hide(); pathLine.setPath(sequence.path); cine = true; camGoal = null; },
  seqSeek(frac) { if (sequence.state === 'idle') { sequence.prepare(); driver.stop(); marker.hide(); pathLine.setPath(sequence.path); } sequence.pause(); sequence.seek(frac * sequence.duration); cine = false; },
  setMast(az, el) { mast.setTargets(az, el); },
  mastLook(what) {
    if (what === 'drill') mast.lookAtWorld(terrain.slab.drillPoint);
    else if (what === 'arm') { arm.turret.updateWorldMatrix(true, true); mast.lookAtWorld(arm.turret.localToWorld(new THREE.Vector3(ARM.LT, 0, 0))); }
    else { mast.azT = 0; mast.elT = -0.2; }
  },
  mastNudge(dAz, dEl) { mast.azT = wrapPi(mast.azT + dAz * D2R); mast.elT = clamp(mast.elT - dEl * D2R, -1.58, 1.58); },
  toggleMastFull() { mastFull = !mastFull; ui.setMastFull(mastFull); },
  togglePip() { pipOn = !pipOn; ui.setPip(pipOn); },
  setJoint(i, rad) { if (sequence.state === 'playing') return; const q = arm.q.slice(); q[i] = rad; arm.setJoints(q); drillSite = null; ui.setDrillReady(false); },
  setTool(tool) { if (tool === arm.tool) return; const q = arm.q.slice(); q[4] = wrapPi(q[4] + TOOLS[tool].phi - TOOLS[arm.tool].phi); arm.tool = tool; arm.moveJoints(q, 0.9); ui.setTool(tool); ui.setDrillReady(tool === 'drill' && !!drillSite); },
  armPose(name) { arm.moveJoints(POSES[name], 0.9); drillSite = null; ui.setDrillReady(false); },
  togglePlaceMode() { placeMode = !placeMode; ui.setPlaceMode(placeMode); },
  drill() {
    if (!drillSite || arm.tool !== 'drill' || arm.moving) { ui.toast('Place the drill on a rock first (Arm tab)'); return; }
    drillJob = { t: 0, T: 9.5 }; drillFx.setSite(drillSite.point, drillSite.normal);
  },
  selectComponent, hoverComponent(id) { hoverId = id; highlight(hoverId || selected); },
  toggleLabels() { labelsOn = !labelsOn; ui.setLabels(labelsOn); },
  setView(name) { cine = false; setView(name, false); },
  toggleShadows() { shadowsOn = !shadowsOn; sky.sun.castShadow = shadowsOn; ui.setShadows(shadowsOn); }
};
const ui = createUI(app);
ui.buildParts(rover.components); ui.setTool(arm.tool); ui.setShadows(true); ui.setDrillReady(false);

function placeTool(hit) {
  let p = hit.point.clone(), n = hit.normal.clone();
  if (hit.object === terrain.slab.mesh && p.distanceTo(terrain.slab.drillPoint) < 0.3) { p = terrain.slab.drillPoint.clone(); n = terrain.slab.drillNormal.clone(); }
  rover.body.updateWorldMatrix(true, false);
  const tl = rover.body.worldToLocal(p.clone()), nl = n.clone().transformDirection(rover.body.matrixWorld.clone().invert());
  if (!arm.moveToPose(tl, nl, arm.tool, { lift: 0.08 })) { ui.toast('Out of reach: drive closer (the arm reaches about 1.9 m)'); return; }
  drillSite = { point: p, normal: n }; placeMode = false; ui.setPlaceMode(false); ui.setDrillReady(arm.tool === 'drill');
  ui.toast(TOOLS[arm.tool].name + ' placed on the target');
}
function onClick(x, y) {
  canvas.focus();
  const hit = pick(x, y, false); if (!hit) return;
  if (hit.type === 'rover') { if (!placeMode) { selectComponent(hit.id, false); ui.show('parts'); } return; }
  if (placeMode) { placeTool(hit); return; }
  if (sequence.state === 'playing') return;
  const path = driver.goTo(rover.state, hit.point.x, hit.point.z);
  if (!path) { ui.toast('No drivable route to that point'); return; }
  const end = path[path.length - 1];
  marker.show(new THREE.Vector3(end.x, terrain.heightAt(end.x, end.z), end.z), terrain.normalAt(end.x, end.z)); pathLine.setPath(path);
}

// ---------- input
let down = null, lastHover = 0;
canvas.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now(), b: e.button, id: e.pointerId }; });
canvas.addEventListener('pointerup', e => {
  if (!down || e.pointerId !== down.id) return;
  const click = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6 && performance.now() - down.t < 600, b = down.b; down = null;
  if (click && b === 0) onClick(e.clientX, e.clientY);
});
canvas.addEventListener('pointermove', e => {
  if (down || placeMode) { ui.setTip(null); return; }
  const now = performance.now(); if (now - lastHover < 60) return; lastHover = now;
  const hit = pick(e.clientX, e.clientY, true), id = hit ? hit.id : null;
  if (id !== hoverId) { hoverId = id; highlight(hoverId || selected); }
  canvas.style.cursor = id ? 'pointer' : 'crosshair';
  const c = id ? app.componentById(id) : null; ui.setTip(c ? c.name : null, e.clientX, e.clientY);
});
canvas.addEventListener('pointerleave', () => { hoverId = null; highlight(selected); ui.setTip(null); });
controls.addEventListener('start', () => { cine = false; camGoal = null; });
const keys = new Set();
window.addEventListener('keydown', e => {
  if (e.target && e.target.matches && e.target.matches('input, textarea, select')) return;
  const k = e.key.toLowerCase(); keys.add(k);
  if (k === ' ') { e.preventDefault(); app.seqToggle(); }
  else if (k === 'l') app.toggleLabels();
  else if (k === 'escape') { placeMode = false; ui.setPlaceMode(false); app.stop(); }
  else if (k >= '1' && k <= '9') app.setView(Object.keys(VIEWS)[+k - 1]);
  else if (k.startsWith('arrow')) e.preventDefault();
});
window.addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());
function keyDrive() {
  const v = (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0);
  const w = (keys.has('a') || keys.has('arrowleft') ? 1 : 0) - (keys.has('d') || keys.has('arrowright') ? 1 : 0);
  return (v || w) ? { v, w } : null;
}

// ---------- simulation
function simStep(dt) {
  time += dt;
  const manual = keyDrive();
  if (manual && sequence.state === 'playing') sequence.pause();
  if (sequence.state === 'playing') sequence.update(dt);
  else {
    if (manual) { driver.stop(); marker.hide(); pathLine.hide(); }
    driver.update(dt, rover.state, manual);
    if (driver.arrived) { driver.arrived = false; marker.hide(); pathLine.hide(); }
  }
  rover.updateKinematics();
  arm.update(dt);
  mast.update(dt);
  if (drillJob) {
    drillJob.t += dt; const t = drillJob.t;
    arm.feed = ARM.FEED * (t < 7 ? clamp(t / 6, 0, 1) : 1 - clamp((t - 7.5) / 1.5, 0, 1)); arm.bitSpin += (t < 7 ? 45 : 20) * dt; arm.apply();
    drillFx.set(clamp(t / 6, 0, 1), t);
    if (t >= drillJob.T) drillJob = null;
  }
  tracks.update(rover);
  marker.update(time);
  // camera follows the rover
  rover.bodyWorld(roverCenter.set(0, -0.1, 0));
  if (followInit) { const d = roverCenter.clone().sub(followPos); camera.position.add(d); controls.target.add(d); if (camGoal && camGoal.target) camGoal.target.add(d); }
  followPos.copy(roverCenter); followInit = true;
  rover.root.updateWorldMatrix(false, true);
}

let fps = 0, frameMs = 0;
function renderFrame(dt) {
  renderer.info.reset();
  let goal = null;
  if (camGoal) {
    camGoal.t += dt;
    if (camGoal.v) goal = viewGoal(camGoal.v);
    else { const dir = camera.position.clone().sub(controls.target).normalize(); goal = { target: camGoal.target.clone(), pos: camGoal.target.clone().addScaledVector(dir, camGoal.dist) }; }
    if (camGoal.t > 2.4) camGoal = null;
  } else if (cine && sequence.state === 'playing') { const c = sequence.cameraAt(sequence.t); if (c) goal = viewGoal(c); }
  if (goal) { const k = 1 - Math.exp(-dt * 3.2); camera.position.lerp(goal.pos, k); controls.target.lerp(goal.target, k); }
  controls.update();
  const gh = terrain.heightAt(camera.position.x, camera.position.z) + 0.12; if (camera.position.y < gh) camera.position.y = gh;
  const w = appEl.clientWidth, h = appEl.clientHeight;
  camera.aspect = w / h;   // aspect first, so the projection matrix built below already uses it
  camera.near = clamp((camera.position.distanceTo(roverCenter) - 2.6) * 0.3, 0.03, 1.2); camera.updateProjectionMatrix();
  const mc = mainCam(), pc = mastFull ? camera : mast.camera;
  if (mc !== camera) { mc.aspect = w / h; mc.updateProjectionMatrix(); }
  sky.update(roverCenter, camera);
  renderer.shadowMap.needsUpdate = true;
  renderer.setScissorTest(false); renderer.setViewport(0, 0, w, h);
  drillFx.setScale(renderer.domElement.height / (2 * Math.tan(mc.fov * D2R / 2)));
  renderer.render(scene, mc);
  if (pipOn && w > 420) {
    const r = ui.pip.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
    const x = Math.round(r.left - cr.left), y = Math.round(cr.bottom - r.bottom), pw = Math.round(r.width), ph = Math.round(r.height);
    if (pw > 8 && ph > 8) {
      pc.aspect = pw / ph; pc.updateProjectionMatrix();
      drillFx.setScale(renderer.domElement.height * ph / h / (2 * Math.tan(pc.fov * D2R / 2)));
      renderer.setScissorTest(true); renderer.setScissor(x, y, pw, ph); renderer.setViewport(x, y, pw, ph);
      renderer.render(scene, pc);
      renderer.setScissorTest(false); renderer.setViewport(0, 0, w, h);
    }
  }
}

let telT = 0;
function uiFrame(dt) {
  telT += dt;
  if (labelsOn) {
    const w = appEl.clientWidth, h = appEl.clientHeight, mc = mainCam(), v = new THREE.Vector3();
    for (const c of rover.components) {
      v.copy(c.offset); c.object.localToWorld(v);
      const dist = v.distanceTo(mc.position); v.project(mc);
      const vis = v.z > -1 && v.z < 1 && Math.abs(v.x) < 1.02 && Math.abs(v.y) < 1.02 && dist < 16;
      ui.pin(c.id, (v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h, vis);
    }
  }
  ui.setArm(arm.q); ui.setMast(mast.az, mast.el);
  if (telT > 0.12) {
    telT = 0; const t = rover.telemetry, s = rover.state;
    ui.setTelemetry({ heading: ((-s.yaw / D2R) % 360 + 360) % 360, speed: Math.hypot(driver.v, driver.w * 1.2), pitch: t.pitch / D2R, roll: t.roll / D2R, diff: t.diff / D2R, slope: terrain.slopeDeg(s.x, s.z), clearance: t.clearance, gaps: t.gaps });
    ui.setSeq({ state: sequence.state, t: sequence.t, duration: sequence.duration, phase: sequence.phaseAt(sequence.t) });
    ui.setStatus(sequence.state === 'playing' ? 'Sequence: ' + sequence.phaseAt(sequence.t) : driver.active ? 'Driving: ' + driver.remaining.toFixed(1) + ' m to go' : 'Idle: click the terrain to drive');
  }
}

function resize() {
  const w = appEl.clientWidth, h = appEl.clientHeight; if (!w || !h) return;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(appEl); resize();

setView(qs.get('view') || 'overview', true);
mast.el = mast.elT = -0.14;
let last = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  const raw = (now - last) / 1000; last = now;
  if (raw > 0) { frameMs = frameMs ? frameMs * 0.9 + raw * 100 : raw * 1000; fps = 1000 / frameMs; }
  const dt = Math.min(0.05, raw);
  if (!paused) simStep(dt);
  if (!TEST || autoRender) { renderFrame(dt); uiFrame(dt); }
}
requestAnimationFrame(loop);
if (qs.has('autoplay')) setTimeout(() => app.seqToggle(), 600);

// ---------- hooks for automated tests and embedding
window.__CURIOSITY__ = {
  THREE, scene, camera, renderer, terrain, rover, arm, mast, sky, driver, planner, sequence, tracks, drillFx, marker, pathLine, controls, app, VIEWS, POSES, LIMITS, ARM, TOOLS, K, ready: true,
  setPaused(v) { paused = v; }, setAutoRender(v) { autoRender = v; }, advance(dt, n = 1) { for (let i = 0; i < n; i++) simStep(dt); }, render() { renderFrame(0); uiFrame(1); },
  setView(name, instant = true) { setView(name, instant); },
  capture() {
    renderFrame(0);
    const gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, buf = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    // readPixels returns rows bottom-up: flip to screen orientation so pixel (x, y) matches the page
    const row = w * 4, out = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) out.set(buf.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    return { w, h, data: out };
  },
  stats() { return { fps, frameMs, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures }; }
};
