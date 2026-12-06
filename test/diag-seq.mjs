// Diagnostic: tread radius histogram + flexure clusters, and the drill sequence reachability.
import { open } from './smoke.mjs';
const { browser, page, errors } = await open();
const out = await page.evaluate(() => {
  const a = window.__CURIOSITY__, THREE = a.THREE, r = a.rover, TWO = Math.PI * 2;
  const res = {};
  // --- tread
  const tread = r.wheels[0].userData.spin.children[0].children[1], tp = tread.geometry.attributes.position;
  const hist = {}; const inner = [], outer = [];
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i), y = tp.getY(i), rad = Math.hypot(x, y), k = (Math.round(rad * 1000) / 1000).toFixed(3);
    hist[k] = (hist[k] || 0) + 1;
    const th = ((Math.atan2(y, x) - 0.1309) % TWO + TWO) % TWO;
    if (rad < 0.09) inner.push({ th, rad }); else if (rad > 0.2380 && rad < 0.2390) outer.push({ th, rad });
  }
  const keys = Object.keys(hist).map(Number).sort((m, n) => m - n);
  res.radiusBuckets = keys.map(k => [k, hist[k.toFixed(3)]]);
  const clus = (arr) => { const out = []; for (const t of arr.slice().sort((m, n) => m.th - n.th)) { const last = out[out.length - 1]; if (last && t.th - last.max < 0.12) { last.max = t.th; last.sum += t.th; last.n++; } else out.push({ max: t.th, sum: t.th, n: 1 }); } return out.map(c => ({ th: +(c.sum / c.n).toFixed(4), n: c.n })); };
  res.inner = clus(inner); res.outer = clus(outer);
  // --- sequence
  const s = a.sequence; s.prepare();
  res.reachable = s.reachable; res.duration = s.duration; res.phases = s.phases.map(p => p.name);
  res.goal = a.terrain.slab.goalPose();
  const last = s.frames[s.frames.length - 1];
  res.lastFrame = { x: last.x, z: last.z, yaw: last.yaw };
  res.tLocal = s.tLocal ? s.tLocal.toArray() : null; res.nLocal = s.nLocal ? s.nLocal.toArray() : null;
  res.ik = s.tLocal ? a.arm.solveIK(s.tLocal, s.nLocal, 'drill') : null;
  res.ikDeg = res.ik ? res.ik.map(v => +(v * 180 / Math.PI).toFixed(2)) : null;
  res.pathLen = s.path ? s.path.length : 0;
  res.pathEnd = s.path ? s.path[s.path.length - 1] : null;
  res.blockedGoal = a.terrain.isBlocked(res.goal.x, res.goal.z);
  res.blockedPre = a.terrain.isBlocked(res.goal.x - Math.cos(res.goal.yaw) * 1.6, res.goal.z + Math.sin(res.goal.yaw) * 1.6);
  return res;
});
console.log(JSON.stringify(out, null, 1));
console.log(JSON.stringify({ errors }));
await browser.close();
