# 34: Village layout generator (small-settlement battlemap)

Status: done
Depends on: 33

## Goal
On an empty battlemap the generator lays out a small village: paths, plots, houses with footprints and roofs, fences, wells and fields, styled by biome and culture tags.

## Acceptance criteria
- [x] Parameters: size (houses 4–20), biome, culture (default `generic`), with river (bool), crossroads (bool), map size in cells.
- [x] Output: path network (floor cells with a path texture, all houses connected to it), plots along paths, houses (footprint polygon + roof object/texture from assets tagged `roof`, chosen by culture), fences around some plots, at least one well, fields at the outskirts, and the rest filled with outdoor scatter (ticket 31).
- [x] Each house carries `building: { type, footprint }` metadata and a **marker** (player-visible, label = building type, `target: null`, plus `lazy: { generator: "building", type, footprint }`) used by ticket 35.
- [x] House types are chosen from a distribution (mostly `house`, plus `tavern-inn`, `smithy`, `shop`, `temple` by size).
- [x] Vitest over 10 seeds: no house footprints overlap each other or paths; every house plot touches the path network; the requested house count ±10 %; every house has a lazy marker.

## Notes
- Spec: Phase 4 "Village layout", §1 Scales ("Small villages are battlemaps").
- Biome/culture tags drive asset choice. Cultural architecture variants are out of scope (§5), so `culture` only filters from tags that exist.
- Written from scratch. No GPL code.
