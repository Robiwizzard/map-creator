# 61: Performance pass (large battlemaps, big worlds)

Status: todo
Depends on: 60

## Goal
Large battlemaps and big worlds stay responsive, measured by a repeatable benchmark.

## Acceptance criteria
- [ ] `npm run bench` (or a dev-only benchmark route) creates synthetic stress maps: a 200×200-cell battlemap with 5 000 objects, 1 000 wall segments and full floor painting, and a world with 50 000 cells, 200 rivers and 500 burgs. It reports frame time while panning/zooming, load time and save time.
- [ ] Targets (decided by the human): panning/zooming at 60 fps on the stress battlemap and world on the developer's machine; map load ≤ 2 s; autosave of a stress map ≤ 300 ms without blocking input (worker or chunked).
- [ ] Optimisations as needed: viewport culling, static layers cached as render textures, sprite batching, spatial index (e.g. rbush) for hit testing and selection, and moving world generation into a Web Worker.
- [ ] Before/after numbers are recorded in `docs/performance.md`.

## Notes
- Spec: Phase 11 "Performance pass (large battlemaps, big worlds)".
- The spec gives no numeric targets. The human set 60 fps; the other numbers are the ticket author's defaults (README answered question 7).
