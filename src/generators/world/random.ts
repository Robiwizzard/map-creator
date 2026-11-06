// Not ported: small seeded helpers matching Azgaar's probability-utils (src/utils/probability-utils.ts,
// commit 83838f14f1fb0523aed0b5fbb252f4595443c7f9, MIT, see LICENSE-AZGAAR.txt) on top of the app's Rng.
// Changes: take the Rng explicitly instead of using Math.random; own Box-Muller normal.
import type { Rng } from '../rng';

export const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);

export const round = (v: number, d = 0): number => {
  const m = 10 ** d;
  return Math.round(v * m) / m;
};

/** Normal random number clamped to [min, max] and rounded to `digits` decimals (Azgaar's gauss). */
export function gauss(
  rng: Rng,
  expected = 100,
  deviation = 30,
  min = 0,
  max = 300,
  digits = 0,
): number {
  const u = 1 - rng.next();
  const v = rng.next();
  const normal = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  return round(clamp(expected + deviation * normal, min, max), digits);
}

/** A number in [min, max] skewed to min by exponent `ex` (Azgaar's biased). */
export const biased = (rng: Rng, min: number, max: number, ex: number): number =>
  Math.round(min + (max - min) * rng.next() ** ex);

/** Binary min-heap keyed by number. */
export class MinQueue<T> {
  private items: T[] = [];
  private keys: number[] = [];

  get length(): number {
    return this.items.length;
  }

  push(item: T, key: number): void {
    let pos = this.items.length;
    this.items.push(item);
    this.keys.push(key);
    while (pos > 0) {
      const parent = (pos - 1) >> 1;
      if (key >= this.keys[parent]) break;
      this.items[pos] = this.items[parent];
      this.keys[pos] = this.keys[parent];
      pos = parent;
    }
    this.items[pos] = item;
    this.keys[pos] = key;
  }

  peekKey(): number {
    return this.keys[0];
  }

  pop(): T {
    const top = this.items[0];
    const lastItem = this.items.pop() as T;
    const lastKey = this.keys.pop() as number;
    const n = this.items.length;
    if (n > 0) {
      let pos = 0;
      const half = n >> 1;
      while (pos < half) {
        let child = 2 * pos + 1;
        if (child + 1 < n && this.keys[child + 1] < this.keys[child]) child++;
        if (this.keys[child] >= lastKey) break;
        this.items[pos] = this.items[child];
        this.keys[pos] = this.keys[child];
        pos = child;
      }
      this.items[pos] = lastItem;
      this.keys[pos] = lastKey;
    }
    return top;
  }
}

/** Spatial hash for "is any point within r of (x, y)" queries. */
export class PointIndex {
  private buckets = new Map<number, [number, number][]>();
  constructor(private readonly size: number) {}

  private key(bx: number, by: number): number {
    return bx * 100003 + by;
  }

  add(x: number, y: number): void {
    const k = this.key(Math.floor(x / this.size), Math.floor(y / this.size));
    const list = this.buckets.get(k);
    if (list) list.push([x, y]);
    else this.buckets.set(k, [[x, y]]);
  }

  hasWithin(x: number, y: number, r: number): boolean {
    const r2 = r * r;
    const x0 = Math.floor((x - r) / this.size);
    const x1 = Math.floor((x + r) / this.size);
    const y0 = Math.floor((y - r) / this.size);
    const y1 = Math.floor((y + r) / this.size);
    for (let bx = x0; bx <= x1; bx++) {
      for (let by = y0; by <= y1; by++) {
        const list = this.buckets.get(this.key(bx, by));
        if (!list) continue;
        for (const [px, py] of list) if ((px - x) ** 2 + (py - y) ** 2 <= r2) return true;
      }
    }
    return false;
  }
}
