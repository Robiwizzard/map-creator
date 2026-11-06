// Minimal types for the parts of d3-delaunay (ISC) used here; the package ships none.
declare module 'd3-delaunay' {
  export class Delaunay {
    static from(points: ArrayLike<[number, number]>): Delaunay;
    readonly triangles: Uint32Array;
    readonly halfedges: Int32Array;
  }
}
