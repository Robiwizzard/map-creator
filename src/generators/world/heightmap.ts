// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// src/model/physical/heightmap-generator.ts (Hill, Pit, Range, Trough, Strait, Add/Multiply, Smooth,
// Mask, Invert) and getNumberInRange from src/utils/probability-utils.ts,
// commit 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: pure function over a WorldGrid; the seeded Rng replaces Math.random; no DOM, no image
// import, no globals. A guard stops the strait walk from looping forever.
import { createRng, type Rng } from '../rng';
import { HEIGHTMAP_TEMPLATES, type HeightmapTemplateId } from './heightmapTemplates';
import { findSlot } from './lattice';
import { SEA_LEVEL, type WorldData, type WorldGrid } from './types';

const lim = (v: number): number => Math.min(Math.max(v, 0), 100);

const BLOB_POWER: Record<number, number> = {
  1000: 0.93,
  2000: 0.95,
  5000: 0.97,
  10000: 0.98,
  20000: 0.99,
  30000: 0.991,
  40000: 0.993,
  50000: 0.994,
  60000: 0.995,
  70000: 0.9955,
  80000: 0.996,
  90000: 0.9964,
  100000: 0.9973,
};
const LINE_POWER: Record<number, number> = {
  1000: 0.75,
  2000: 0.77,
  5000: 0.79,
  10000: 0.81,
  20000: 0.82,
  30000: 0.83,
  40000: 0.84,
  50000: 0.86,
  60000: 0.87,
  70000: 0.88,
  80000: 0.91,
  90000: 0.92,
  100000: 0.93,
};

type Tool =
  | 'Hill'
  | 'Pit'
  | 'Range'
  | 'Trough'
  | 'Strait'
  | 'Mask'
  | 'Invert'
  | 'Add'
  | 'Multiply'
  | 'Smooth';

/** Build the per-cell heights (0-100, sea level 20) from a named template. Deterministic per seed. */
export function generateHeightmap(
  grid: WorldGrid,
  template: HeightmapTemplateId,
  seed: string,
): Uint8Array {
  const script = HEIGHTMAP_TEMPLATES[template];
  if (!script) throw new Error(`Unknown heightmap template: ${String(template)}`);
  const rng = createRng(`${seed}/heightmap/${template}`);
  const gen = new HeightmapRun(grid, rng);
  for (const step of script.split('\n')) {
    const el = step.trim().split(' ');
    if (el.length < 2) throw new Error(`Heightmap template ${template}: bad step "${step}"`);
    gen.addStep(el[0] as Tool, el[1], el[2], el[3], el[4]);
  }
  return gen.heights;
}

/** Grid and heightmap in one call. */
export function generateWorldData(
  grid: WorldGrid,
  template: HeightmapTemplateId,
  seed: string,
): WorldData {
  return { grid, heights: generateHeightmap(grid, template, seed) };
}

/** Fraction of cells at or above sea level. */
export function landFraction(heights: Uint8Array): number {
  let land = 0;
  for (const h of heights) if (h >= SEA_LEVEL) land++;
  return land / heights.length;
}

class HeightmapRun {
  heights: Uint8Array;
  private readonly blobPower: number;
  private readonly linePower: number;

  constructor(
    private readonly grid: WorldGrid,
    private readonly rng: Rng,
  ) {
    this.heights = new Uint8Array(grid.points.length);
    this.blobPower = BLOB_POWER[grid.cellsDesired] ?? 0.98;
    this.linePower = LINE_POWER[grid.cellsDesired] ?? 0.81;
  }

  private P(p: number): boolean {
    if (p >= 1) return true;
    if (p <= 0) return false;
    return this.rng.next() < p;
  }

