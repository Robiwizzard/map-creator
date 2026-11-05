# 38: Settlement editing tools

Status: todo
Depends on: 37

## Goal
The user can draw and edit every settlement element by hand.

## Acceptance criteria
- [ ] Tools:
  - wall (polyline/polygon, towers auto-placed at vertices, with a toggle)
  - gate (click on a wall)
  - street (polyline with class)
  - block (polygon)
  - lot (polygon, or "split block" by drawing a line across a block)
  - landmark (pick type, click/draw)
  - water (river polyline with width, lake/coast polygon)
  - label (click, type, rotate)
- [ ] All items are selectable, vertex-editable, movable and deletable via the shared selection model, with properties in the panel (e.g. lot `buildingType` dropdown, street class).
- [ ] Every operation is an undoable command.
- [ ] Vitest: split-block produces two lots whose areas sum to the block area (±0.1 %); gate placement snaps to the nearest wall segment.

## Notes
- Spec: Phase 5 "Settlement editor".
- Lot `buildingType` values align with ticket 32 building types plus non-enterable ones (`yard`, `garden`, `warehouse`, …). Keep the list in one data file.
