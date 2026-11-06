/** Plain geometry for the settlement editor: areas, containment, snapping, polygon splitting. */

export type Pt = [number, number];

/** Absolute area of a simple polygon. */
export function polygonArea(poly: Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
}

export function polygonCentroid(poly: Pt[]): Pt {
  const n = poly.length || 1;
  return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n];
}

/** Nearest point on segment a-b to p, with its parameter t in 0..1. */
export function nearestOnSegment(p: Pt, a: Pt, b: Pt): { at: Pt; t: number; distance: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const raw = len2 === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
  const t = Math.max(0, Math.min(1, raw));
  const at: Pt = [a[0] + dx * t, a[1] + dy * t];
  return { at, t, distance: Math.hypot(p[0] - at[0], p[1] - at[1]) };
}

/** Distance from p to a polyline (or to a polygon outline when `closed`). */
export function distanceToPolyline(p: Pt, pts: Pt[], closed = false): number {
  let best = Infinity;
  const n = pts.length;
  const count = closed && n > 2 ? n : n - 1;
  for (let i = 0; i < count; i++)
    best = Math.min(best, nearestOnSegment(p, pts[i], pts[(i + 1) % n]).distance);
  if (n === 1) best = Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]);
  return best;
}

export interface WallSnap {
  wallId: string;
  segment: number;
  at: Pt;
  distance: number;
}

/**
 * Nearest point on any wall segment to `p` (geometric: independent of the grid), within
 * `maxDistance`. Used to place gates.
 */
export function snapToWalls(
  walls: { id: string; points: Pt[]; closed: boolean }[],
  p: Pt,
  maxDistance = Infinity,
): WallSnap | null {
  let best: WallSnap | null = null;
  for (const w of walls) {
    const n = w.points.length;
    const count = w.closed && n > 2 ? n : n - 1;
    for (let i = 0; i < count; i++) {
      const hit = nearestOnSegment(p, w.points[i], w.points[(i + 1) % n]);
      if (hit.distance <= maxDistance && (!best || hit.distance < best.distance))
        best = { wallId: w.id, segment: i, at: hit.at, distance: hit.distance };
    }
  }
  return best;
}

const EPS = 1e-9;

/**
 * Split a simple polygon (convex or concave) with the line through `a` and `b`. The line is
 * extended to the polygon outline; when it crosses the outline more than twice (concave), the
 * chord that overlaps the drawn segment `a`-`b` the most is cut, so the result is always two
 * polygons whose areas add up to the original. Returns null when the line misses the polygon.
 */
export function splitPolygon(poly: Pt[], a: Pt, b: Pt): [Pt[], Pt[]] | null {
  const n = poly.length;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (n < 3 || len2 < EPS) return null;
  // Signed side of each vertex; `> 0` against `<= 0` makes crossings come in pairs.
  const side = poly.map((p) => dx * (p[1] - a[1]) - dy * (p[0] - a[0]));
  const cross: { t: number; edge: number; at: Pt }[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (side[i] > 0 === side[j] > 0) continue;
    const u = side[i] / (side[i] - side[j]);
    const at: Pt = [
      poly[i][0] + (poly[j][0] - poly[i][0]) * u,
      poly[i][1] + (poly[j][1] - poly[i][1]) * u,
    ];
    cross.push({ t: ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / len2, edge: i, at });
  }
  cross.sort((p, q) => p.t - q.t);
  let chord: [(typeof cross)[number], (typeof cross)[number]] | null = null;
  let bestOverlap = 0;
  for (let i = 0; i + 1 < cross.length; i += 2) {
    const overlap = Math.min(1, cross[i + 1].t) - Math.max(0, cross[i].t);
    if (overlap > bestOverlap + EPS) {
      bestOverlap = overlap;
      chord = [cross[i], cross[i + 1]];
    }
  }
  if (!chord) return null;
  let [p, q] = chord;
  if (p.edge > q.edge) [p, q] = [q, p];
  const first: Pt[] = [p.at];
  for (let k = p.edge + 1; k <= q.edge; k++) first.push(poly[k]);
  first.push(q.at);
  const second: Pt[] = [q.at];
  for (let k = q.edge + 1; k <= q.edge + n - (q.edge - p.edge); k++) second.push(poly[k % n]);
  second.push(p.at);
  const clean = (pts: Pt[]) =>
    pts.filter(
      (pt, i) =>
        Math.hypot(
          pt[0] - pts[(i + pts.length - 1) % pts.length][0],
          pt[1] - pts[(i + pts.length - 1) % pts.length][1],
        ) > 1e-9,
    );
  const out: [Pt[], Pt[]] = [clean(first), clean(second)];
  if (out.some((pts) => pts.length < 3 || polygonArea(pts) < EPS)) return null;
  return out;
}

/** Keep the part of a polygon where `f(p) <= 0` (f linear). Sutherland-Hodgman, one plane. */
export function clipHalfPlane(poly: Pt[], f: (p: Pt) => number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const fa = f(a);
    const fb = f(b);
    if (fa <= 0) out.push(a);
    if (fa <= 0 !== fb <= 0) {
      const k = fa / (fa - fb);
      out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
    }
  }
  return out;
}

/** Intersection point of segments a-b and c-d, or null. */
export function segmentHit(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den;
  const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + rx * t, a[1] + ry * t] : null;
}

/** Distance between segment a-b and a polygon: 0 when they touch, cross or the segment is inside. */
export function segmentPolygonDistance(a: Pt, b: Pt, poly: Pt[]): number {
  if (pointInPolygon(a, poly) || pointInPolygon(b, poly)) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const c = poly[i];
    const d = poly[(i + 1) % poly.length];
    if (segmentHit(a, b, c, d)) return 0;
    best = Math.min(
      best,
      nearestOnSegment(c, a, b).distance,
      nearestOnSegment(d, a, b).distance,
      nearestOnSegment(a, c, d).distance,
      nearestOnSegment(b, c, d).distance,
    );
  }
  return best;
}
