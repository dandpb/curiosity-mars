// Diagnostic: arm pose clearances (turret bounds vs. ground and body).
import { open } from './smoke.mjs';
const { browser, page, errors } = await open();
const out = await page.evaluate(() => {
  const a = window.__CURIOSITY__, THREE = a.THREE, r = a.rover, arm = a.arm;
  const res = {};
  a.advance(1 / 60, 2);
  for (const name of ['stow', 'ready']) {
    arm.setJoints(a.POSES[name]); a.advance(1 / 60, 1); r.root.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(arm.turret), all = new THREE.Box3().setFromObject(arm.base);
    const bodyBox = new THREE.Box3().setFromObject(r.body);
    const fk = arm.fk(arm.q, arm.tool);
    const tipW = fk.tip.clone().applyMatrix4(r.body.matrixWorld);
    const groundAt = (x, z) => a.terrain.heightAt(x, z);
    res[name] = {
      q: arm.q.map(v => +(v * 180 / Math.PI).toFixed(1)),
      turretMinY: +box.min.y.toFixed(3), turretMaxY: +box.max.y.toFixed(3),
      armMinY: +all.min.y.toFixed(3), armMaxY: +all.max.y.toFixed(3),
      tipWorld: tipW.toArray().map(v => +v.toFixed(3)), tipAboveGround: +(tipW.y - groundAt(tipW.x, tipW.z)).toFixed(3),
      turretX: [+box.min.x.toFixed(3), +box.max.x.toFixed(3)], turretZ: [+box.min.z.toFixed(3), +box.max.z.toFixed(3)],
      bodyBox: [bodyBox.min.toArray().map(v => +v.toFixed(3)), bodyBox.max.toArray().map(v => +v.toFixed(3))],
      roverYaw: r.state.yaw
    };
  }
  return res;
});
console.log(JSON.stringify(out, null, 1));
console.log(JSON.stringify({ errors }));
await browser.close();
