// Diagnostic: inspect wheel groups, spin transforms and world bounds in the live scene.
import { open } from './smoke.mjs';
const { browser, page, errors } = await open();
const out = await page.evaluate(() => {
  const a = window.__CURIOSITY__, THREE = a.THREE, r = a.rover;
  a.advance(1 / 60, 2); a.render();
  const res = { spin: r.state.spin, steer: r.state.steer, wheels: [] };
  for (let k = 0; k < 6; k++) {
    const wg = r.wheels[k], ud = wg.userData;
    wg.updateWorldMatrix(true, true);
    const box = new THREE.Box3();
    const count = { meshes: 0, visible: 0 };
    ud.spin.traverse(o => { if (o.isMesh) { count.meshes++; if (o.visible) count.visible++; o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld); box.union(b); } });
    const m = ud.spin.matrixWorld.elements;
    res.wheels.push({
      k, pos: wg.position.toArray().map(v => +v.toFixed(3)),
      spinRotZ: ud.spin.rotation.z, spinScale: ud.spin.scale.toArray(),
      nan: m.some(v => !Number.isFinite(v)),
      spinChildren: ud.spin.children.length,
      meshes: count.meshes, visible: count.visible,
      bbox: [box.min.toArray().map(v => +v.toFixed(3)), box.max.toArray().map(v => +v.toFixed(3))],
      wgVisible: wg.visible, spinVisible: ud.spin.visible
    });
  }
  return res;
});
console.log(JSON.stringify(out, null, 1));
console.log(JSON.stringify({ errors }));
await browser.close();
