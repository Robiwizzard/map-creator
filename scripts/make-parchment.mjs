// Generates the self-made parchment texture (CC0): content/ink-parchment/parchment-01.png
// Run: node scripts/make-parchment.mjs   (deterministic; no dependencies)
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SIZE = 512;
const out = join(
  resolve(dirname(fileURLToPath(import.meta.url)), '..'),
  'content',
  'ink-parchment',
  'parchment-01.png',
);

let seed = 20261105;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

/** Tileable value noise: a lattice of `n` x `n` random values, smoothly interpolated, wrapping. */
function noiseLayer(n) {
  const lat = Array.from({ length: n * n }, rand);
  const s = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const fx = (x / SIZE) * n;
    const fy = (y / SIZE) * n;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = s(fx - x0);
    const ty = s(fy - y0);
    const g = (i, j) => lat[(((j % n) + n) % n) * n + (((i % n) + n) % n)];
    const a = g(x0, y0) * (1 - tx) + g(x0 + 1, y0) * tx;
    const b = g(x0, y0 + 1) * (1 - tx) + g(x0 + 1, y0 + 1) * tx;
    return a * (1 - ty) + b * ty;
  };
}

const layers = [noiseLayer(4), noiseLayer(8), noiseLayer(16), noiseLayer(64)];
const weights = [0.45, 0.3, 0.15, 0.1];
const base = [232, 220, 192]; // matches INK_THEME.parchmentColor (#e8dcc0)
const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0; // filter: none
  for (let x = 0; x < SIZE; x++) {
    let v = 0;
    layers.forEach((l, i) => (v += l(x, y) * weights[i]));
    const speck = rand() < 0.004 ? -22 : 0;
    const k = (v - 0.5) * 46 + speck + (rand() - 0.5) * 4;
    const o = y * (SIZE * 4 + 1) + 1 + x * 4;
    raw[o] = Math.max(0, Math.min(255, base[0] + k));
    raw[o + 1] = Math.max(0, Math.min(255, base[1] + k * 1.05));
    raw[o + 2] = Math.max(0, Math.min(255, base[2] + k * 1.3));
    raw[o + 3] = 255;
  }
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, png);
console.log(`wrote ${out} (${png.length} bytes)`);
