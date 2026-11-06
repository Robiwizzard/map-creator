// Generates the self-made CC0 placeholder battlemap set: content/painterly-placeholder/
// Top-down, painted-style PNGs drawn from signed-distance shapes (deterministic, no dependencies).
// Images are written at 140 px/cell; run `npm run normalize-assets -- painterly-placeholder` to bring
// the pack to the project's 70 px/cell (this also rewrites footprints).
// Run: npm run make-battlemap-set
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng } from './png.mjs';

const S = 140; // px per cell while drawing
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'content', 'painterly-placeholder');

// ---------- helpers ----------
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const mul = (c, k) => c.map((x) => clamp(x * k, 0, 255));
const mixc = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (a, b, s) => {
  let h = (Math.imul(a + 374761393, 668265263) ^ Math.imul(b + 1274126177, 2246822519) ^ s) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
/** Value noise over a gx x gy lattice that wraps (tileable) across [0,1). Returns f(u,v) in 0..1. */
function noise(seed, gx, gy) {
  const lat = Array.from({ length: gx * gy }, (_, i) => hash(i % gx, Math.floor(i / gx), seed));
  const sm = (t) => t * t * (3 - 2 * t);
  return (u, v) => {
    const fx = (((u % 1) + 1) % 1) * gx;
    const fy = (((v % 1) + 1) % 1) * gy;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = sm(fx - x0);
    const ty = sm(fy - y0);
    const g = (i, j) => lat[(j % gy) * gx + (i % gx)];
    return (
      (g(x0, y0) * (1 - tx) + g(x0 + 1, y0) * tx) * (1 - ty) +
      (g(x0, y0 + 1) * (1 - tx) + g(x0 + 1, y0 + 1) * tx) * ty
    );
  };
}

class Img {
  constructor(w, h) {
    this.width = w;
    this.height = h;
    this.data = new Uint8Array(w * h * 4);
  }
  /** Composite colour (rgb) with coverage alpha over the pixel. */
  put(x, y, c, a) {
    if (a <= 0) return;
    const o = (y * this.width + x) * 4;
    const d = this.data;
    const da = d[o + 3] / 255;
    const oa = a + da * (1 - a);
    for (let k = 0; k < 3; k++) d[o + k] = (c[k] * a + d[o + k] * da * (1 - a)) / oa;
    d[o + 3] = oa * 255;
  }
}

// signed-distance shapes (negative inside); `ang` rotates about the centre
const rot = (x, y, cx, cy, ang) => {
  if (!ang) return [x - cx, y - cy];
  const c = Math.cos(-ang);
  const s = Math.sin(-ang);
  return [(x - cx) * c - (y - cy) * s, (x - cx) * s + (y - cy) * c];
};
const box =
  (cx, cy, hw, hh, r = 0, ang = 0) =>
  (x, y) => {
    const [px, py] = rot(x, y, cx, cy, ang);
    const qx = Math.abs(px) - (hw - r);
    const qy = Math.abs(py) - (hh - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
const ell =
  (cx, cy, rx, ry, ang = 0) =>
  (x, y) => {
    const [px, py] = rot(x, y, cx, cy, ang);
    return (Math.hypot(px / rx, py / ry) - 1) * Math.min(rx, ry);
  };
const circle = (cx, cy, r) => ell(cx, cy, r, r);
const line = (x0, y0, x1, y1, w) =>
  box(
    (x0 + x1) / 2,
    (y0 + y1) / 2,
    Math.hypot(x1 - x0, y1 - y0) / 2,
    w / 2,
    0,
    Math.atan2(y1 - y0, x1 - x0),
  );
const ring = (cx, cy, r, w) => {
  const c = circle(cx, cy, r);
  return (x, y) => Math.abs(c(x, y)) - w / 2;
};

/** Fill a shape: colour is [r,g,b] or fn(x,y). */
function fill(img, sdf, color, alpha = 1, soft = 1) {
  const { width: W, height: H } = img;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const cov = clamp(0.5 - sdf(x + 0.5, y + 0.5) / soft) * alpha;
      if (cov > 0) img.put(x, y, typeof color === 'function' ? color(x, y) : color, cov);
    }
}

/** Painted look: soft drop shadow, dark outline, lit and speckled body. */
function paint(
  img,
  sdf,
  base,
  { outline = null, shade = 0.22, grain = 0.1, seed = 1, shadow = true } = {},
) {
  const { width: W, height: H } = img;
  if (shadow) fill(img, (x, y) => sdf(x - 3, y - 5), [0, 0, 0], 0.3, 4);
  fill(img, sdf, outline ?? mul(base, 0.38));
  const n = noise(seed, 11, 11);
  const n2 = noise(seed + 7, 37, 37);
  fill(
    img,
    (x, y) => sdf(x, y) + 2.4,
    (x, y) => {
      const light = 1 + shade * (1 - ((x + y) / (W + H)) * 2);
      const g = 1 + grain * ((n(x / W, y / H) - 0.5) * 2 + (n2(x / W, y / H) - 0.5));
      return mul(base, light * g);
    },
  );
}
const tint = (img, sdf, c, alpha) => fill(img, sdf, c, alpha);

// palettes (variant 0 = main, 1 = alt)
const WOODS = [
  [156, 108, 64],
  [112, 76, 46],
];
const STONES = [
  [138, 138, 144],
  [112, 110, 108],
];
const CLOTHS = [
  [150, 44, 44],
  [48, 76, 150],
];
const GREENS = [
  [66, 120, 56],
  [88, 128, 52],
];
const IRON = [64, 66, 74];
const wood = (v) => WOODS[v % 2];

// ---------- tiles (floors and walls), 140x140, tileable ----------
function tile(fn) {
  const img = new Img(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) img.put(x, y, fn(x, y), 1);
  return img;
}
function bricks({
  rows,
  cols,
  offset = 0.5,
  gap = 3,
  palette,
  seed,
  grain = 0.12,
  mortar = [40, 36, 34],
}) {
  const rh = S / rows;
  const cw = S / cols;
  const nz = noise(seed, 14, 14);
  const fine = noise(seed + 3, 70, 70);
  return (x, y) => {
    const row = Math.floor(y / rh);
    const xs = (x + (row % 2) * offset * cw) % S;
    const col = Math.floor(xs / cw);
    const lx = xs - col * cw;
    const ly = y - row * rh;
    const edge = Math.min(lx, cw - lx, ly, rh - ly);
    if (edge < gap) return mortar;
    const c = palette[Math.floor(hash(row, col, seed) * palette.length)];
    const bev = edge < gap + 3 ? (lx < cw / 2 && ly < rh / 2 ? 1.12 : 0.88) : 1;
    const g = 1 + grain * ((nz(x / S, y / S) - 0.5) * 2 + (fine(x / S, y / S) - 0.5));
    return mul(c, g * bev * (0.94 + 0.12 * hash(row, col, seed + 5)));
  };
}
function planks({ count, vertical = false, palette, seed }) {
  const ph = S / count;
  const grainN = vertical ? noise(seed, 64, 4) : noise(seed, 4, 64);
  const fine = noise(seed + 1, 40, 40);
  return (x0, y0) => {
    const [x, y] = vertical ? [y0, x0] : [x0, y0];
    const row = Math.floor(y / ph);
    const ly = y - row * ph;
    const joint = Math.floor(hash(row, 0, seed) * (S - 20)) + 10;
    const seg = x < joint ? 0 : 1;
    const c = palette[Math.floor(hash(row, seg, seed + 2) * palette.length)];
    let k = 1;
    if (ly < 2 || ly > ph - 2) k = 0.45;
    else if (Math.abs(x - joint) < 2 || x < 1.5 || x > S - 1.5) k = 0.5;
    else if (ly < 5) k = 1.1;
    const g = 1 + 0.16 * (grainN(x0 / S, y0 / S) - 0.5) * 2 + 0.06 * (fine(x0 / S, y0 / S) - 0.5);
    return mul(c, k * g);
  };
}
function speckle({ base, seed, contrast = 0.18, scale = 14, fineScale = 70 }) {
  const n = noise(seed, scale, scale);
  const f = noise(seed + 9, fineScale, fineScale);
  return (x, y) =>
    mul(base, 1 + contrast * ((n(x / S, y / S) - 0.5) * 2 + (f(x / S, y / S) - 0.5)));
}
function pebbles(baseFn, seed, color) {
  return (x, y) => {
    for (let i = 0; i < 9; i++) {
      const px = hash(i, 1, seed) * S;
      const py = hash(i, 2, seed) * S;
      const r = 3 + hash(i, 3, seed) * 4;
      for (const dx of [-S, 0, S])
        for (const dy of [-S, 0, S])
          if (Math.hypot(x - px - dx, y - py - dy) < r)
            return mul(color, 0.9 + (0.2 * ((x + y) % 3)) / 3);
    }
    return baseFn(x, y);
  };
}
const woodPal = (k) => [mul(WOODS[0], k), mul(WOODS[0], k * 0.85), mul(WOODS[1], k)];

const TILES = {
  'floor-wood-planks': {
    tags: ['wood', 'planks', 'interior', 'tavern', 'bedroom', 'hall', 'kitchen'],
    biomes: ['any'],
    draw: (v) => tile(planks({ count: 4, palette: v ? woodPal(0.8) : woodPal(1), seed: 11 + v })),
  },
  'floor-flagstone': {
    tags: ['stone', 'flagstone', 'interior', 'smithy', 'temple', 'hall', 'kitchen', 'storage'],
    biomes: ['any'],
    draw: (v) =>
      tile(
        bricks({
          rows: 2,
          cols: 2,
          gap: 3,
          palette: v
            ? [STONES[1], mul(STONES[1], 0.9)]
            : [STONES[0], mul(STONES[0], 0.92), mul(STONES[0], 1.06)],
          seed: 21 + v,
        }),
      ),
  },
  'floor-cobble': {
    tags: ['stone', 'cobble', 'street', 'smithy', 'storage'],
    biomes: ['any'],
    draw: (v) =>
      tile(
        bricks({
          rows: 7,
          cols: 7,
          gap: 2,
          palette: [mul(STONES[v], 0.9), STONES[v], mul(STONES[v], 1.1)],
          seed: 31 + v,
          grain: 0.18,
        }),
      ),
  },
  'floor-checker-tile': {
    tags: ['tile', 'checker', 'interior', 'temple', 'hall', 'kitchen'],
    biomes: ['any'],
    draw: (v) =>
      tile((x, y) => {
        const a = x < S / 2 === y < S / 2;
        const c = a ? [214, 204, 180] : v ? [70, 80, 110] : [74, 70, 72];
        const h = S / 2;
        const e = Math.min(x % h, h - (x % h), y % h, h - (y % h));
        return mul(c, e < 2 ? 0.6 : 1 + 0.05 * Math.sin(x * 0.7 + y * 0.3));
      }),
  },
  'floor-dirt': {
    tags: ['dirt', 'earth', 'outdoor', 'storage', 'smithy'],
    biomes: ['any'],
    draw: (v) =>
      tile(
        pebbles(
          speckle({ base: v ? [120, 96, 70] : [134, 104, 72], seed: 41 + v }),
          43 + v,
          [150, 140, 128],
        ),
      ),
  },
  'floor-grass': {
    tags: ['grass', 'outdoor', 'ground'],
    biomes: ['grassland', 'temperate-forest'],
    draw: (v) => tile(speckle({ base: GREENS[v], seed: 51 + v, contrast: 0.22 })),
  },
  'floor-sand': {
    tags: ['sand', 'outdoor', 'ground'],
    biomes: ['desert', 'coast-sea'],
    draw: (v) =>
      tile(
        speckle({
          base: v ? [206, 178, 124] : [220, 194, 140],
          seed: 61 + v,
          contrast: 0.1,
          scale: 8,
        }),
      ),
  },
  'floor-snow': {
    tags: ['snow', 'outdoor', 'ground'],
    biomes: ['tundra-snow'],
    draw: (v) =>
      tile(
        speckle({
          base: v ? [226, 232, 240] : [238, 242, 248],
          seed: 71 + v,
          contrast: 0.07,
          scale: 9,
        }),
      ),
  },
  'floor-mud': {
    tags: ['mud', 'outdoor', 'ground'],
    biomes: ['swamp'],
    draw: (v) =>
      tile(
        speckle({
          base: v ? [84, 92, 56] : [92, 78, 54],
          seed: 81 + v,
          contrast: 0.2,
          scale: 9,
        }),
      ),
  },
  'floor-jungle-moss': {
    tags: ['moss', 'outdoor', 'ground'],
    biomes: ['jungle'],
    draw: (v) =>
      tile(
        speckle({
          base: v ? [40, 98, 58] : [34, 86, 46],
          seed: 91 + v,
          contrast: 0.25,
          scale: 12,
        }),
      ),
  },
  'floor-basalt': {
    tags: ['basalt', 'volcanic', 'stone', 'ground'],
    biomes: ['volcanic'],
    draw: (v) =>
      tile(
        bricks({
          rows: 4,
          cols: 5,
          offset: 0.4,
          palette: [
            [52, 50, 54],
            [64, 60, 62],
            [44, 42, 48],
          ],
          seed: 101 + v,
          mortar: v ? [150, 54, 20] : [110, 40, 16],
        }),
      ),
  },
  'wall-stone-brick': {
    category: 'wall',
    tags: ['wall', 'stone', 'brick', 'wall-style-stone'],
    biomes: ['any'],
    draw: (v) =>
      tile(
        bricks({
          rows: 5,
          cols: 3,
          palette: v
            ? [
                [128, 112, 100],
                [114, 100, 92],
              ]
            : [
                [150, 146, 140],
                [136, 132, 128],
                [158, 152, 144],
              ],
          seed: 111 + v,
        }),
      ),
  },
  'wall-wood-plank': {
    category: 'wall',
    tags: ['wall', 'wood', 'planks', 'wall-style-wood'],
    biomes: ['any'],
    draw: (v) =>
      tile(
        planks({
          count: 5,
          vertical: true,
          palette: v ? woodPal(0.7) : woodPal(0.9),
          seed: 121 + v,
        }),
      ),
  },
  'wall-plaster': {
    category: 'wall',
    tags: ['wall', 'plaster', 'wall-style-plaster'],
    biomes: ['any'],
    draw: (v) =>
      tile(
        speckle({
          base: v ? [206, 196, 176] : [224, 216, 196],
          seed: 131 + v,
          contrast: 0.09,
          scale: 8,
        }),
      ),
  },
  'wall-cave-rock': {
    category: 'wall',
    tags: ['wall', 'rock', 'cave', 'wall-style-cave'],
    biomes: ['hills-mountains', 'any'],
    draw: (v) =>
      tile(
        speckle({
          base: v ? [86, 78, 72] : [74, 70, 68],
          seed: 141 + v,
          contrast: 0.32,
          scale: 7,
          fineScale: 40,
        }),
      ),
  },
};

// ---------- objects and nature ----------
const woodParts = (img, sdf, v, seed, extra) => paint(img, sdf, wood(v), { seed, ...extra });
const OBJECTS = {};
const def = (name, o) => (OBJECTS[name] = { category: 'object', biomes: ['any'], ...o });
const DARK = [40, 24, 10];

def('table-rect', {
  w: 2,
  h: 1,
  tags: ['table', 'tavern', 'hall', 'kitchen', 'dining'],
  draw(i, v, sd) {
    woodParts(i, box(140, 70, 124, 52, 9), v, sd);
    for (const x of [98, 182]) tint(i, line(x, 22, x, 118, 2), DARK, 0.35);
  },
});
def('table-round', {
  w: 1,
  h: 1,
  tags: ['table', 'tavern', 'hall', 'round'],
  draw(i, v, sd) {
    woodParts(i, circle(70, 70, 56), v, sd);
    tint(i, ring(70, 70, 38, 2.5), DARK, 0.35);
  },
});
def('table-long', {
  w: 3,
  h: 1,
  tags: ['table', 'hall', 'tavern', 'long', 'banquet'],
  draw(i, v, sd) {
    woodParts(i, box(210, 70, 196, 46, 8), v, sd);
    for (const x of [140, 280]) tint(i, line(x, 28, x, 112, 2), DARK, 0.35);
  },
});
def('chair', {
  w: 1,
  h: 1,
  tags: ['chair', 'seat', 'tavern', 'bedroom', 'hall', 'kitchen'],
  draw(i, v, sd) {
    woodParts(i, box(70, 76, 36, 34, 8), v, sd);
    paint(i, box(70, 30, 40, 9, 4), mul(wood(v), 0.8), { seed: sd + 1 });
  },
});
def('stool', {
  w: 1,
  h: 1,
  tags: ['stool', 'chair', 'seat', 'tavern', 'smithy', 'kitchen'],
  draw(i, v, sd) {
    woodParts(i, circle(70, 70, 36), v, sd);
    tint(i, ring(70, 70, 22, 2), DARK, 0.3);
  },
});
def('bench', {
  w: 2,
  h: 1,
  tags: ['bench', 'chair', 'seat', 'tavern', 'hall', 'temple'],
  draw(i, v, sd) {
    woodParts(i, box(140, 70, 124, 28, 6), v, sd);
    tint(i, line(30, 70, 250, 70, 2), DARK, 0.3);
  },
});
const bed = (w, pillows) => (i, v, sd) => {
  const W = w * S;
  const H = 2 * S;
  woodParts(i, box(W / 2, H / 2, W / 2 - 8, H / 2 - 8, 8), v, sd);
  paint(i, box(W / 2, H / 2 + 8, W / 2 - 20, H / 2 - 22, 6), [226, 220, 206], {
    seed: sd + 1,
    shadow: false,
  });
  paint(i, box(W / 2, H / 2 + 52, W / 2 - 20, H / 2 - 66, 6), CLOTHS[v], {
    seed: sd + 2,
    shadow: false,
  });
  for (let k = 0; k < pillows; k++) {
    const x = pillows === 1 ? W / 2 : W / 2 + (k ? 1 : -1) * (W / 4 - 4);
    paint(i, box(x, 52, W / (pillows === 1 ? 4 : 5) + 4, 18, 9), [240, 236, 224], {
      seed: sd + 3 + k,
      shadow: false,
    });
  }
};
def('bed-single', { w: 1, h: 2, tags: ['bed', 'bedroom', 'sleeping'], draw: bed(1, 1) });
def('bed-double', { w: 2, h: 2, tags: ['bed', 'bedroom', 'sleeping', 'double'], draw: bed(2, 2) });
def('bar-counter', {
  w: 3,
  h: 1,
  tags: ['bar', 'counter', 'tavern'],
  draw(i, v, sd) {
    paint(i, box(210, 70, 198, 50, 8), mul(wood(v), 0.8), { seed: sd });
    paint(i, box(210, 66, 190, 36, 5), wood(v), { seed: sd + 1, shadow: false });
    for (let k = 0; k < 4; k++)
      paint(i, circle(70 + k * 90, 62, 11), [170, 172, 178], { seed: sd + k, shadow: false });
  },
});
def('counter', {
  w: 2,
  h: 1,
  tags: ['counter', 'kitchen', 'tavern', 'shop'],
  draw(i, v, sd) {
    paint(i, box(140, 70, 126, 46, 6), STONES[v], { seed: sd });
    paint(i, box(140, 66, 118, 34, 4), wood(v), { seed: sd + 1, shadow: false });
  },
});
def('shelf', {
  w: 2,
  h: 1,
  tags: ['shelf', 'storage', 'kitchen', 'smithy', 'tavern'],
  draw(i, v, sd) {
    woodParts(i, box(140, 70, 126, 30, 4), v, sd);
    const r = mulberry(sd);
    for (let k = 0; k < 7; k++) {
      const c = [CLOTHS[0], CLOTHS[1], [200, 170, 80], [90, 120, 80]][Math.floor(r() * 4)];
      paint(i, box(46 + k * 31, 70 + (r() - 0.5) * 8, 10 + r() * 6, 14 + r() * 6, 3), c, {
        seed: sd + k,
        shadow: false,
      });
    }
  },
});
def('bookshelf', {
  w: 2,
  h: 1,
  tags: ['shelf', 'bookshelf', 'hall', 'bedroom', 'temple', 'study'],
  draw(i, v, sd) {
    woodParts(i, box(140, 70, 126, 32, 4), v, sd);
    const r = mulberry(sd + 3);
    for (let k = 0; k < 18; k++)
      paint(
        i,
        box(34 + k * 12.5, 70, 5, 22, 1),
        k % 2 ? mixc([60, 90, 60], [150, 120, 60], r()) : mixc([120, 40, 40], [50, 80, 130], r()),
        { seed: sd + k, shadow: false, grain: 0.05 },
      );
  },
});
def('barrel', {
  w: 1,
  h: 1,
  tags: ['barrel', 'storage', 'tavern', 'kitchen'],
  draw(i, v, sd) {
    woodParts(i, circle(70, 70, 54), v, sd);
    for (const r of [38, 22]) tint(i, ring(70, 70, r, 3), IRON, 0.7);
    for (let a = 0; a < 4; a++) {
      const dx = Math.cos(a * 0.785) * 52;
      const dy = Math.sin(a * 0.785) * 52;
      tint(i, line(70 + dx, 70 + dy, 70 - dx, 70 - dy, 1.5), DARK, 0.3);
    }
  },
});
def('crate', {
  w: 1,
  h: 1,
  tags: ['crate', 'storage', 'smithy', 'cargo'],
  draw(i, v, sd) {
    woodParts(i, box(70, 70, 54, 54, 4), v, sd);
    paint(i, box(70, 70, 40, 40, 2), mul(wood(v), 0.9), {
      seed: sd + 1,
      shadow: false,
      shade: 0.1,
    });
    tint(i, line(34, 34, 106, 106, 5), mul(wood(v), 0.6), 0.9);
    tint(i, line(106, 34, 34, 106, 5), mul(wood(v), 0.6), 0.9);
  },
});
def('sack', {
  w: 1,
  h: 1,
  tags: ['sack', 'storage', 'kitchen', 'grain'],
  draw(i, v, sd) {
    paint(i, ell(70, 72, 46, 40), v ? [196, 176, 130] : [184, 156, 106], { seed: sd });
    paint(i, circle(70, 38, 12), [150, 120, 80], { seed: sd + 1, shadow: false });
  },
});
def('chest', {
  w: 1,
  h: 1,
  tags: ['chest', 'storage', 'bedroom', 'treasure'],
  draw(i, v, sd) {
    woodParts(i, box(70, 70, 56, 40, 6), v, sd);
    tint(i, box(70, 70, 8, 40), IRON, 0.85);
    paint(i, circle(70, 70, 9), [214, 176, 70], { seed: sd, shadow: false });
  },
});
def('hearth', {
  w: 2,
  h: 1,
  tags: ['hearth', 'fireplace', 'tavern', 'kitchen', 'hall', 'bedroom'],
  draw(i, v, sd) {
    paint(i, box(140, 70, 126, 56, 5), STONES[v], { seed: sd });
    paint(i, box(140, 76, 88, 34, 3), [30, 24, 22], { seed: sd + 1, shadow: false });
    fill(i, circle(140, 80, 30), [226, 96, 24], 0.95, 3);
    fill(i, circle(140, 76, 20), [250, 170, 40], 0.95, 3);
    fill(i, circle(140, 74, 9), [255, 236, 130], 0.95, 3);
    tint(i, line(110, 96, 170, 90, 7), [80, 52, 30], 0.9);
  },
});
def('stove', {
  w: 2,
  h: 1,
  tags: ['stove', 'kitchen'],
  draw(i, v, sd) {
    paint(i, box(140, 70, 124, 52, 6), IRON, { seed: sd });
    [90, 140, 190].forEach((x, k) => {
      tint(i, ring(x, 70, 20, 4), [20, 20, 22], 0.9);
      if (k === v) fill(i, circle(x, 70, 14), [230, 100, 40], 0.9, 3);
    });
  },
});
def('cauldron', {
  w: 1,
  h: 1,
  tags: ['cauldron', 'kitchen', 'witch'],
  draw(i, v, sd) {
    paint(i, circle(70, 70, 52), IRON, { seed: sd });
    fill(i, circle(70, 70, 36), v ? [120, 80, 170] : [90, 170, 70], 1, 2);
    for (const [x, y, r] of [
      [58, 60, 7],
      [82, 74, 5],
      [70, 84, 4],
    ])
      fill(i, circle(x, y, r), [200, 240, 190], 0.6, 1);
  },
});
def('altar', {
  w: 2,
  h: 1,
  tags: ['altar', 'temple', 'holy'],
  draw(i, v, sd) {
    paint(i, box(140, 76, 120, 46, 4), STONES[v], { seed: sd });
    paint(i, box(140, 76, 112, 20, 2), CLOTHS[v], { seed: sd + 1, shadow: false });
    for (const x of [48, 232]) {
      fill(i, circle(x, 36, 14), [255, 220, 120], 0.45, 6);
      paint(i, circle(x, 36, 6), [240, 232, 210], { seed: sd, shadow: false });
    }
    paint(i, circle(140, 70, 9), [214, 176, 70], { seed: sd + 2, shadow: false });
  },
});
def('pillar', {
  w: 1,
  h: 1,
  tags: ['pillar', 'temple', 'hall'],
  draw(i, v, sd) {
    paint(i, circle(70, 70, 46), STONES[v], { seed: sd });
    paint(i, circle(70, 70, 32), mul(STONES[v], 1.1), { seed: sd + 1, shadow: false, shade: 0.12 });
  },
});
def('brazier', {
  w: 1,
  h: 1,
  tags: ['brazier', 'temple', 'hall', 'light'],
  draw(i, v, sd) {
    paint(i, circle(70, 70, 44), IRON, { seed: sd });
    fill(i, circle(70, 70, 56), [255, 150, 40], 0.18, 8);
    fill(i, circle(70, 70, 30), [230, 100, 30], 0.95, 3);
    fill(i, circle(70, 68, 16), [255, 220, 110], 0.95, 3);
  },
});
def('anvil', {
  w: 1,
  h: 1,
  tags: ['anvil', 'smithy', 'metal'],
  draw(i, v, sd) {
    paint(i, box(66, 70, 40, 24, 5), IRON, { seed: sd });
    paint(i, ell(112, 70, 24, 11), mul(IRON, 1.1), { seed: sd + 1, shadow: false });
    paint(i, box(66, 70, 22, 34, 4), mul(IRON, 0.85), { seed: sd + 2, shadow: false });
  },
});
def('forge', {
  w: 2,
  h: 1,
  tags: ['forge', 'smithy', 'fire'],
  draw(i, v, sd) {
    paint(i, box(140, 70, 126, 56, 5), STONES[v], { seed: sd });
    fill(i, box(140, 76, 78, 30, 3), [36, 26, 22], 1, 1);
    fill(i, box(140, 76, 66, 22, 3), [214, 84, 24], 0.95, 4);
    fill(i, box(140, 76, 36, 11, 3), [255, 200, 80], 0.95, 4);
  },
});
def('weapon-rack', {
  w: 2,
  h: 1,
  tags: ['weapon-rack', 'smithy', 'hall', 'armory'],
  draw(i, v, sd) {
    woodParts(i, box(140, 70, 124, 16, 3), v, sd);
    for (let k = 0; k < 6; k++)
      paint(i, box(46 + k * 38, 70, 4, 40, 1), [190, 194, 204], {
        seed: sd + k,
        shadow: false,
        grain: 0.04,
      });
  },
});
def('workbench', {
  w: 2,
  h: 1,
  tags: ['workbench', 'smithy', 'storage', 'table'],
  draw(i, v, sd) {
    woodParts(i, box(140, 70, 124, 48, 5), v, sd);
    paint(i, box(86, 66, 30, 8, 2, 0.3), IRON, { seed: sd + 1, shadow: false });
    paint(i, circle(180, 74, 14), [150, 150, 156], { seed: sd + 2, shadow: false });
  },
});
def('stairs', {
  w: 1,
  h: 2,
  tags: ['stairs', 'stair', 'steps'],
  draw(i, v, sd) {
    paint(i, box(70, 140, 62, 132, 4), STONES[v], { seed: sd });
    for (let k = 0; k < 7; k++) tint(i, box(70, 36 + k * 34, 52, 2.5), mul(STONES[v], 0.55), 0.9);
    fill(i, box(70, 140, 4, 120, 2), mul(STONES[v], 1.25), 0.35, 1);
  },
});
def('rug', {
  w: 2,
  h: 3,
  category: 'decoration',
  tags: ['rug', 'carpet', 'bedroom', 'hall', 'tavern'],
  draw(i, v, sd) {
    const [W, H] = [2 * S, 3 * S];
    paint(i, box(W / 2, H / 2, W / 2 - 10, H / 2 - 10, 8), CLOTHS[v], {
      seed: sd,
      shadow: false,
      shade: 0.08,
    });
    fill(i, box(W / 2, H / 2, W / 2 - 28, H / 2 - 28, 4), mul(CLOTHS[v], 0.7), 1, 1);
    const edge = box(W / 2, H / 2, W / 2 - 22, H / 2 - 22, 3);
    tint(i, (x, y) => Math.abs(edge(x, y)) - 2, [214, 176, 70], 0.95);
    fill(i, box(W / 2, H / 2, 46, 46, 3, Math.PI / 4), [214, 176, 70], 0.9, 1);
    fill(i, box(W / 2, H / 2, 26, 26, 2, Math.PI / 4), mul(CLOTHS[v], 0.85), 1, 1);
  },
});

const nature = (name, o) => (OBJECTS[name] = { category: 'nature', cultures: ['generic'], ...o });
function canopy(i, cx, cy, R0, greens, sd, n = 7) {
  const r = mulberry(sd);
  paint(i, circle(cx, cy, R0), mul(greens, 0.8), { seed: sd });
  for (let k = 0; k < n; k++) {
    const a = r() * 6.283;
    const d = R0 * 0.45 * r();
    const rr = R0 * (0.35 + r() * 0.2);
    fill(
      i,
      circle(cx + Math.cos(a) * d, cy + Math.sin(a) * d, rr),
      mul(greens, 0.85 + r() * 0.3),
      1,
      1.5,
    );
  }
  fill(i, circle(cx - R0 * 0.25, cy - R0 * 0.25, R0 * 0.3), mul(greens, 1.3), 0.5, 5);
}
const spokes = (i, cx, cy, len, color, alpha) => {
  for (let a = 0; a < 8; a++)
    tint(
      i,
      line(cx, cy, cx + Math.cos(a * 0.785) * len, cy + Math.sin(a * 0.785) * len, 6),
      color,
      alpha,
    );
};
nature('tree-oak', {
  w: 3,
  h: 3,
  tags: ['tree', 'oak', 'forest'],
  biomes: ['temperate-forest', 'grassland'],
  draw: (i, v, sd) => canopy(i, 210, 210, 190, GREENS[v], sd, 10),
});
nature('tree-pine', {
  w: 2,
  h: 2,
  tags: ['tree', 'pine', 'forest', 'conifer'],
  biomes: ['temperate-forest', 'hills-mountains'],
  draw(i, v, sd) {
    canopy(i, 140, 140, 124, v ? [40, 92, 62] : [34, 82, 54], sd, 4);
    spokes(i, 140, 140, 100, [20, 56, 36], 0.6);
  },
});
nature('tree-pine-snow', {
  w: 2,
  h: 2,
  tags: ['tree', 'pine', 'snow', 'conifer'],
  biomes: ['tundra-snow'],
  draw(i, v, sd) {
    canopy(i, 140, 140, 124, v ? [196, 214, 214] : [214, 228, 228], sd, 4);
    spokes(i, 140, 140, 100, [60, 96, 80], 0.5);
  },
});
nature('tree-palm', {
  w: 3,
  h: 3,
  tags: ['tree', 'palm', 'tropical'],
  biomes: ['jungle', 'coast-sea'],
  draw(i, v, sd) {
    for (let a = 0; a < 9; a++) {
      const ang = (a / 9) * 6.283 + v * 0.2;
      paint(
        i,
        ell(210 + Math.cos(ang) * 80, 210 + Math.sin(ang) * 80, 96, 22, ang),
        v ? [60, 130, 60] : [46, 110, 52],
        { seed: sd + a, shadow: a === 0 },
      );
    }
    paint(i, circle(210, 210, 22), [120, 84, 52], { seed: sd });
  },
});
nature('bush', {
  w: 1,
  h: 1,
  tags: ['bush', 'shrub'],
  biomes: ['grassland', 'temperate-forest', 'hills-mountains'],
  draw: (i, v, sd) => canopy(i, 70, 70, 54, GREENS[v], sd, 5),
});
nature('flowers', {
  w: 1,
  h: 1,
  tags: ['flowers', 'meadow'],
  biomes: ['grassland', 'temperate-forest'],
  draw(i, v, sd) {
    canopy(i, 70, 70, 50, GREENS[v], sd, 4);
    const r = mulberry(sd);
    const cols = [
      [240, 220, 90],
      [230, 110, 150],
      [240, 240, 240],
    ];
    for (let k = 0; k < 9; k++) fill(i, circle(40 + r() * 60, 40 + r() * 60, 5), cols[k % 3], 1, 1);
  },
});
nature('rock', {
  w: 1,
  h: 1,
  tags: ['rock', 'stone'],
  biomes: ['hills-mountains', 'grassland', 'temperate-forest', 'desert'],
  draw(i, v, sd) {
    paint(i, ell(70, 72, 50, 40, 0.3), STONES[v], { seed: sd });
    paint(i, ell(54, 56, 22, 16, 0.5), mul(STONES[v], 1.12), { seed: sd + 1, shadow: false });
  },
});
nature('boulder', {
  w: 2,
  h: 2,
  tags: ['rock', 'boulder', 'stone'],
  biomes: ['hills-mountains', 'desert'],
  draw(i, v, sd) {
    paint(i, ell(140, 146, 112, 96, 0.2), STONES[v], { seed: sd });
    paint(i, ell(104, 108, 50, 38, 0.5), mul(STONES[v], 1.12), { seed: sd + 1, shadow: false });
    paint(i, ell(180, 170, 36, 26, 0.1), mul(STONES[v], 0.9), { seed: sd + 2, shadow: false });
  },
});
nature('stump', {
  w: 1,
  h: 1,
  tags: ['stump', 'wood'],
  biomes: ['temperate-forest'],
  draw(i, v, sd) {
    paint(i, circle(70, 70, 44), wood(v), { seed: sd });
    for (const r of [30, 18, 8]) tint(i, ring(70, 70, r, 2), [60, 36, 18], 0.5);
  },
});
nature('log', {
  w: 2,
  h: 1,
  tags: ['log', 'wood', 'fallen'],
  biomes: ['temperate-forest', 'swamp'],
  draw(i, v, sd) {
    paint(i, box(140, 70, 118, 30, 14, 0.06), mul(wood(v), 0.85), { seed: sd });
    paint(i, ell(36, 66, 16, 28, 0.06), wood(v), { seed: sd + 1, shadow: false });
    tint(i, ring(36, 66, 9, 2), [60, 36, 18], 0.5);
  },
});
nature('cactus', {
  w: 1,
  h: 1,
  tags: ['cactus', 'plant'],
  biomes: ['desert'],
  draw(i, v, sd) {
    paint(i, circle(70, 70, 40), v ? [84, 132, 84] : [70, 126, 76], { seed: sd });
    spokes(i, 70, 70, 38, [30, 70, 40], 0.6);
    fill(i, circle(70, 70, 7), [240, 130, 170], 1, 1);
  },
});
nature('reeds', {
  w: 1,
  h: 1,
  tags: ['reeds', 'plant', 'water'],
  biomes: ['swamp', 'coast-sea'],
  draw(i, v, sd) {
    const r = mulberry(sd);
    for (let k = 0; k < 12; k++) {
      const a = r() * 6.283;
      paint(
        i,
        ell(70 + Math.cos(a) * 24, 70 + Math.sin(a) * 24, 40, 5, a),
        mixc([90, 120, 50], [140, 150, 70], r()),
        { seed: sd + k, shadow: k === 0 },
      );
    }
  },
});
nature('dead-tree', {
  w: 2,
  h: 2,
  tags: ['tree', 'dead', 'dry'],
  biomes: ['swamp', 'desert', 'tundra-snow'],
  draw(i, v, sd) {
    const r = mulberry(sd);
    paint(i, circle(140, 140, 14), mul(wood(v), 0.6), { seed: sd });
    for (let a = 0; a < 7; a++) {
      const ang = (a / 7) * 6.283 + r() * 0.4;
      const len = 70 + r() * 40;
      tint(
        i,
        line(140, 140, 140 + Math.cos(ang) * len, 140 + Math.sin(ang) * len, 8 - (a % 3)),
        mul(wood(v), 0.6),
        1,
      );
    }
  },
});
nature('fern', {
  w: 1,
  h: 1,
  tags: ['fern', 'plant'],
  biomes: ['jungle', 'temperate-forest'],
  draw(i, v, sd) {
    for (let a = 0; a < 9; a++) {
      const ang = (a / 9) * 6.283;
      paint(
        i,
        ell(70 + Math.cos(ang) * 28, 70 + Math.sin(ang) * 28, 38, 9, ang),
        v ? [60, 140, 70] : [40, 118, 56],
        { seed: sd + a, shadow: a === 0 },
      );
    }
  },
});
nature('obsidian-rock', {
  w: 1,
  h: 1,
  tags: ['rock', 'obsidian', 'volcanic'],
  biomes: ['volcanic'],
  draw(i, v, sd) {
    paint(i, ell(70, 72, 48, 40, 0.4), [34, 30, 40], { seed: sd });
    fill(i, ell(54, 56, 18, 8, 0.7), [120, 110, 150], 0.5, 3);
    tint(i, line(80, 90, 100, 70, 3), v ? [230, 90, 30] : [200, 70, 24], 0.9);
  },
});
nature('driftwood', {
  w: 2,
  h: 1,
  tags: ['driftwood', 'wood'],
  biomes: ['coast-sea'],
  draw(i, v, sd) {
    paint(i, box(140, 76, 110, 12, 6, -0.12), [176, 160, 132], { seed: sd });
    paint(i, box(120, 52, 60, 8, 4, 0.3), [160, 144, 116], { seed: sd + 1, shadow: false });
  },
});

// ---------- village pieces (roofs, well, fence, path, field, water) ----------
TILES['floor-path'] = {
  tags: ['path', 'dirt', 'outdoor'],
  biomes: ['any'],
  draw: (v) =>
    tile(
      pebbles(
        speckle({ base: v ? [150, 124, 92] : [164, 138, 100], seed: 81 + v, contrast: 0.14 }),
        83 + v,
        [190, 176, 156],
      ),
    ),
};
TILES['floor-field'] = {
  tags: ['field', 'farmland', 'outdoor'],
  biomes: ['any'],
  draw: (v) =>
    tile((x, y) => {
      const furrow = 0.5 + 0.5 * Math.sin((x / S) * Math.PI * 2 * 6);
      const base = v ? [150, 128, 64] : [168, 144, 72];
      return mul(base, 0.82 + 0.3 * furrow + 0.04 * Math.sin(y * 0.9 + x * 0.2));
    }),
};
TILES['floor-water'] = {
  tags: ['water', 'river'],
  biomes: ['any'],
  draw: (v) =>
    tile((x, y) => {
      const wave = Math.sin(((x + 2 * y) / S) * Math.PI * 2 * 2) * 0.5 + 0.5;
      return mul(v ? [58, 108, 150] : [66, 120, 166], 0.88 + 0.2 * wave);
    }),
};
const roof = (name, base, ridge) =>
  def(name, {
    w: 4,
    h: 3,
    tags: ['roof', 'village', name.replace('roof-', '')],
    draw(i, v, sd) {
      const [W, H] = [4 * S, 3 * S];
      const c = v ? mul(base, 0.88) : base;
      paint(i, box(W / 2, H / 2, W / 2 - 8, H / 2 - 8, 6), c, { seed: sd, shade: 0.3 });
      fill(i, box(W / 2, H / 2, W / 2 - 14, 5, 2), mul(ridge, v ? 0.9 : 1), 1, 1.5);
      for (let k = 1; k < 5; k++) {
        const dy = k * 24;
        tint(i, box(W / 2, H / 2 - dy - 10, W / 2 - 22, 1.5), mul(c, 0.6), 0.55);
        tint(i, box(W / 2, H / 2 + dy + 10, W / 2 - 22, 1.5), mul(c, 0.6), 0.55);
      }
    },
  });
roof('roof-thatch', [190, 158, 84], [140, 112, 56]);
roof('roof-tile', [176, 82, 58], [120, 52, 38]);
def('well', {
  w: 1,
  h: 1,
  tags: ['well', 'village', 'water'],
  draw(i, v, sd) {
    paint(i, circle(70, 70, 46), STONES[v], { seed: sd });
    fill(i, circle(70, 70, 28), [30, 56, 84], 1, 1.5);
    fill(i, circle(62, 62, 9), [120, 160, 200], 0.4, 3);
    paint(i, box(70, 70, 56, 5, 2), wood(v), { seed: sd + 1, shadow: false });
  },
});
def('fence', {
  w: 1,
  h: 0.3,
  tags: ['fence', 'village', 'wood'],
  draw(i, v, sd) {
    const [W, H] = [S, 0.3 * S];
    paint(i, box(W / 2, H / 2, W / 2, 5, 2), wood(v), { seed: sd });
    for (const x of [14, 70, 126])
      paint(i, box(x, H / 2, 7, 12, 2), mul(wood(v), 0.8), { seed: sd + x, shadow: false });
  },
});

def('trap-plate', {
  w: 1,
  h: 1,
  tags: ['trap', 'dungeon', 'floor'],
  draw(i, v, sd) {
    paint(i, box(70, 70, 46, 46, 3), STONES[v], { seed: sd, shadow: false });
    fill(i, box(70, 70, 34, 34, 2), [96, 88, 80], 1, 1.5);
    for (const [x, y] of [
      [54, 54],
      [86, 54],
      [54, 86],
      [86, 86],
    ])
      fill(i, circle(x, y, 4), [40, 34, 30], 0.9, 1);
    fill(i, circle(70, 70, 10), [150, 40, 36], 0.8, 2);
  },
});

// ---------- build ----------
mkdirSync(outDir, { recursive: true });
const AUTHOR = 'Map Creator project';
const SOURCE =
  'self-made CC0 placeholder art (generated by scripts/make-battlemap-set.mjs); stands in for painterly 2-Minute Tabletop art';
const assets = [];
const write = (file, img) => writeFileSync(join(outDir, file), encodePng(img));
const seedOf = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const entry = (name, o, category) => ({
  id: `painterly-placeholder/${name}`,
  file: `${name}.png`,
  category,
  tags: o.tags,
  biomes: o.biomes,
  cultures: o.cultures ?? ['generic'],
  footprint: [o.w ?? 1, o.h ?? 1],
  pxPerCell: S,
  variants: [`${name}-alt.png`],
  license: 'CC0-1.0',
  author: AUTHOR,
  source: SOURCE,
});

for (const [name, t] of Object.entries(TILES)) {
  write(`${name}.png`, t.draw(0));
  write(`${name}-alt.png`, t.draw(1));
  assets.push(entry(name, t, t.category ?? 'floor'));
}
for (const [name, o] of Object.entries(OBJECTS)) {
  for (const v of [0, 1]) {
    const img = new Img(o.w * S, o.h * S);
    o.draw(img, v, seedOf(name) + v * 101);
    write(v ? `${name}-alt.png` : `${name}.png`, img);
  }
  assets.push(entry(name, o, o.category));
}
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify({ assets }, null, 2) + '\n');
writeFileSync(
  join(outDir, 'LICENSE.txt'),
  `Painterly placeholder battlemap set

Self-made top-down placeholder art, generated by scripts/make-battlemap-set.mjs in the Map Creator
project. It stands in for the painterly 2-Minute Tabletop art (pack "2mt-core", not yet supplied)
and for CC BY gap-filler packs that could not be fetched automatically.

Dedicated to the public domain under CC0 1.0 Universal:
https://creativecommons.org/publicdomain/zero/1.0/
No attribution is required.
`,
);
console.log(`make-battlemap-set: ${assets.length} entries in ${outDir}`);
