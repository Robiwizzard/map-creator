# 17: View mode (drill-down, breadcrumbs, back-to-parent, GM/Player toggle)

Status: todo
Depends on: 16

## Goal
A read-only View mode lets the user navigate the map tree by clicking markers, as GM or as player.

## Acceptance criteria
- [ ] An Edit/View mode switch is shown (hotkey `Tab` or a toolbar button). View mode hides editing tools and disables all mutations.
- [ ] In View mode clicking a marker with a `target` opens the target map (and level if `#levelId`). Markers with only a note show the note link in a tooltip.
- [ ] Breadcrumbs show the path from the root map to the current map (based on the `parent` chain). Each crumb is clickable. A "Back to parent" button and Backspace go to the parent.
- [ ] GM/Player toggle: in Player view, every layer, object, wall opening, light, marker and GM note with `visibility: gm` is hidden. Markers whose target map would be reached only through GM markers are still reachable via breadcrumbs (that is acceptable).
- [ ] Vitest: `filterForPlayer(map)` removes every `gm` item at layer and item level, and leaves `player` items untouched. `breadcrumbs(project, mapId)` returns the correct chain.

## Notes
- Spec: §1 Viewer ("In-app View mode, GM/Player toggle, breadcrumbs, search, back-to-parent. No fog of war, no live sharing"), Phase 1 "View mode".
- `filterForPlayer` is reused by PNG export (ticket 18) and Leaflet export (ticket 19). Put it in `src/model/visibility.ts`.
- Search is ticket 60.
