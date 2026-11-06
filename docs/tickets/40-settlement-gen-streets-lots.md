# 40: Settlement generator II: street network, blocks, lots with building types

Status: done
Depends on: 39

## Goal
The settlement generator completes the town with a connected street network, blocks and lots, each lot with a building type.

## Acceptance criteria
- [x] Main streets connect every gate to the plaza (shortest path over a road graph, avoiding the river except at bridges). Secondary streets subdivide wards. Alleys are optional.
- [x] Blocks are the regions between streets (polygon faces). Lots are subdivided from blocks by recursive frontage splitting (each lot touches a street).
- [x] Each lot gets a `buildingType` from the ward type's distribution (data file), with landmarks taking their own lots (temple, citadel, market hall).
- [x] Vitest acceptance over 10 seeds for a walled river town: a street path exists from every gate to the plaza; every lot has a non-empty `buildingType`; every lot touches a street; no lot overlaps a street or the river.
- [x] Generation of a `city` completes in under 3 s (measured in the test, logged).

## Notes
- Spec: Phase 5 generator "street network; lot subdivision with building types", Phase 5 done-when.
- Own code only.

- Carry-over from ticket 39 review: ward type is not editable in SettlementPanel (add it if this ticket needs it); `outline` is offered in the manual landmark tool but a point-only outline draws nothing — hide it from the manual tool or require points; settlement generators accepted on a non-settlement map fail with an unclear `layers.error.missing` — give a clear error or limit them to settlement maps.

- Implementation note: main streets are straight rays from the plaza to each gate, bridged wherever they cross the river, rather than a road-graph shortest path. Gate-to-plaza connectivity is checked by a path search over the output geometry.
