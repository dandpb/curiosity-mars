// Renders named camera views to test/out/view-<name>.png for visual review.
import { open } from './smoke.mjs';
import { mkdirSync } from 'node:fs';
mkdirSync('test/out', { recursive: true });
const views = (process.argv[2] || 'overview,wheels,suspension,mast,arm,deck').split(',');
const { browser, page, errors } = await open();
for (const v of views) {
  await page.evaluate((v) => {
    const a = window.__CURIOSITY__;
    if (v === 'arm' || v === 'turret') a.arm.setJoints([0, 35, -95, 60, 0].map(d => d * Math.PI / 180));
    a.advance(1 / 60, 2); a.setView(v, true); a.render(); a.render();
  }, v);
  await page.screenshot({ path: 'test/out/view-' + v + '.png' });
}
console.log(JSON.stringify({ errors }));
await browser.close();
