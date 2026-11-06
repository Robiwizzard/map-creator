# 44: Cave generator (organic shapes, water, chokepoints)

Status: done
Depends on: 43

## Goal
The generator creates organic caves with water and chokepoints, with GM/player-correct exports.

## Acceptance criteria
- [x] Parameters: size, openness (fill %), smoothing iterations, water (none / pools / underground river), chokepoint count, entrance edge(s), furnish/scatter (bool), seed.
- [x] Algorithm: a cellular automaton (or noise threshold) produces the floor. Only the largest connected region is kept, and unreachable pockets are connected or removed. Walls are traced as smoothed closed polylines around the floor. Water is placed as floor cells with a water texture plus a `water` custom layer. Chokepoints are corridors of width ≤ 2 between regions.
- [x] Optional scatter of cave props (rocks, stalagmites, mushrooms, assets tagged `cave`) via ticket 31. Optional GM-only features (hidden passages, `visibility: gm`).
- [x] Vitest over 20 seeds: all floor cells form one connected region from the entrance; at least the requested number of chokepoints (width ≤ 2) exist; the player-filtered map has no GM items while the GM version does.
- [x] Re-roll and accept go through the framework.

## Notes
- Spec: Phase 9 "Cave generator: organic cave shapes, water, chokepoints", done-when ("caves export with correct GM/player versions").
- Used by continent local features (ticket 53) for `cave` sites.
