# 30: Furnish room generator

Status: todo
Depends on: 29

## Goal
Given a selected room and a room type, the generator places plausible furniture from the asset library using tags and footprints, with re-roll and accept.

## Acceptance criteria
- [ ] Room types: `tavern, bedroom, smithy, temple, kitchen, storage, hall` (throne/keep hall). Each is defined in a data file (`src/generators/battlemap/roomTypes.json`) listing required/optional items by tag, counts per area, and placement rules: `against-wall`, `away-from-wall`, `centre`, `corner`, `near:<tag>`, `facing:<tag>`.
- [ ] The placement solver respects footprints, keeps a 1-cell clearance path in front of every door, avoids overlaps, and picks asset variants randomly via the seeded RNG.
- [ ] Tavern rules: the bar is placed along a wall, tables are away from walls with chairs adjacent, and a hearth is against a wall.
- [ ] Vitest acceptance test for a 6×8 tavern room with one door, run over 20 seeds: a bar touches a wall in every run; no table touches a wall; no object occupies the door clearance cells; there are no overlaps; each run finishes in under 1 s (measured).
- [ ] Accepting creates normal objects (movable/deletable). Reopening the map shows the same objects and runs no generator.
- [ ] Furnishing is grid-independent: it places furniture using the room geometry (floor region, walls, doors), not grid cells, and the square or hex grid overlay is then applied according to the map's grid setting. Vitest: the same tavern room furnished on a square map and on a hex map both pass the tavern rules above (bar against wall, tables away from walls, door clear, no overlaps).
- [ ] Missing assets for a tag are skipped with a warning listing the missing tags.

## Notes
- Spec: Phase 3 "Furnish room" and done-when ("tables away from walls, bar along a wall, doors kept clear … in under a second").
- Uses the framework from ticket 28 and `Area` from ticket 29. Tags come from ticket 24 manifests.
- When the commercial-safe filter (ticket 25) is on, the generator only uses commercial-safe assets.
