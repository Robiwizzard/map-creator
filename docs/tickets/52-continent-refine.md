# 52: Continent: noise refinement of coastlines, rivers and biome borders

Status: todo
Depends on: 51

## Goal
The continent map shows visibly more detail than the world: coastlines, minor rivers and biome borders get noise-based refinement while the fixed world facts stay put.

## Acceptance criteria
- [ ] Coastlines: cell heights near the sea level get fractal noise (seeded), so the coastline gains bays and headlands. Coastline vertices may move at most 1 world-cell from the world coastline.
- [ ] Rivers: major rivers keep their course but get meander detail (polyline subdivision + bounded noise displacement). Minor rivers are generated on the finer mesh (flux-based, as in ticket 46) and flow into major rivers, lakes or the sea.
- [ ] Biome borders: borders between biomes are perturbed with noise over the fine cells, staying within 1 world-cell of the original border.
- [ ] Fixed facts from ticket 51 (capitals, major river endpoints, state borders) are unchanged. Re-assert the ticket 51 tests after refinement.
- [ ] Vitest "more detail" metrics: coastline length within the region ≥ 1.5 × the world coastline length for the same region; river vertex count ≥ 3 × world.

## Notes
- Spec: Phase 7 "refine coastlines, rivers and biome borders with noise; keep world-level facts … fixed", done-when ("visibly more detail").
- Runs as part of the continent generator preview/accept (framework, ticket 28).

- Carry-over from ticket 51 review: (1) in src/app/useWorldEditor.ts clear the selected `region` (and the pointer's region preview in src/render/worldTool.ts) when the active map changes and after a create, so a stale region can't crop the wrong world. (2) In src/generators/world/continentCommand.ts the populate undo empties the continent and its redo loses later continent edits; prefer filling once and keeping the doc on undo (as createMapCommand does) or dropping the child history.
