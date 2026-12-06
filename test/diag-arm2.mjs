// Diagnostic: IK/FK round trip at the drill site and the mast camera axes.
import { open } from './smoke.mjs';
const { browser, page, errors } = await open();
const out = await page.evaluate(() => {
  const a = window.__CURIOSITY__, THREE = a.THREE, r = a.rover, arm = a.arm, m = a.mast;
  const res = {};
  const goal = a.terrain.slab.goalPose(); r.setPose(goal.x, goal.z, goal.yaw); r.root.updateWorldMatrix(true, true);
  const P = a.terrain.slab.drillPoint, N = a.terrain.slab.drillNormal;
  const tl = r.body.worldToLocal(P.clone()), nl = N.clone().transformDirection(r.body.matrixWorld.clone().invert());
  const q = arm.solveIK(tl, nl, 'drill');
  res.goal = goal; res.tl = tl.toArray(); res.nl = nl.toArray(); res.q = q ? q.map(v => v * 180 / Math.PI) : null;
  if (q) {
    const fk = arm.fk(q, 'drill');
    res.fkTip = fk.tip.toArray(); res.fkDir = fk.dir.toArray();
    res.tipErrLocal = fk.tip.distanceTo(tl);
    res.dirErrLocal = Math.acos(Math.min(1, fk.dir.dot(nl.clone().negate()))) * 180 / Math.PI;
    res.centreErr = fk.center.distanceTo(tl.clone().addScaledVector(nl, a.TOOLS.drill.r));
  }
  arm.setJoints(q || a.POSES.ready); arm.tool = 'drill';
  const fk2 = arm.fk(arm.q, 'drill'), tipW = fk2.tip.clone().applyMatrix4(r.body.matrixWorld);
  res.tipErrWorld = tipW.distanceTo(P);
  res.bodyWorld = r.body.matrixWorld.elements.map(v => +v.toFixed(5));
  // mast camera axes
  m.az = m.azT = 0; m.el = m.elT = 0; m.apply(); r.root.updateWorldMatrix(true, true);
  m.camera.updateWorldMatrix(true, false);
  const mw = m.camera.matrixWorld;
  res.camX = new THREE.Vector3(1, 0, 0).transformDirection(mw).toArray().map(v => +v.toFixed(4));
  res.camLook = new THREE.Vector3(0, 0, -1).transformDirection(mw).toArray().map(v => +v.toFixed(4));
  res.headX = new THREE.Vector3(1, 0, 0).transformDirection(m.head.matrixWorld).toArray().map(v => +v.toFixed(4));
  res.mastRover = !!m.rover;
  return res;
});
console.log(JSON.stringify(out, null, 1));
console.log(JSON.stringify({ errors }));
await browser.close();
