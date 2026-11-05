# 47: World generator port III: cultures, states, burgs, routes, provinces, labels

Status: todo
Depends on: 46

## Goal
The world pipeline adds the human geography: cultures, settlements (burgs), states, provinces, routes and label placement.

## Acceptance criteria
- [ ] The FMG steps are ported: cultures (centres + expansion), burgs (capitals + towns, with population and port flag), states (expansion from capitals), routes (roads/trails/sea routes between burgs), provinces, and label positions for states/provinces/water bodies.
- [ ] Each burg gets a `size` in this app's vocabulary (`hamlet, village, town, city, capital`) derived from population. Capitals are always `capital`.
- [ ] Names: until ticket 54 exists, names come from a simple placeholder generator (e.g. "Burg 12"). Do **not** copy Azgaar's name lists before their license is checked (§8 open check).
- [ ] The full pipeline `generateWorld(seed, options)` runs end to end. Vitest: every burg is on land; every state has exactly one capital; routes connect burgs; the whole pipeline at the default cell count (≈10k) completes in under 3 s.

## Notes
- Spec: Phase 6 port list "cultures, states, settlements (burgs), routes, provinces, labels". Leave out economy/military.
- Done-when target: "a new world generates in a few seconds".
