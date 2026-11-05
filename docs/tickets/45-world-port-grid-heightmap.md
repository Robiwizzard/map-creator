# 45: World generator port I: Voronoi grid + heightmap templates (Azgaar, MIT)

Status: todo
Depends on: 44

## Goal
`src/generators/world/` can build an Azgaar-style Voronoi cell grid and a heightmap from templates, as typed and seeded TypeScript, with the MIT notice kept.

## Acceptance criteria
- [ ] The Azgaar FMG code (github.com/Azgaar/Fantasy-Map-Generator, MIT) for grid placement (jittered points), Delaunay/Voronoi (via `d3-delaunay`), and heightmap templates + generator steps (hill, pit, range, trough, strait, smooth, mask, …) is ported to TypeScript modules under `src/generators/world/`.
- [ ] `src/generators/world/LICENSE-AZGAAR.txt` contains the original MIT license text. Every ported file has a header comment naming the source file and the MIT origin. `docs/licenses/third-party.md` lists it, and the credits screen (ticket 26) shows it under third-party code notices.
- [ ] `generateGrid(seed, cellsDesired, width, height)` and `generateHeightmap(grid, template, seed)` are pure functions, with no DOM or global `window` state. The seeded RNG from ticket 28 replaces `Math.random`.
- [ ] Vitest: the same seed gives identical heights; the land fraction is in a plausible range (10–70 %) for each template; 10k cells generate in under 500 ms.

## Notes
- Spec: §1 Generator sources ("World/continent adapted from Azgaar FMG (MIT, keep notice)"), Phase 6 pipeline list.
- Typed array storage as in FMG (`cells.h` Uint8Array etc.) is fine. Keep a typed `WorldData` interface.
- Leave out economy/military.