  /** "1-3", "2" or "0.5" to a number (fractions roll against chance). */
  private numberInRange(r: string): number {
    if (typeof r !== 'string') return 0;
    if (!Number.isNaN(+r)) return ~~r + +this.P(+r - ~~r);
    const sign = r[0] === '-' ? -1 : 1;
    if (Number.isNaN(+r[0])) r = r.slice(1);
    const range = r.includes('-') ? r.split('-') : null;
    if (!range) return 0;
    const count = this.rng.int(parseFloat(range[0]) * sign, +parseFloat(range[1]));
    if (Number.isNaN(count) || count < 0) return 0;
    return count;
  }

  /** "20-80" (percent of `length`) to a random coordinate. */
  private pointInRange(range: string, length: number): number {
    const min = parseInt(range.split('-')[0], 10) / 100 || 0;
    const max = parseInt(range.split('-')[1], 10) / 100 || min;
    return this.rng.int(min * length, max * length);
  }

  private get width(): number {
    return this.grid.width;
  }
  private get height(): number {
    return this.grid.height;
  }

  addHill(count: string, height: string, rangeX: string, rangeY: string): void {
    const { grid, rng } = this;
    const n = this.numberInRange(count);
    for (let k = 0; k < n; k++) {
      const change = new Uint8Array(this.heights.length);
      let limit = 0;
      let start: number;
      const h = lim(this.numberInRange(height));
      do {
        const x = this.pointInRange(rangeX, this.width);
        const y = this.pointInRange(rangeY, this.height);
        start = findSlot(x, y, grid);
        limit++;
      } while (this.heights[start] + h > 90 && limit < 50);
      change[start] = h;
      const queue = [start];
      for (let qi = 0; qi < queue.length; qi++) {
        const q = queue[qi];
        for (const c of grid.cells.c[q]) {
          if (change[c]) continue;
          change[c] = change[q] ** this.blobPower * (rng.next() * 0.2 + 0.9);
          if (change[c] > 1) queue.push(c);
        }
      }
      this.heights = this.heights.map((v, i) => lim(v + change[i]));
    }
  }

  addPit(count: string, height: string, rangeX: string, rangeY: string): void {
    const { grid, rng } = this;
    const n = this.numberInRange(count);
    for (let k = 0; k < n; k++) {
      const used = new Uint8Array(this.heights.length);
      let limit = 0;
      let start: number;
      let h = lim(this.numberInRange(height));
      do {
        const x = this.pointInRange(rangeX, this.width);
        const y = this.pointInRange(rangeY, this.height);
        start = findSlot(x, y, grid);
        limit++;
      } while (this.heights[start] < 20 && limit < 50);

      const queue = [start];
      for (let qi = 0; qi < queue.length; qi++) {
        const q = queue[qi];
        h = h ** this.blobPower * (rng.next() * 0.2 + 0.9);
        if (h < 1) break;
        for (const c of grid.cells.c[q]) {
          if (used[c]) continue;
          this.heights[c] = lim(this.heights[c] - h * (rng.next() * 0.2 + 0.9));
          used[c] = 1;
          queue.push(c);
        }
      }
    }
  }

  /** Main ridge from `cur` to `end`, greedy toward `end` with some random shortcuts. */
  private ridge(cur: number, end: number, used: Uint8Array, randomness: number): number[] {
    const { grid, rng } = this;
    const range = [cur];
    const p = grid.points;
    used[cur] = 1;
    while (cur !== end) {
      let min = Infinity;
      for (const e of grid.cells.c[cur]) {
        if (used[e]) continue;
        let diff = (p[end][0] - p[e][0]) ** 2 + (p[end][1] - p[e][1]) ** 2;
        if (rng.next() > 1 - randomness) diff = diff / 2;
        if (diff < min) {
          min = diff;
          cur = e;
        }
      }
      if (min === Infinity) return range;
      range.push(cur);
      used[cur] = 1;
    }
    return range;
  }

