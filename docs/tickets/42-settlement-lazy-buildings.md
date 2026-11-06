# 42: Lazy buildings from settlement lots

Status: done
Depends on: 41

## Goal
Clicking any lot with an enterable building type creates its interior battlemap through the building generator, using the lot footprint and building type.

## Acceptance criteria
- [x] On accept, the settlement generator adds a lazy marker (ticket 35 mechanism) for every lot with an enterable building type. `params` = the lot polygon converted to battlemap cells (settlement units → feet using the grid unit and a fixed scale) plus `buildingType`.
- [x] Hand-drawn lots (ticket 38) get the same lazy marker when the user sets an enterable building type.
- [x] Clicking such a lot/marker creates the interior battlemap whose outer walls match the lot shape (scaled), and whose rooms match the building type.
- [x] Vitest acceptance: for a generated walled river town, pick 5 random enterable lots; each lazy click produces a battlemap whose generator params carry the lot's building type and whose footprint area matches the lot area within 10 %.

## Notes
- Spec: Phase 5 "Lazy buildings: clicking a lot creates its battlemap via Phase 4 (footprint + building type)", Phase 5 done-when.
- Decision (ticket author): settlement maps use metres or feet as the unit. The conversion to the 5-ft battlemap grid uses the settlement grid unit. If the unit is not a length (e.g. `cells`), assume 1 cell = 5 ft and warn.
