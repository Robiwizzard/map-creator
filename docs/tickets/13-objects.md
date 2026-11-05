# 13: Objects from the asset library (place / select / move / rotate / delete)

Status: done
Depends on: 12

## Goal
The user places assets from the library onto a map and edits them. Floor painting can use floor-category assets.

## Acceptance criteria
- [x] Dragging an asset from the library onto the canvas (or select + click) creates `{ id, assetId, pos, rotation, scale, flip, visibility, layerId }` in the active compatible layer (default `objects`; `nature`/`symbol`/`decoration` assets also go to `objects` on battlemaps and to `symbols` on other scales).
- [x] Objects render at `footprint × cell size` using `pxPerCell`. Free placement is the default. With snap on, the footprint's corner snaps to grid vertices (square) or the centre snaps to cell centres (hex).
- [x] The select tool supports click, shift-click and box select, move by drag, rotate (R = 90°, Shift+R free), delete (Del) and duplicate (Ctrl+D). Each action is one undoable command.
- [x] The properties panel for a selection edits visibility (`gm`/`player`), rotation and scale, and cycles through `variants`.
- [x] The floor brush (ticket 09) can pick `category: floor` assets as fill.
- [x] An object whose `assetId` is missing from the library renders a placeholder and keeps its data.
- [x] Vitest: placement with snap on/off; multi-select move command undo.

## Notes
- Spec: Phase 1 "objects from the asset library", §2.3 rule "Every object carries `visibility` … and an `assetId` that resolves to a manifest entry with license info".
- The select tool should also select walls, openings and markers (tickets 10, 15) so there is a single selection model in `src/editor/selection.ts`.
