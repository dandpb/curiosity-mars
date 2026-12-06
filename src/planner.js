// Grid A* over the drivable area, then string-pulling to remove zig-zags.
import { DRIVE_LIMIT } from './terrain.js';

class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(v, k) {
    const K = this.k, V = this.v; let i = K.length; K.push(k); V.push(v);
    while (i > 0) { const p = (i - 1) >> 1; if (K[p] <= K[i]) break; [K[p], K[i]] = [K[i], K[p]]; [V[p], V[i]] = [V[i], V[p]]; i = p; }
  }
  pop() {
    const K = this.k, V = this.v, top = V[0], lk = K.pop(), lv = V.pop();
    if (K.length) {
      K[0] = lk; V[0] = lv; let i = 0; const n = K.length;
      for (;;) { let c = i * 2 + 1; if (c >= n) break; if (c + 1 < n && K[c + 1] < K[c]) c++; if (K[c] >= K[i]) break; [K[c], K[i]] = [K[i], K[c]]; [V[c], V[i]] = [V[i], V[c]]; i = c; }
    }
    return top;
  }
}

export class Planner {
  constructor(terrain) {
    this.t = terrain; this.N = 2 * DRIVE_LIMIT + 1;
    const N = this.N; this.blocked = new Uint8Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = i - DRIVE_LIMIT, z = j - DRIVE_LIMIT;
      this.blocked[j * N + i] = (terrain.isBlocked(x, z, 1.6) || terrain.slopeDeg(x, z) > 24) ? 1 : 0;
    }
  }
  cell(x, z) {
    const N = this.N, i = Math.min(N - 1, Math.max(0, Math.round(x + DRIVE_LIMIT))), j = Math.min(N - 1, Math.max(0, Math.round(z + DRIVE_LIMIT)));
    return j * N + i;
  }
  cx(c) { return (c % this.N) - DRIVE_LIMIT; }
  cz(c) { return Math.floor(c / this.N) - DRIVE_LIMIT; }
  nearestFree(c) {
    const N = this.N, ci = c % N, cj = Math.floor(c / N);
    for (let r = 1; r < N; r++) {
      let best = -1, bd = 1e9;
      for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
        if (i < 0 || j < 0 || i >= N || j >= N) continue;
        if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r) continue;
        if (this.blocked[j * N + i]) continue;
        const d = Math.hypot(i - ci, j - cj); if (d < bd) { bd = d; best = j * N + i; }
      }
      if (best >= 0) return best;
    }
    return c;
  }
  // Straight segment is drivable (ignores the neighbourhood of both ends, where the rover already is or must go).
  lineFree(x0, z0, x1, z1) {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(len / 0.4));
    for (let k = 0; k <= n; k++) {
      const d = len * k / n; if (d < 1.7 || d > len - 1.7) continue;
      if (this.blocked[this.cell(x0 + (x1 - x0) * k / n, z0 + (z1 - z0) * k / n)]) return false;
    }
    return true;
  }
  find(x0, z0, x1, z1) {
    const N = this.N, s = this.cell(x0, z0); let g = this.cell(x1, z1);
    const exact = !this.blocked[g]; if (!exact) g = this.nearestFree(g);
    const ex = exact ? x1 : this.cx(g), ez = exact ? z1 : this.cz(g);
    if (s === g) return [{ x: ex, z: ez }];
    const gS = new Float32Array(N * N).fill(Infinity), from = new Int32Array(N * N).fill(-1), closed = new Uint8Array(N * N), open = new Heap();
    const gi = g % N, gj = Math.floor(g / N);
    const h = (c) => { const dx = Math.abs((c % N) - gi), dz = Math.abs(Math.floor(c / N) - gj); return Math.max(dx, dz) + 0.4142 * Math.min(dx, dz); };
    gS[s] = 0; open.push(s, h(s));
    while (open.size) {
      const c = open.pop(); if (c === g) break; if (closed[c]) continue; closed[c] = 1;
      const ci = c % N, cj = Math.floor(c / N);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= N || j >= N) continue;
        const n = j * N + i; if (this.blocked[n] || closed[n]) continue;
        if (di && dj && (this.blocked[cj * N + i] || this.blocked[j * N + ci])) continue;
        const cost = gS[c] + (di && dj ? 1.4142 : 1);
        if (cost < gS[n]) { gS[n] = cost; from[n] = c; open.push(n, cost + h(n)); }
      }
    }
    if (from[g] === -1 && s !== g) return null;
    const cells = []; for (let c = g; c !== -1; c = from[c]) cells.push(c); cells.reverse();
    const pts = cells.map(c => ({ x: this.cx(c), z: this.cz(c) }));
    pts[0] = { x: x0, z: z0 }; pts[pts.length - 1] = { x: ex, z: ez };
    const out = [pts[0]]; let i = 0;
    while (i < pts.length - 1) { let j = pts.length - 1; while (j > i + 1 && !this.lineFree(pts[i].x, pts[i].z, pts[j].x, pts[j].z)) j--; out.push(pts[j]); i = j; }
    return out;
  }
}
