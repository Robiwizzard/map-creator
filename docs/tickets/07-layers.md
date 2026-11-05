# 07: Layers (fixed base layers per scale + custom layers + visibility)

Status: todo
Depends on: 06

## Goal
Each map has fixed base layers for its scale plus user-created custom layers. A layer panel lets the user show/hide, reorder custom layers and set GM/player visibility per layer.

## Acceptance criteria
- [ ] New maps get base layers by kind:
  - battlemap: `floor`, `walls`, `objects`, `lights`, `markers`, `gm-notes`
  - world / continent / settlement: `background`, `symbols`, `labels`, `markers`, `gm-notes`
- [ ] Base layers cannot be deleted or renamed. Custom layers can be added, renamed, deleted (with confirmation if non-empty) and reordered between the base layers.
- [ ] Each layer has `visible` (editor eye toggle) and `visibility: gm | player`. `gm-notes` defaults to `gm`; all others default to `player`.
- [ ] An "active layer" selection exists. Later tools write into the active layer if its type is compatible, and otherwise into their base layer.
- [ ] Layer operations are commands (undoable).
- [ ] Vitest: base-layer creation per kind; deleting a base layer is rejected; reorder keeps base-layer relative order.

## Notes
- Spec: §1 Layers ("Fixed base layers per scale + custom layers + marker/GM-note layers; GM/player visibility per layer, marker and object"), Phase 1 battlemap base layers.
- Decision (ticket author): the base layer lists for non-battlemap scales above are not in the spec. Later scale tickets (37, 48, 52) may add base layers such as `terrain`, `water`, `roads`.
- Layers live inside `levels[].layers[]`. Non-battlemap maps have exactly one level.
