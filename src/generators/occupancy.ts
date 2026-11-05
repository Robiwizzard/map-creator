import type { Point } from '../editor/grid';
import { objectSize } from '../model/objects';
import type { MapDoc, MapObject, Wall } from '../model/types';
import type { ObjectAsset } from '../model/objects';

/**
 * Geometry-based occupancy. Shapes are convex polygons in grid-cell units, so it works the
 * same on square, hex and gridless maps (no grid-cell masks).
 */
export type Poly = Point[];

/** A rectangle (w x h, centred at cx,cy) rotated clockwise by `rotation` degrees. */
export function rectPoly(cx: number, cy: number, w: number, h: number, rotation = 0): Poly {
  const r = (rotation * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return (
    [
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2],
    ] as Point[]
  ).map(([x, y]) => [cx + x * cos - y * sin, cy + x * sin + y * cos]);
}

/** Thin rectangle around a wall segment. */
export function segmentPoly(a: Point, b: Point, thickness: number): Poly {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  return rectPoly((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, len + thickness, thickness, angle);
}

function project(poly: Poly, ax: number, ay: number): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const [x, y] of poly) {
    const d = x * ax + y * ay;
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return [min, max];
}

/** Separating-axis overlap test for two convex polygons. Touching edges do not overlap. */
export function polysOverlap(p: Poly, q: Poly): boolean {
  for (const poly of [p, q]) {
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i];
      const [x2, y2] = poly[(i + 1) % poly.length];
      const ax = y1 - y2;
      const ay = x2 - x1;
      const [a0, a1] = project(p, ax, ay);
      const [b0, b1] = project(q, ax, ay);
      const eps = 1e-9 * Math.hypot(ax, ay);
      if (a1 <= b0 + eps || b1 <= a0 + eps) return false;
    }
  }
  return true;
}

/** Even-odd point-in-polygon (any simple polygon). */
export function pointInPoly(pt: Point, poly: Poly): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
}

/** A region polygons are checked against: a simple polygon, or an outline with holes. */
export type Region = Poly | { polygon: Poly; holes?: Poly[] };

function regionParts(region: Region): { outer: Poly; holes: Poly[] } {
  return Array.isArray(region)
    ? { outer: region, holes: [] }
    : { outer: region.polygon, holes: region.holes ?? [] };
}

/** True when `pt` is inside the region (inside the outline, outside every hole). */
export function inRegion(pt: Point, region: Region): boolean {
  const { outer, holes } = regionParts(region);
  return pointInPoly(pt, outer) && !holes.some((h) => pointInPoly(pt, h));
}

/** Segments properly cross (a shared end point or touching does not count). */
function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const o = (p: Point, q: Point, r: Point) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(a, b, c);
  const d2 = o(a, b, d);
  const d3 = o(c, d, a);
  const d4 = o(c, d, b);
  const eps = 1e-9;
  return (
    ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) &&
    ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))
  );
}

/**
 * `poly` lies inside the region (corners on the boundary count as inside). Correct for concave
 * outlines and holes: besides the corners, every edge midpoint must be inside and no edge may
 * cross the region's outline.
 */
export function insideArea(poly: Poly, region: Region): boolean {
  const { outer, holes } = regionParts(region);
  const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length;
  const cy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
  const nudged = poly.map((p): Point => [p[0] + (cx - p[0]) * 1e-6, p[1] + (cy - p[1]) * 1e-6]);
  if (!nudged.every((p) => inRegion(p, region))) return false;
  for (let i = 0; i < poly.length; i++) {
    const a = nudged[i];
    const b = nudged[(i + 1) % poly.length];
    if (!inRegion([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], region)) return false;
    for (const ring of [outer, ...holes]) {
      for (let j = 0; j < ring.length; j++) {
        if (segmentsCross(a, b, ring[j], ring[(j + 1) % ring.length])) return false;
      }
    }
  }
  // With no crossings, each hole is wholly inside or outside `poly`; reject one it surrounds.
  if (holes.some((h) => pointInPoly(h[0], nudged))) return false;
  return true;
}

export interface Occupancy {
  readonly shapes: readonly Poly[];
  /** True when `poly` overlaps anything already on the map (or added since). */
  overlaps(poly: Poly): boolean;
  /** Mark a shape as taken, so later candidates avoid it. */
  add(poly: Poly): void;
}

export function createOccupancy(initial: Poly[] = []): Occupancy {
  const shapes = [...initial];
  return {
    shapes,
    overlaps: (poly) => shapes.some((s) => polysOverlap(poly, s)),
    add: (poly) => void shapes.push(poly),
  };
}

export type FootprintLookup = (assetId: string) => ObjectAsset | undefined;

export function objectPoly(obj: MapObject, asset: ObjectAsset | undefined): Poly {
  const [w, h] = objectSize(asset, obj.scale);
  return rectPoly(obj.pos[0], obj.pos[1], w, h, obj.rotation);
}

export function wallPolys(wall: Wall): Poly[] {
  const pts = wall.points;
  const n = wall.closed ? pts.length : pts.length - 1;
  const out: Poly[] = [];
  for (let i = 0; i < n; i++)
    out.push(segmentPoly(pts[i], pts[(i + 1) % pts.length], wall.thickness));
  return out;
}

/** Occupancy of one level: every object (by footprint) and every wall segment (by thickness). */
export function buildOccupancy(
  doc: MapDoc,
  levelId: string | undefined,
  footprint: FootprintLookup = () => undefined,
): Occupancy {
  const level = levelId ? doc.levels.find((l) => l.id === levelId) : doc.levels[0];
  const shapes: Poly[] = [];
  for (const layer of level?.layers ?? []) {
    for (const o of layer.objects ?? []) shapes.push(objectPoly(o, footprint(o.assetId)));
    for (const w of layer.walls ?? []) shapes.push(...wallPolys(w));
  }
  return createOccupancy(shapes);
}

/**
 * Split candidate items into those that fit and those that overlap existing items (or the
 * area boundary). Kept items are added to the occupancy, so they cannot overlap each other.
 * `emptyOnly: false` skips the overlap check for generators that deliberately overlay
 * (they must say so explicitly); the area check still applies.
 */
export function rejectOverlapping<T>(
  items: readonly T[],
  polyOf: (item: T) => Poly,
  occupancy: Occupancy,
  opts: { area?: Region; emptyOnly?: boolean } = {},
): { kept: T[]; rejected: T[] } {
  const emptyOnly = opts.emptyOnly ?? true;
  const kept: T[] = [];
  const rejected: T[] = [];
  for (const item of items) {
    const poly = polyOf(item);
    const outside = opts.area && !insideArea(poly, opts.area);
    if (outside || (emptyOnly && occupancy.overlaps(poly))) rejected.push(item);
    else {
      kept.push(item);
      occupancy.add(poly);
    }
  }
  return { kept, rejected };
}
