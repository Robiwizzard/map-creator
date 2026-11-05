# 35: Lazy building interiors (generate battlemap on first click)

Status: todo
Depends on: 34

## Goal
Clicking a house whose interior does not exist yet creates a child battlemap and generates the building inside it from the house's footprint and type.

## Acceptance criteria
- [ ] Clicking a marker with `lazy` and `target: null`:
  - creates a new battlemap child map (name = marker label + parent name, e.g. "Harrowmere – Tavern")
  - runs the building generator (tickets 32/33) with the stored footprint and type (levels per type defaults)
  - sets the marker's `target` to the new map and clears `lazy`
- [ ] In **Edit mode** the new map opens with the generator panel in preview, so the user can re-roll and accept (Cancel deletes the new map and restores the marker).
- [ ] In **View mode** the result is auto-accepted, so drill-down works without editing.
- [ ] A second click goes to the existing map. The building never regenerates.
- [ ] Vitest: clicking a lazy marker (View mode path) creates exactly one map, links it and clears `lazy`; clicking again creates nothing new.

## Notes
- Spec: §1 Linking ("building battlemaps are created on first click"), Phase 4 done-when ("clickable houses whose interiors generate on first click").
- Decision (ticket author): auto-accept in View mode and preview in Edit mode. Flagged in the README for confirmation.
- The mechanism is reused for settlement lots (ticket 42) and continent features (ticket 53). Implement it generically: `lazy: { generator, params }`.
