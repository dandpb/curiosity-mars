// Smoke test: load the standalone file in headless Chromium, check for errors, take a screenshot.
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { mkdirSync } from 'node:fs';

export const EXE = process.env.CHROME || 'C:/Users/Daniel/AppData/Local/ms-playwright/chromium-1254/chrome-win64/chrome.exe';
export async function open(opts = {}) {
  const browser = await chromium.launch({ executablePath: EXE, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--disable-gpu-vsync'] });
  const page = await browser.newPage({ viewport: { width: opts.w || 1280, height: opts.h || 720 }, deviceScaleFactor: opts.dpr || 1 });
  const requests = opts.requests || [];
  page.on('request', r => requests.push(r.url()));
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));
  await page.goto(pathToFileURL(path.resolve('dist/curiosity-mars.html')).href + '?test=1' + (opts.query || ''));
  await page.waitForFunction(() => window.__CURIOSITY__ && window.__CURIOSITY__.ready, null, { timeout: 180000 });
  return { browser, page, errors, requests };
}
if (process.argv[1] && process.argv[1].endsWith('smoke.mjs')) {
  mkdirSync('test/out', { recursive: true });
  const { browser, page, errors } = await open();
  const t0 = Date.now();
  await page.evaluate(() => window.__CURIOSITY__.render());
  const ms = Date.now() - t0;
  await page.screenshot({ path: 'test/out/smoke.png' });
  const stats = await page.evaluate(() => window.__CURIOSITY__.stats());
  console.log(JSON.stringify({ errors, renderMs: ms, stats }, null, 1));
  await browser.close();
}
