# 14: Lights layer (place light sources)

Status: todo
Depends on: 13

## Goal
The user can place light sources on a battlemap. They render as soft glows in the `lights` layer and can be hidden.

## Acceptance criteria
- [ ] The light tool places `{ id, pos, radius (cells), color, intensity, visibility }` in the `lights` layer.
- [ ] Lights render as additive radial gradients over floor/objects. Toggling the `lights` layer off removes them from the view and from PNG export (ticket 18).
- [ ] Lights are selectable, movable and deletable with the shared select tool, and editable in the properties panel.
- [ ] Vitest: light create/edit commands with undo.

## Notes
- Spec: Phase 1 battlemap base layers "(floor, walls, objects, lights)".
- No line-of-sight or wall occlusion. That is VTT territory and out of scope (§5).
