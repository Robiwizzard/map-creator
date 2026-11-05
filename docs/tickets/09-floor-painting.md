# 09: Floor painting tool

Status: done
Depends on: 08

## Goal
On a battlemap the user can paint and erase floor cells with a texture or a fallback colour.

## Acceptance criteria
- [x] The floor brush paints whole grid cells (square or hex, by the map grid) into the `floor` layer. Brush sizes are 1, 3 and 5 cells. A rectangle fill mode is available.
- [x] Eraser mode removes painted cells.
- [x] Each painted cell stores a fill reference: an asset id with `category: floor` once the asset library exists (ticket 11), or a colour. Until then a small built-in colour palette is used.
- [x] One stroke (mouse down → up) is one undoable command.
- [x] Painting a 100×100 cell area stays responsive (cells rendered as batched sprites or a render texture, not one Graphics object per cell redrawn per frame).
- [x] Vitest: the stroke command adds/removes the expected cell set; undo restores it.

## Notes
- Spec: Phase 1 "floor painting".
- Data shape suggestion: `{ type: "floor", cells: { "<q>,<r>": { fill } } }` per layer.
- Asset-based fills are wired in ticket 13 (the object/asset picker). Keep the `fill` type open for `{ assetId }`.

- Carry-over from tickets 07/08 reviews: MapCanvas does not yet receive the active `levelId`, the `showBelow` flag (draw the level below at 30% opacity via `levelBelow()` in src/model/levels.ts; treat as off when there is no level below), or layer `visible` flags. Wire these up here as the first per-level content is drawn.
