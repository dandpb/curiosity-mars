// Procedural canvas textures (everything is generated at runtime: no external assets).
import * as THREE from 'three';
import { mulberry32 } from './noise.js';

function makeCanvas(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

function tileNoise(size, period, seed) {
  const rnd = mulberry32(seed); const lat = new Float32Array(period * period);
  for (let i = 0; i < lat.length; i++) lat[i] = rnd();
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = x / size * period, fy = y / size * period;
    const x0 = Math.floor(fx), y0 = Math.floor(fy); let tx = fx - x0, ty = fy - y0;
    tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
    const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
    const a = lat[y0 * period + x0], b = lat[y0 * period + x1], c = lat[y1 * period + x0], d = lat[y1 * period + x1];
    out[y * size + x] = a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  }
  return out;
}
function finish(tex, srgb) {
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.anisotropy = 8;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Sand: albedo detail + normal map with wind ripples.
export function makeGroundTextures() {
  const S = 512; const h = new Float32Array(S * S);
  const n8 = tileNoise(S, 8, 1), n32 = tileNoise(S, 32, 2), n128 = tileNoise(S, 128, 3), n4 = tileNoise(S, 4, 4), n256 = tileNoise(S, 256, 5);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    const warp = n4[i] * 1.6 + n8[i] * 0.5;
    const ripple = 0.5 + 0.5 * Math.sin((y / S) * Math.PI * 2 * 4 + warp * 2.2);
    const mask = Math.min(1, Math.max(0, (n8[i] - 0.35) * 3));
    h[i] = 0.42 * n8[i] + 0.25 * n32[i] + 0.14 * n128[i] + 0.10 * n256[i] + 0.22 * ripple * mask;
  }
  const c = makeCanvas(S), ctx = c.getContext('2d'), img = ctx.createImageData(S, S);
  const c2 = makeCanvas(S), ctx2 = c2.getContext('2d'), img2 = ctx2.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    const hl = h[y * S + ((x + S - 1) % S)], hr = h[y * S + ((x + 1) % S)], hu = h[((y + S - 1) % S) * S + x], hd = h[((y + 1) % S) * S + x];
    let nx = (hl - hr) * 6.0, ny = (hu - hd) * 6.0; const l = Math.hypot(nx, ny, 1);
    img2.data[i * 4] = (nx / l * 0.5 + 0.5) * 255; img2.data[i * 4 + 1] = (ny / l * 0.5 + 0.5) * 255; img2.data[i * 4 + 2] = (1 / l * 0.5 + 0.5) * 255; img2.data[i * 4 + 3] = 255;
    let v = 0.70 + 0.30 * h[i];
    if (n256[i] > 0.93) v *= 0.86; else if (n256[i] < 0.05) v = Math.min(1, v * 1.08);
    const g = Math.round(Math.max(0, Math.min(1, v)) * 255);
    img.data[i * 4] = g; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = g; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0); ctx2.putImageData(img2, 0, 0);
  return { map: finish(new THREE.CanvasTexture(c), true), normalMap: finish(new THREE.CanvasTexture(c2), false) };
}

// Rover body panels: off-white paint, panel seams, fasteners, vents, a few gold blankets.
export function makePanelTexture() {
  const S = 1024, c = makeCanvas(S), g = c.getContext('2d'), rnd = mulberry32(77);
  g.fillStyle = '#e4e1da'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 9000; i++) { const a = rnd() * 0.035; g.fillStyle = rnd() < 0.5 ? 'rgba(90,60,40,' + a + ')' : 'rgba(255,255,255,' + a + ')'; g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 3, 1 + rnd() * 3); }
  // panel grid
  const xs = [0], ys = [0];
  while (xs[xs.length - 1] < S) xs.push(xs[xs.length - 1] + 90 + rnd() * 170);
  while (ys[ys.length - 1] < S) ys.push(ys[ys.length - 1] + 90 + rnd() * 170);
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < ys.length - 1; j++) {
    if (rnd() < 0.3) { g.fillStyle = 'rgba(120,118,110,' + (0.03 + rnd() * 0.07) + ')'; g.fillRect(xs[i], ys[j], xs[i + 1] - xs[i], ys[j + 1] - ys[j]); }
  }
  g.strokeStyle = 'rgba(52,52,54,0.55)'; g.lineWidth = 2;
  for (const x of xs) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, S); g.stroke(); }
  for (const y of ys) { g.beginPath(); g.moveTo(0, y); g.lineTo(S, y); g.stroke(); }
  g.fillStyle = 'rgba(60,60,62,0.6)';
  for (const x of xs) for (let y = 12; y < S; y += 26) { g.beginPath(); g.arc(x + 7, y, 2.2, 0, 7); g.fill(); }
  for (const y of ys) for (let x = 12; x < S; x += 26) { g.beginPath(); g.arc(x, y + 7, 2.2, 0, 7); g.fill(); }
  // vents
  for (let k = 0; k < 5; k++) {
    const x = 60 + rnd() * (S - 220), y = 60 + rnd() * (S - 160);
    g.fillStyle = 'rgba(40,40,42,0.75)'; for (let i = 0; i < 6; i++) g.fillRect(x, y + i * 9, 110, 4);
  }
  // gold MLI blankets
  for (let k = 0; k < 3; k++) {
    const x = 80 + rnd() * (S - 260), y = 80 + rnd() * (S - 220);
    const grd = g.createLinearGradient(x, y, x + 150, y + 110); grd.addColorStop(0, '#c58a2a'); grd.addColorStop(0.5, '#e2b25a'); grd.addColorStop(1, '#a8721c');
    g.fillStyle = grd; g.fillRect(x, y, 150, 110); g.strokeStyle = 'rgba(70,45,10,0.5)'; g.strokeRect(x, y, 150, 110);
  }
  // small dark labels
  for (let k = 0; k < 6; k++) { g.fillStyle = 'rgba(30,30,32,0.8)'; g.fillRect(40 + rnd() * (S - 120), 40 + rnd() * (S - 60), 40 + rnd() * 40, 14); }
  return finish(new THREE.CanvasTexture(c), true);
}

