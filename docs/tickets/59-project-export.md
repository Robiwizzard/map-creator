# 59: Whole-project export with stable file names

Status: todo
Depends on: 58

## Goal
One action exports every map in the project (images + notes + stubs) into the vault. Re-exporting updates files in place without duplicates, and every marker ends up linking to an existing note.

## Acceptance criteria
- [ ] "Export project to Obsidian" walks the map tree and runs ticket 19's export for each map, then ticket 58's stubs for every player-visible marker whose note does not exist.
- [ ] Stable names: images are `<mapId>[-<levelId>].png`. Notes are named from the map name, and an `exports/manifest.json` in the project records `mapId → note path`. If a map was renamed, the old note is renamed (moved) rather than duplicated, and links in our own generated notes are updated.
- [ ] Files that the app generated but that no longer correspond to a map (deleted maps) are listed in a report and only deleted after confirmation. User-written notes are never deleted.
- [ ] Vitest acceptance (fixture vault in a temp folder): exporting the sample project twice yields the identical file set (same paths, no `… 1.md` duplicates); after renaming a map and re-exporting, there is exactly one note for it; every `[[link]]` in generated notes resolves to an existing file.
- [ ] `docs/checks/phase10-quartz.md`: manual check (Quartz v5 + the plugin at `D:\Projects\quartz-leaflet`) that the Quartz player wiki shows the same drill-down with GM content hidden.

## Notes
- Spec: Phase 10 "Export the whole project tree in one action … stable file names so re-exports update instead of duplicating", done-when.
- Note frontmatter `map-creator-id` (ticket 58) is the key used to find previously exported notes even after a manual move in the vault.
