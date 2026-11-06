# 51: Continent: select world region → continent map with subdivided mesh

Status: done
Depends on: 50

## Goal
The user selects a region of the world and creates a continent map whose cells are a finer subdivision of the cropped world cells, keeping world facts fixed.

## Acceptance criteria
- [x] Region select tool on a world map (rectangle or polygon). "Create continent map" creates a child `continent` map, a marker with `linkArea` = the region (ticket 36), and stores `source: { worldMapId, region }`.
- [x] The cropped world cells are subdivided into a finer Voronoi mesh (default ×16 cell density, configurable) by sampling world fields: height interpolated, and biome, state, province and culture inherited from the containing world cell.
- [x] Fixed world facts are copied unchanged in position: major rivers (rivers above a flux threshold, as polylines), capitals and burgs (as markers, keeping their links), state/province borders.
- [x] Rendered with the ink theme (reuses ticket 48's renderer). (Implemented, not viewed in the app.)
- [x] Vitest: continent cell count ≥ 16 × the cropped world cell count (default); every world capital inside the region appears at the same relative position (±0.5 world-cell); every major world river crossing the region appears with matching endpoints at the region border (±1 world-cell).

## Notes
- Spec: §1 Scales ("Continent (refined crop)"), Phase 7 first two bullets, done-when ("major rivers and capitals match the world").
- Adapted from Azgaar concepts where applicable. Keep MIT headers on any ported code.
- Noise refinement is ticket 52.

- Visual check pending (human): continent rendering reuses the world renderer and is reviewed in code but not viewed.
