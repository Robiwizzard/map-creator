# 37: Settlement data model + ink rendering

Status: todo
Depends on: 36

## Goal
Settlement maps have structured vector data (walls, gates, streets, blocks, lots, landmarks, water, labels) rendered in the ink & parchment style.

## Acceptance criteria
- [ ] Settlement map types in `src/model/settlement.ts`:
  - `walls` (polyline/polygon + towers)
  - `gates` (point on a wall + road id)
  - `streets` (polylines with width/class: main, street, alley)
  - `blocks` (polygons)
  - `lots` (polygons with `buildingType`, `blockId`)
  - `landmarks` (point/polygon with type: plaza, temple, citadel, market, well…)
  - `water` (river polylines with width, coast/lake polygons)
  - `labels` (text, pos, angle, size)
  - each item with `visibility`
- [ ] Settlement base layers are added on top of ticket 07's: `water`, `streets`, `blocks`, `walls`, `landmarks` (plus the existing `symbols`, `labels`, `markers`, `gm-notes`).
- [ ] The renderer draws everything in the ink theme (ticket 22): hatched/filled lots, street casing lines, wall with towers, water with ripple lines, labels in the theme font.
- [ ] A hand-made fixture settlement (`docs/sample-project/`) renders correctly, and PNG/Leaflet export works for it.
- [ ] Vitest: the model (de)serialisation round trip; `filterForPlayer` handles settlement item types.

## Notes
- Spec: Phase 5 "Settlement editor: ink style; walls, gates, streets, blocks, lots, landmarks, water, labels".
- The editing tools are ticket 38. Generation is tickets 39 and 40.
