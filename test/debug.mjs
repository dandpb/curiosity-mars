import { open } from './smoke.mjs';
const { browser, page, errors } = await open();
const out = await page.evaluate(() => {
  const a = window.__CURIOSITY__, T = a.terrain, r = a.rover;
  const L = r._solveSide(-1, 0), R = r._solveSide(1, 1);
  const h = (x, z) => +T.heightAt(x, z).toFixed(3);
  return { L, R, h0: h(0, 0), hFL: h(1.07, -1.1), hML: h(-0.48, -1.1), hRL: h(-1.19, -1.1), hFR: h(1.07, 1.1), hMR: h(-0.48, 1.1), hRR: h(-1.19, 1.1),
    raw: [0, 1.07, -1.19].map(u => +T.heightAt(u, 1.1).toFixed(3)), tel: { pitch: r.telemetry.pitch, roll: r.telemetry.roll, hubs: r.telemetry.hubs.map(v => [+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2)]) } };
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
