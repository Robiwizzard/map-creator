# 49: World editing I: heightmap brush + coastline edits

Status: done
Depends on: 48

## Goal
The user can reshape an accepted world (raise a mountain range, lower land into sea, adjust coastlines), and derived geography updates locally without regenerating the world.

## Acceptance criteria
- [x] Heightmap brush: raise, lower, smooth and flatten, with radius and strength. It works on cells and shows a live preview while dragging. One stroke is one undoable command.
- [x] Coastline edit: "make land" / "make sea" brush, plus a vertex-edit mode on coastline polylines that pushes cell heights across the sea level.
- [x] After a stroke, only the affected region is recomputed: biomes and the coastline for touched cells, plus river re-routing only for rivers whose cells were touched. Untouched rivers, burgs, borders and labels stay as they are (generators never overwrite accepted data elsewhere).
- [x] Vitest acceptance: raising a line of cells above the mountain threshold changes their biome to `hills-mountains`; rivers not touching the stroke are byte-identical before and after; undo restores the heights exactly.
- [x] Edits mark linked children through ticket 36 (parent-changed badge).

## Notes
- Spec: Phase 6 "Editing tools: heightmap brush, coastline edits", done-when ("raise a mountain range").

- Carry-over from ticket 48 review: (1) terrain changes use a parent-changed rect of EVERYTHING, so any terrain stroke flags every linked child — narrow it to the edited cells here. (2) In src/render/worldGraphics.ts `buildSymbols`, keep the symbol aspect ratio instead of forcing square sprites. (3) The world zoom-to-fit in MapCanvas.tsx runs for every world map; gate it on the map having terrain. (4) While a world preview is shown, hide the existing world layers so two worlds are not drawn on top of each other.
