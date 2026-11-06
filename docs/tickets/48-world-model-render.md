# 48: World map data model + ink & parchment rendering + "Generate world"

Status: done
Depends on: 47

## Goal
A world map can be generated from the UI, is stored in this app's model, and renders as ink on parchment with settlement markers.

## Acceptance criteria
- [x] The "Generate world" flow on a world map uses the framework (ticket 28): parameters (template, cell count, seed, size), preview, re-roll, accept.
- [x] On accept, the world data is converted to the map model: a `terrain` base layer (cells with height/biome, stored compactly, e.g. typed arrays as base64), `water` (coastlines, lakes, rivers as polylines), `borders` (state/province polygons), `roads`, labels in `labels`, and every burg as a **marker** (label = name, `size`, `target: null`, player-visible).
- [ ] The ink renderer draws coastlines with hatching/ripple lines, mountains/hills/forests as ink symbols (from ticket 23) by biome and height, rivers with width, dashed borders and roads, labels in the theme font, all on parchment.
- [x] The world-level hex overlay (ticket 05) aligns on top. Recommend `hex-flat` with a unit of `mi` as the world default.
- [x] Reopening the project loads the accepted world without regenerating it.
- [x] Vitest: model conversion round trip (save → load → same burg count, river count, cell heights).

## Notes
- Spec: Phase 6 "Map world data to this app's model; render in ink & parchment style", "World-level hex overlay", done-when.
- Large worlds: render terrain into cached textures. The full performance pass is ticket 61.

## Implementation notes (ticket 48)
- Visual check pending (human): criterion 3 (ink rendering) is implemented in code (`src/render/worldGraphics.ts`, shared by `MapCanvas.tsx` and `pngRaster.ts`) and covered by build/unit tests of the pure parts, but it has not been viewed (no Rust/Tauri here), so it is left unticked. The hex overlay default (criterion 4) is set and tested as data; that it lines up on screen is by construction (all positions are cell units), not viewed.
- Units: 1 map cell = 24 generator units; the world is centred on the origin; default grid `hex-flat`, size 24, unit `mi` (`WORLD_DEFAULT_GRID`; new world maps and the root map get it, an older world map still on the plain 5 ft grid gets it on accept, undoably).
- Model: `Layer.terrain` (base64 typed arrays: heights, biomes, cell centres, Voronoi ring), new base layers `terrain`, `borders`, `roads` (world kind; `ensureLayers` inserts them in older world maps). Coasts, borders and roads are new `SettlementContent` keys (`coasts`, `borders`, `roads`) so `filterForPlayer`, `layerItemCount` and the parent-changed tracker cover them; lakes/rivers/labels reuse `waterBodies`/`rivers`/`labels`. State/province/culture membership is stored per cell in `TerrainData` (`states`, `provinces`, `cultures`: base64 Uint16 arrays, with `stateList`/`provinceList`/`cultureList` records: id, name, a province's parent state), so the state/province polygons are the stored cell membership (tickets 50 and 51 rebuild borders and inherit from it). `borders` items are polylines derived from that membership, for dashed drawing (`closed` kept for enclave rings).
- Parent-changed: terrain is one snapshot entry keyed by a short hash of heights, biomes, states, provinces and cultures (not a JSON dump of the 10k cells).
- Burg markers: `label` = name, `size`, `burg` (generator id), `target: null`, player-visible. Choice: NOT pre-set with `lazy` - ticket 50 gives the marker panel explicit "Create settlement map..." actions that apply the size rule from `Marker.size`, and a lazy flag would make every click on a hundreds-strong burg list generate a map.
- Accepting a second world replaces the first (terrain, world vectors/labels, burg markers; other markers stay); one undo step restores the previous state.
- Terrain Graphics are cached per terrain object (two slots) in `worldGraphics.ts`; baking into RenderTextures is left to ticket 61.

- Visual check pending (human): criterion 3 (ink rendering) is implemented and reviewed in code but not viewed (no Rust/Tauri on the build machine).
