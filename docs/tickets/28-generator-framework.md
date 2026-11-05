# 28: Generator framework (seed, params, preview, re-roll, accept → plain data)

Status: done
Depends on: 27

## Goal
A shared framework lets any generator run with a seed and parameters, show a non-destructive preview, re-roll and accept. Accepting writes plain map data through one undoable command.

## Acceptance criteria
- [x] `src/generators/framework.ts` defines `Generator<P, Out>` = `{ id, paramsSchema, defaults, run(ctx: { rng, params, map, library, area? }): Out, toCommand(out): Command }` and a seeded RNG (`src/generators/rng.ts`, e.g. mulberry32/sfc32 from a string seed).
- [x] The generator panel renders parameter controls from `paramsSchema`, shows the seed (editable, copyable), and has Re-roll (new seed), Preview and Accept / Cancel buttons.
- [x] The preview draws in a temporary overlay and never mutates the map. Cancel leaves the map byte-identical.
- [x] Accept applies one command (undoable as a single step), stores `seed` and `generator: { id, params, accepted: true }` on the map (or on the generated area's metadata for local generators), and the output is plain objects/walls/cells that are fully editable afterwards.
- [x] Generators only add data or fill **empty** areas: the framework passes an occupancy mask, and a helper rejects output overlapping existing items unless the generator explicitly targets empty cells only.
- [x] Nothing re-runs on map open. A Vitest test asserts that loading a map with an accepted generator does not call `run`.
- [x] Vitest: same seed + params → identical output; Cancel leaves the map unchanged; Accept + Undo restores the original.

## Notes
- Spec: §1 Generators ("Generate → re-roll → accept → plain data. Never regenerate accepted data; children never auto-change. Local generators act as tools"), §2.3 rules, Phase 3 generator framework.
- "Local generators act as tools": furnishing, scatter, building etc. run on a selected area of an existing map, like a tool in the toolbar.
- The `seed` field is kept for reference only.
