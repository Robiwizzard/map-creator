# 33: Building generator: extra levels (upper floors, cellar) with stairs

Status: todo
Depends on: 32

## Goal
The building generator can add upper floors and a cellar as levels of the same battlemap, connected by stairs that link between levels.

## Acceptance criteria
- [ ] New parameters: `upperFloors` (0–3) and `cellar` (bool). Each building type defines the room program per level (e.g. inn: ground = taproom/kitchen/storage; upper = bedrooms; cellar = storage).
- [ ] The stairwell position is chosen once and reused on all connected levels (same cells). Each level gets a stair object (asset tag `stairs`) and a marker with `target: "<mapId>#<levelId>"` pointing to the level above/below.
- [ ] Upper floors and the cellar use the same outer footprint (cellar may be smaller). Every room on every level is reachable from that level's stair cells.
- [ ] Vitest acceptance: a two-storey inn with cellar (`tavern-inn`, upperFloors 1, cellar true) yields exactly 3 levels (`cellar`, `ground`, `upper-1`), stairs at the same cells on the connected levels, and stair markers linking both ways.
- [ ] In View mode (ticket 17), clicking a stair marker switches level.

## Notes
- Spec: Phase 4 "optional extra levels (upper floor, cellar), then furnishing per room", Phase 4 done-when.
- Levels follow ticket 08 conventions.
