# 48: World map data model + ink & parchment rendering + "Generate world"

Status: todo
Depends on: 47

## Goal
A world map can be generated from the UI, is stored in this app's model, and renders as ink on parchment with settlement markers.

## Acceptance criteria
- [ ] The "Generate world" flow on a world map uses the framework (ticket 28): parameters (template, cell count, seed, size), preview, re-roll, accept.
- [ ] On accept, the world data is converted to the map model: a `terrain` base layer (cells with height/biome, stored compactly, e.g. typed arrays as base64), `water` (coastlines, lakes, rivers as polylines), `borders` (state/province polygons), `roads`, labels in `labels`, and every burg as a **marker** (label = name, `size`, `target: null`, player-visible).
- [ ] The ink renderer draws coastlines with hatching/ripple lines, mountains/hills/forests as ink symbols (from ticket 23) by biome and height, rivers with width, dashed borders and roads, labels in the theme font, all on parchment.
- [ ] The world-level hex overlay (ticket 05) aligns on top. Recommend `hex-flat` with a unit of `mi` as the world default.
- [ ] Reopening the project loads the accepted world without regenerating it.
- [ ] Vitest: model conversion round trip (save → load → same burg count, river count, cell heights).

## Notes
- Spec: Phase 6 "Map world data to this app's model; render in ink & parchment style", "World-level hex overlay", done-when.
- Large worlds: render terrain into cached textures. The full performance pass is ticket 61.