  /** Raise (sign +1) or lower (sign -1) the ridge and the cells around it, then add prominences. */
  private applyLine(range: number[], used: Uint8Array, h: number, sign: 1 | -1): void {
    const { grid, rng } = this;
    let queue = range.slice();
    let rings = 0;
    while (queue.length) {
      const frontier = queue;
      queue = [];
      rings++;
      for (const i of frontier) {
        this.heights[i] = lim(this.heights[i] + sign * h * (rng.next() * 0.3 + 0.85));
      }
      h = h ** this.linePower - 1;
      if (h < 2) break;
      for (const f of frontier) {
        for (const i of grid.cells.c[f]) {
          if (!used[i]) {
            queue.push(i);
            used[i] = 1;
          }
        }
      }
    }
    // prominences: walk downhill from every sixth ridge cell
    range.forEach((start, d) => {
      if (d % 6 !== 0) return;
      let cur = start;
      for (let l = 0; l < rings; l++) {
        const neighbours = grid.cells.c[cur];
        let best = -1;
        for (let k = 0; k < neighbours.length; k++) {
          if (best < 0 || this.heights[neighbours[k]] < this.heights[neighbours[best]]) best = k;
        }
        if (best < 0) continue;
        const min = neighbours[best];
        this.heights[min] = (this.heights[cur] * 2 + this.heights[min]) / 3;
        cur = min;
      }
    });
  }

  addRange(count: string, height: string, rangeX: string, rangeY: string): void {
    const { grid, rng } = this;
    const n = this.numberInRange(count);
    for (let k = 0; k < n; k++) {
      const used = new Uint8Array(this.heights.length);
      const h = lim(this.numberInRange(height));
      const startX = this.pointInRange(rangeX, this.width);
      const startY = this.pointInRange(rangeY, this.height);
      let limit = 0;
      let endX: number;
      let endY: number;
      let dist: number;
      do {
        endX = rng.next() * this.width * 0.8 + this.width * 0.1;
        endY = rng.next() * this.height * 0.7 + this.height * 0.15;
        dist = Math.abs(endY - startY) + Math.abs(endX - startX);
        limit++;
      } while ((dist < this.width / 8 || dist > this.width / 3) && limit < 50);
      const range = this.ridge(
        findSlot(startX, startY, grid),
        findSlot(endX, endY, grid),
        used,
        0.15,
      );
      this.applyLine(range, used, h, 1);
    }
  }

  addTrough(count: string, height: string, rangeX: string, rangeY: string): void {
    const { grid, rng } = this;
    const n = this.numberInRange(count);
    for (let k = 0; k < n; k++) {
      const used = new Uint8Array(this.heights.length);
      const h = lim(this.numberInRange(height));
      let limit = 0;
      let startX: number;
      let startY: number;
      let startCell: number;
      do {
        startX = this.pointInRange(rangeX, this.width);
        startY = this.pointInRange(rangeY, this.height);
        startCell = findSlot(startX, startY, grid);
        limit++;
      } while (this.heights[startCell] < 20 && limit < 50);

      limit = 0;
      let endX: number;
      let endY: number;
      let dist: number;
      do {
        endX = rng.next() * this.width * 0.8 + this.width * 0.1;
        endY = rng.next() * this.height * 0.7 + this.height * 0.15;
        dist = Math.abs(endY - startY) + Math.abs(endX - startX);
        limit++;
      } while ((dist < this.width / 8 || dist > this.width / 2) && limit < 50);
      const range = this.ridge(startCell, findSlot(endX, endY, grid), used, 0.2);
      this.applyLine(range, used, h, -1);
    }
  }

