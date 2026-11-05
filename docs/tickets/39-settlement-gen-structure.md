# 39: Settlement generator I: outline, walls, gates, water, wards, landmarks

Status: todo
Depends on: 38

## Goal
The settlement generator produces the structural skeleton of a town: outline, optional walls with gates, river/coast, central plaza, temple, citadel and districts/wards.

## Acceptance criteria
- [ ] Parameters: size (`hamlet, village, town, city, capital`), type modifiers (`port`, `fortress`), walls (bool), river (bool), coast (none / N / E / S / W), plaza (bool), temple (bool), citadel (bool), seed.
- [ ] Output (preview, then accept via the framework):
  - settlement outline
  - wall polygon with N gates (count by size), with major roads leaving through each gate
  - river polyline crossing the settlement (with bridges where roads cross)
  - coast polygon (port: with docks landmark)
  - plaza near the centre
  - temple and citadel landmarks (citadel at the edge, on the wall for fortress)
  - ward polygons (Voronoi of seeds inside the outline) with ward types (market, craft, residential, rich, slum, docks, temple, military)
- [ ] Vitest over 10 seeds for a walled river town: the wall is a closed polygon enclosing the plaza; every gate lies on the wall; the river intersects the outline; the wards partition the inside (no overlaps, union ≈ inner area).

## Notes
- Spec: Phase 5 "Settlement generator (own code): size, type (hamlet → capital, port, fortress), walls, river/coast, plaza, temple, citadel; districts/wards".
- **Own code only.** Do not port Watabou's Medieval Fantasy City Generator or any GPL code (§1 Generator sources).
- Streets, blocks and lots are ticket 40.
