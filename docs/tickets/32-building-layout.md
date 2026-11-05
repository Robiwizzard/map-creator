# 32: Building layout generator (single level)

Status: done
Depends on: 31

## Goal
From a footprint polygon and a building type, the generator produces outer walls, rooms, interior walls and doors on one level, then furnishes each room.

## Acceptance criteria
- [x] Input: footprint polygon (drawn with the area tool or passed in by another generator) and a building type from `src/generators/battlemap/buildingTypes.json`: `house, tavern-inn, shop, smithy, temple, keep-hall`. Each type lists its room program (room types with min/max area, required/optional, adjacency preferences such as "kitchen next to taproom", and the entrance room).
- [x] Algorithm: recursive partition (BSP or squarified treemap) of the footprint into rooms matching the program. Outer walls are closed. Interior walls are placed between rooms. Doors connect each room into a connected graph from the entrance. There is at least one exterior door on the entrance room, and windows go on exterior walls.
- [x] Each room is then furnished with ticket 30's generator using its room type.
- [x] Vitest over 20 seeds for a `tavern-inn` 12×10 footprint: all rooms are reachable from the exterior door (BFS through doors); no room is under its min area; the walls form closed rooms; every room type marked required is present.
- [x] Accept produces plain walls, openings, floor cells and objects.

## Notes
- Spec: Phase 4 "Building layout".
- Written from scratch. No GPL code (§1 Generator sources).
- Extra levels (upper floor, cellar, stairs) come in ticket 33.