  addStrait(width: string, direction: string): void {
    const { grid, rng } = this;
    const desiredWidth = Math.min(this.numberInRange(width), grid.cellsX / 3);
    if (desiredWidth < 1 && this.P(desiredWidth)) return;
    const used = new Uint8Array(this.heights.length);
    const vert = direction === 'vertical';
    const W = this.width;
    const H = this.height;
    const startX = vert ? Math.floor(rng.next() * W * 0.4 + W * 0.3) : 5;
    const startY = vert ? 5 : Math.floor(rng.next() * H * 0.4 + H * 0.3);
    const endX = vert ? Math.floor(W - startX - W * 0.1 + rng.next() * W * 0.2) : W - 5;
    const endY = vert ? H - 5 : Math.floor(H - startY - H * 0.1 + rng.next() * H * 0.2);
    const start = findSlot(startX, startY, grid);
    const end = findSlot(endX, endY, grid);

    const p = grid.points;
    let cur = start;
    let range: number[] = [];
    for (let guard = 0; cur !== end && guard < grid.points.length; guard++) {
      let min = Infinity;
      for (const e of grid.cells.c[cur]) {
        let diff = (p[end][0] - p[e][0]) ** 2 + (p[end][1] - p[e][1]) ** 2;
        if (rng.next() > 0.8) diff = diff / 2;
        if (diff < min) {
          min = diff;
          cur = e;
        }
      }
      range.push(cur);
    }

    const query: number[] = [];
    const step = 0.1 / desiredWidth;
    for (let i = 0; i < desiredWidth; i++) {
      const remaining = desiredWidth - i;
      const exp = 0.9 - step * remaining;
      for (const r of range) {
        for (const e of grid.cells.c[r]) {
          if (used[e]) continue;
          used[e] = 1;
          query.push(e);
          this.heights[e] **= exp;
          if (this.heights[e] > 100) this.heights[e] = 5;
        }
      }
      range = query.slice();
    }
  }

  private modify(range: string, add: number, mult: number): void {
    const min = range === 'land' ? 20 : range === 'all' ? 0 : +range.split('-')[0];
    const max = range === 'land' || range === 'all' ? 100 : +range.split('-')[1];
    const isLand = min === 20;
    this.heights = this.heights.map((h) => {
      if (h < min || h > max) return h;
      if (add) h = isLand ? Math.max(h + add, 20) : h + add;
      if (mult !== 1) h = isLand ? (h - 20) * mult + 20 : h * mult;
      return lim(h);
    });
  }

  private smooth(fr: number): void {
    const { grid } = this;
    const src = this.heights;
    this.heights = src.map((h, i) => {
      let sum = h;
      const nb = grid.cells.c[i];
      for (const c of nb) sum += src[c];
      const mean = sum / (nb.length + 1);
      if (fr === 1) return mean;
      return lim((h * (fr - 1) + mean) / fr);
    });
  }

  private mask(power: number): void {
    const { grid } = this;
    const fr = power ? Math.abs(power) : 1;
    this.heights = this.heights.map((h, i) => {
      const [x, y] = grid.points[i];
      const nx = (2 * x) / this.width - 1;
      const ny = (2 * y) / this.height - 1;
      let distance = (1 - nx ** 2) * (1 - ny ** 2); // 1 is center, 0 is edge
      if (power < 0) distance = 1 - distance;
      return lim((h * (fr - 1) + h * distance) / fr);
    });
  }

  private invert(count: number, axes: string): void {
    if (!this.P(count)) return;
    const invertX = axes !== 'y';
    const invertY = axes !== 'x';
    const { cellsX, cellsY } = this.grid;
    const src = this.heights;
    this.heights = src.map((_h, i) => {
      const x = i % cellsX;
      const y = Math.floor(i / cellsX);
      const nx = invertX ? cellsX - x - 1 : x;
      const ny = invertY ? cellsY - y - 1 : y;
      return src[nx + ny * cellsX];
    });
  }

  addStep(tool: Tool, a2: string, a3: string, a4: string, a5: string): void {
    switch (tool) {
      case 'Hill':
        return this.addHill(a2, a3, a4, a5);
      case 'Pit':
        return this.addPit(a2, a3, a4, a5);
      case 'Range':
        return this.addRange(a2, a3, a4, a5);
      case 'Trough':
        return this.addTrough(a2, a3, a4, a5);
      case 'Strait':
        return this.addStrait(a2, a3);
      case 'Mask':
        return this.mask(+a2);
      case 'Invert':
        return this.invert(+a2, a3);
      case 'Add':
        return this.modify(a3, +a2, 1);
      case 'Multiply':
        return this.modify(a3, 0, +a2);
      case 'Smooth':
        return this.smooth(+a2);
    }
  }
}
