# 10: Walls (polyline) with doors and windows

Status: todo
Depends on: 09

## Goal
The user draws walls as polylines on a battlemap and places doors and windows on wall segments.

## Acceptance criteria
- [ ] The wall tool: click to add vertices (snapped to grid vertices when snapping is on), double-click or Enter to finish, Esc to cancel. A "closed" option is available for rooms.
- [ ] Walls are stored in the `walls` layer as `{ id, points: [[x,y],…], closed, thickness, style, visibility }`.
- [ ] Vertices can be selected and moved. A wall can be deleted.
- [ ] The door/window tool: click on a wall segment to place an opening `{ id, wallId, segment, t, width, kind: "door" | "double-door" | "window" | "secret-door", visibility }`. The opening renders as a gap with a door/window symbol.
- [ ] `secret-door` defaults to `visibility: gm` (needed in ticket 43).
- [ ] All operations are undoable.
- [ ] Vitest: placing an opening computes the correct segment and `t` for a click point; moving a wall vertex keeps openings attached to the same segment.

## Notes
- Spec: Phase 1 "walls (polyline) with doors/windows".
- Wall rendering stays simple for now (thick dark stroke). Painterly wall textures arrive with ticket 24.
