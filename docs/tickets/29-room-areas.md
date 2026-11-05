# 29: Room / area selection for local generators

Status: todo
Depends on: 28

## Goal
The user can select a room (auto-detected from closed walls) or draw an area, giving local generators a cell set, wall edges and door positions to work with.

## Acceptance criteria
- [ ] The "Select room" tool: clicking inside an area enclosed by walls returns its cell set (flood fill bounded by wall segments; doors count as walls for enclosure but are reported as openings).
- [ ] The "Draw area" tool: rectangle and polygon modes return the cell set for open-air or unwalled areas. Painted floor cells can be picked as an area with a magic-wand option.
- [ ] The result type is `Area { cells, boundaryEdges (with wall/door/none flag), openings[], bbox }`, exported from `src/generators/area.ts`.
- [ ] The selected area is highlighted and passed to the generator panel as `ctx.area`.
- [ ] Vitest: a 6×8 walled room with one door gives 48 cells, the correct boundary edges and one opening. An unclosed wall falls back with a clear "room not closed" message.

## Notes
- Spec: Phase 3 "select a room (or draw an area)".
- Area tools must work on square, hex and gridless battlemaps. The `Area` must describe the room's geometry (floor region, wall/door edges) in a way furnishing can use without depending on the grid type (README answered question 10).

- Carry-over from ticket 28 review (src/generators/framework.ts, occupancy.ts): (1) `insideArea` only checks polygon corners, so it is wrong for concave areas; make it correct for the `Area` shapes this ticket produces. (2) Local generators currently record seed/params on the map doc (last write wins); consider a `scope: "map" | "local"` flag so local tools record seed/params on the area metadata instead. (3) `layerFor` does not type-check an explicit `layerId` (objects could land on a walls layer); match `addObjectCommand`'s check. (4) Make sure select/box-select cannot hit `preview-*` overlay ids.
