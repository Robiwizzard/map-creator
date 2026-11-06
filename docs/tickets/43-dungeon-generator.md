# 43: Dungeon generator (rooms, corridors, doors, secret doors, traps)

Status: done
Depends on: 42

## Goal
On a battlemap (or a selected empty area), the generator creates a dungeon of rooms and corridors with doors, GM-only secret doors and GM-only traps, then furnishes the rooms.

## Acceptance criteria
- [x] Parameters: size (cells), room count range, room size range, corridor width (1–2), loops (0–100 %), secret door chance, trap count, theme (crypt, prison, cellar, ruin, mine), furnish (bool).
- [x] Algorithm: rooms placed without overlap, connected by a minimum spanning tree plus extra loop edges, with L- or A*-routed corridors. Output: floor cells, closed walls around rooms/corridors, and doors at room entrances.
- [x] A fraction of doors become `secret-door` with `visibility: gm`. Traps are objects (asset tag `trap`, or a built-in trap symbol) with `visibility: gm`.
- [x] Rooms with furnish on are furnished via ticket 30, with room types mapped from the theme (e.g. crypt → `temple`/`storage`; add `crypt`, `prison-cell` room types if needed).
- [x] Vitest acceptance over 20 seeds: every room is reachable from the entrance (BFS through doors **including** secret doors); with `filterForPlayer` applied, there are no `secret-door` openings and no traps; no rooms overlap.
- [x] Player PNG export (ticket 18) of a generated dungeon contains no secret doors or traps. Covered by a test on the filtered scene list.

## Notes
- Spec: Phase 9 "Dungeon generator", Phase 9 done-when ("every room reachable, secret doors hidden in Player view and exports").
- Written from scratch. No GPL code.
- Decision (ticket author): in Player view a secret door renders as plain wall, i.e. the gap is closed when filtered.
