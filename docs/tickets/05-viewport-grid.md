# 05: Canvas viewport + grid overlay (square / hex flat / hex pointy) + snapping

Status: todo
Depends on: 04

## Goal
Every map can be panned and zoomed and shows a configurable grid overlay. A shared snapping helper exists for all placement tools.

## Acceptance criteria
- [ ] Pan (middle mouse or Space+drag) and zoom (wheel, centred on the cursor) work on the PixiJS canvas for any map kind.
- [ ] Grid overlay types: `square`, `hex-flat`, `hex-pointy`, plus a visibility toggle. A map settings panel edits type, size, unit (free text, e.g. `ft`, `mi`, `m`) and overlay on/off. New maps default to the project grid.
- [ ] `src/editor/snap.ts` exports `snapToGrid(point, grid)` (cell centre) and `snapToVertex(point, grid)` for square and both hex orientations. The snap toggle (hotkey `G` or a toolbar button) is respected by all tools.
- [ ] A scale/ruler readout shows the cell size with its unit (e.g. "1 cell = 5 ft").
- [ ] Vitest tests for `snapToGrid` / `snapToVertex` and for pixel↔cell conversion on all three grid types pass.

## Notes
- Spec: §1 Grid ("Free placement + optional snap; square or hex (flat- and pointy-top) overlay, configurable size and unit, at every scale"), Phase 1 "Grid".
- Decision (ticket author): hex "size" means flat-to-flat distance in units. Coordinates use axial hex math (redblobgames conventions).
- Placement is free by default. Snapping is optional.
- Grid settings changes go through commands (ticket 04).
