# 38: Settlement editing tools

Status: done
Depends on: 37

## Goal
The user can draw and edit every settlement element by hand.

## Acceptance criteria
- [x] Tools:
  - wall (polyline/polygon, towers auto-placed at vertices, with a toggle)
  - gate (click on a wall)
  - street (polyline with class)
  - block (polygon)
  - lot (polygon, or "split block" by drawing a line across a block)
  - landmark (pick type, click/draw)
  - water (river polyline with width, lake/coast polygon)
  - label (click, type, rotate)
- [x] All items are selectable, vertex-editable, movable and deletable via the shared selection model, with properties in the panel (e.g. lot `buildingType` dropdown, street class).
- [x] Every operation is an undoable command.
- [x] Vitest: split-block produces two lots whose areas sum to the block area (±0.1 %); gate placement snaps to the nearest wall segment.

## Notes
- Spec: Phase 5 "Settlement editor".
- Lot `buildingType` values align with ticket 32 building types plus non-enterable ones (`yard`, `garden`, `warehouse`, …). Keep the list in one data file.

- Carry-over from ticket 37 review: (1) `filterSettlement` (src/model/settlement.ts) only prunes dependents within one layer — prune gates/lots whose wall/block is GM or missing across the whole level, and clear a gate's `roadId` when its street is removed for players. (2) Keep settlement walls separate from battlemap wall commands (settlement maps now have a `walls` base layer that src/model/walls.ts would accept). (3) In src/model/parentChanged.ts, pad settlement item bounds by max(1, width/2) for streets and rivers.
