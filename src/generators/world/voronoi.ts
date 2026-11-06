// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// src/model/graph/voronoi.ts, commit 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: uses d3-delaunay (ISC) for the triangulation instead of calling delaunator directly;
// plain functions instead of a class; no logging.
import { Delaunay } from 'd3-delaunay';
import type { Point, WorldCells, WorldVertices } from './types';

const next = (e: number): number => (e % 3 === 2 ? e - 2 : e + 1);
const triangleOf = (e: number): number => Math.floor(e / 3);

function circumcenter(a: Point, b: Point, c: Point): Point {
  const [ax, ay] = a;
  const [bx, by] = b;
  const [cx, cy] = c;
  const ad = ax * ax + ay * ay;
  const bd = bx * bx + by * by;
  const cd = cx * cx + cy * cy;
  const D = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  return [
    (1 / D) * (ad * (by - cy) + bd * (cy - ay) + cd * (ay - by)),
    (1 / D) * (ad * (cx - bx) + bd * (ax - cx) + cd * (bx - ax)),
  ];
}

/** Voronoi diagram of `points`; the `boundary` pseudo-points clip the outer cells. */
export function calculateVoronoi(
  points: Point[],
  boundary: Point[],
): { cells: WorldCells; vertices: WorldVertices } {
  const all = points.concat(boundary);
  const n = points.length;
  const { triangles, halfedges } = Delaunay.from(all);

  const cv: number[][] = [];
  const cc: number[][] = [];
  const cb = new Uint8Array(n);
  const vertices: WorldVertices = { p: [], v: [], c: [] };

  const edgesAround = (start: number): number[] => {
    const result: number[] = [];
    let incoming = start;
    do {
      result.push(incoming);
      incoming = halfedges[next(incoming)];
    } while (incoming !== -1 && incoming !== start && result.length < 20);
    return result;
  };
  const edgesOf = (t: number): number[] => [3 * t, 3 * t + 1, 3 * t + 2];
  const pointsOf = (t: number): number[] => edgesOf(t).map((e) => triangles[e]);

  for (let e = 0; e < triangles.length; e++) {
    const p = triangles[next(e)];
    if (p < n && !cc[p]) {
      const edges = edgesAround(e);
      cv[p] = edges.map(triangleOf);
      cc[p] = edges.map((x) => triangles[x]).filter((c) => c < n);
      cb[p] = edges.length > cc[p].length ? 1 : 0;
    }
    const t = triangleOf(e);
    if (!vertices.p[t]) {
      const [a, b, c] = pointsOf(t);
      vertices.p[t] = circumcenter(all[a], all[b], all[c]);
      vertices.v[t] = edgesOf(t).map((x) => triangleOf(halfedges[x]));
      vertices.c[t] = pointsOf(t);
    }
  }

  const i = Uint32Array.from({ length: n }, (_, k) => k);
  return { cells: { v: cv, c: cc, b: cb, i }, vertices };
}
