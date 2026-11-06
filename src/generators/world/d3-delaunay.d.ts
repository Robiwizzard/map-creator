// Minimal types for the parts of d3-delaunay (ISC) used here; the package ships none.
declare module 'd3-delaunay' {
  export class Delaunay {
    constructor(points: ArrayLike<number>);
    static from(points: ArrayLike<[number, number]>): Delaunay;
    readonly triangles: Uint32Array;
    readonly halfedges: Int32Array;
    /** Index of the point nearest to (x, y); `start` is a hint to begin the search from. */
    find(x: number, y: number, start?: number): number;
    /** Indices of the points sharing a Delaunay edge with point `i`. */
    neighbors(i: number): Iterable<number>;
  }
}
