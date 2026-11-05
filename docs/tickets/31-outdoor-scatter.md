# 31: Outdoor scatter generator

Status: done
Depends on: 30

## Goal
The user paints or draws an outdoor area, picks a biome, and the generator scatters trees, bushes, rocks and ground textures with density and clearing options.

## Acceptance criteria
- [x] The scatter tool works on an `Area` (ticket 29) or a freehand brush stroke. Parameters: biome (vocabulary from ticket 23), density (0–100 %), clearing size and count, and "keep paths clear" (avoids cells already painted as path/road floor).
- [x] Ground textures: empty floor cells in the area are filled with the biome's ground textures. Existing floor cells are left as they are (fill empty only).
- [x] Props are chosen by `biomes` and category `nature`. Placement uses Poisson-disc sampling scaled by footprint, with large items (trees) placed first, then bushes and rocks.
- [x] Clearings: N circular regions with no props.
- [x] Re-roll and accept go through the framework. The output is plain objects and floor cells.
- [x] Vitest: over a 30×30 area at 50 % density there are no overlapping footprints, no props inside clearings, previously occupied cells are untouched, and the same seed gives the same output.

## Notes
- Spec: Phase 3 "Outdoor scatter".
- Reused by village layout (ticket 34), continent local-feature battlemaps (ticket 53) and caves (ticket 44).
