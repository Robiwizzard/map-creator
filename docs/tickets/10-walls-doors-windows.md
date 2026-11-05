# 10: Walls (polyline) with doors and windows

Status: done
Depends on: 09

## Goal
The user draws walls as polylines on a battlemap and places doors and windows on wall segments.

## Acceptance criteria
- [x] The wall tool: click to add vertices (snapped to grid vertices when snapping is on), double-click or Enter to finish, Esc to cancel. A "closed" option is available for rooms.
- [x] Walls are stored in the `walls` layer as `{ id, points: [[x,y],…], closed, thickness, style, visibility }`.
- [x] Vertices can be selected and moved. A wall can be deleted.
- [x] The door/window tool: click on a wall segment to place an opening `{ id, wallId, segment, t, width, kind: "door" | "double-door" | "window" | "secret-door", visibility }`. The opening renders as a gap with a door/window symbol.
- [x] `secret-door` defaults to `visibility: gm` (needed in ticket 43).
- [x] All operations are undoable.
- [x] Vitest: placing an opening computes the correct segment and `t` for a click point; moving a wall vertex keeps openings attached to the same segment.

## Notes
- Spec: Phase 1 "walls (polyline) with doors/windows".
- Wall rendering stays simple for now (thick dark stroke). Painterly wall textures arrive with ticket 24.
