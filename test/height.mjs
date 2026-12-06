import { rawHeight, HILL } from '../src/terrain.js';
import { fbm, vnoise, hash2 } from '../src/noise.js';
const pts = [[0, 0], [1.07, 1.1], [0, 1.1], [-1.19, 1.1], [1.07, -1.1], [-0.48, -1.1]];
for (const [x, z] of pts) {
  const a = 1.5 * fbm(x / 75, z / 75, 3, 11), b = 0.32 * fbm(x / 18, z / 18, 3, 23), c = 0.07 * fbm(x / 5, z / 5, 2, 37), d = 0.012 * vnoise(x / 1.4, z / 1.4, 51);
  const dx = x - HILL.x, dz = z - HILL.z, e = HILL.h * Math.exp(-(dx * dx + dz * dz) / (2 * HILL.sigma * HILL.sigma));
  console.log(x, z, 'raw', rawHeight(x, z).toFixed(3), '| terms', a.toFixed(3), b.toFixed(3), c.toFixed(3), d.toFixed(3), e.toFixed(3));
}
console.log('hash', hash2(0, 0, 11), hash2(1, 0, 11), hash2(0, 1, 11), hash2(1, 1, 11), hash2(0, 0, 12), hash2(0, 0, 13));
console.log('fbm', fbm(0, 0, 3, 11), fbm(0.02, 0.02, 3, 11), fbm(0.01, 0, 3, 11));