// Mudstone outcrop: mottled rock with broken laminations, fractures and a few light mineral veins.
export function makeSlabTexture() {
  const S = 512, c = makeCanvas(S), g = c.getContext('2d'), rnd = mulberry32(31);
  g.fillStyle = '#8b7b6c'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 90; i++) {
    const x = rnd() * S, y = rnd() * S, rx = 20 + rnd() * 90, ry = 12 + rnd() * 55, a = 0.05 + rnd() * 0.12;
    g.fillStyle = rnd() < 0.55 ? 'rgba(52,42,36,' + a + ')' : 'rgba(190,172,150,' + a + ')';
    g.beginPath(); g.ellipse(x, y, rx, ry, rnd() * 3.14, 0, 6.283); g.fill();
  }
  for (let i = 0; i < 260; i++) {
    const x = rnd() * S, y = rnd() * S, len = 30 + rnd() * 120, a = 0.04 + rnd() * 0.09;
    g.strokeStyle = rnd() < 0.5 ? 'rgba(48,38,32,' + a + ')' : 'rgba(210,196,178,' + a * 0.8 + ')';
    g.lineWidth = 1 + rnd() * 2; g.beginPath(); g.moveTo(x, y);
    g.quadraticCurveTo(x + len * 0.5, y + (rnd() - 0.5) * 8, x + len, y + (rnd() - 0.5) * 5); g.stroke();
  }
  for (let i = 0; i < 9000; i++) { g.fillStyle = 'rgba(34,26,22,' + rnd() * 0.16 + ')'; g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 2, 1 + rnd() * 2); }
  for (let i = 0; i < 220; i++) { g.fillStyle = 'rgba(26,20,17,' + (0.25 + rnd() * 0.35) + ')'; g.beginPath(); g.arc(rnd() * S, rnd() * S, 1 + rnd() * 2.4, 0, 6.283); g.fill(); }
  g.strokeStyle = 'rgba(30,24,20,0.55)';
  for (let k = 0; k < 9; k++) {
    g.lineWidth = 0.8 + rnd() * 1.4; g.beginPath();
    let x = rnd() * S, y = rnd() * S; g.moveTo(x, y);
    for (let s = 0; s < 7; s++) { x += (rnd() - 0.5) * 90; y += (rnd() - 0.3) * 70; g.lineTo(x, y); }
    g.stroke();
  }
  g.strokeStyle = 'rgba(226,218,204,0.6)';
  for (let k = 0; k < 4; k++) {
    g.lineWidth = 1 + rnd() * 1.6; g.beginPath();
    let x = rnd() * S, y = 0; g.moveTo(x, y);
    while (y < S) { y += 14 + rnd() * 22; x += (rnd() - 0.5) * 30; g.lineTo(x, y); }
    g.stroke();
  }
  return finish(new THREE.CanvasTexture(c), true);
}

// One wheel-tread imprint: the chevron grouser pressed into soil.
export function makeTreadTexture() {
  const W = 128, H = 32, c = makeCanvas(W, H), g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  g.strokeStyle = 'rgba(38,24,16,0.95)'; g.lineWidth = 5; g.lineJoin = 'miter';
  const pts = [[8, 6], [30, 25], [52, 6], [74, 25], [96, 6], [120, 25]];
  g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.stroke();
  g.strokeStyle = 'rgba(255,214,170,0.35)'; g.lineWidth = 1.5;
  g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(p[0], p[1] + 4) : g.moveTo(p[0], p[1] + 4)); g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// Drill cuttings: ring of rock powder around the hole (alpha map).
export function makeTailingsTexture() {
  const S = 256, c = makeCanvas(S), g = c.getContext('2d'), rnd = mulberry32(5);
  g.clearRect(0, 0, S, S);
  const grd = g.createRadialGradient(S / 2, S / 2, 8, S / 2, S / 2, S / 2);
  grd.addColorStop(0, 'rgba(150,140,128,0.0)'); grd.addColorStop(0.16, 'rgba(168,158,146,0.95)');
  grd.addColorStop(0.45, 'rgba(150,140,128,0.7)'); grd.addColorStop(1, 'rgba(140,130,118,0)');
  g.fillStyle = grd; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 2600; i++) {
    const a = rnd() * Math.PI * 2, r = 14 + Math.pow(rnd(), 0.7) * (S / 2 - 16);
    g.fillStyle = rnd() < 0.5 ? 'rgba(190,180,168,0.55)' : 'rgba(96,86,76,0.5)';
    g.fillRect(S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r, 1 + rnd() * 2.5, 1 + rnd() * 2.5);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Soft round sprite for dust.
export function makeDustTexture() {
  const S = 64, c = makeCanvas(S), g = c.getContext('2d');
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.5, 'rgba(255,255,255,0.45)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, S, S);
  return new THREE.CanvasTexture(c);
}
