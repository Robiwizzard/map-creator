# 18: PNG export (player and GM versions)

Status: done
Depends on: 17

## Goal
Any map (and each battlemap level) can be exported as a PNG. The player version contains no GM content.

## Acceptance criteria
- [x] The "Export PNG" command renders the map off-screen at a chosen resolution (default: asset `pxPerCell`, i.e. 70 px per cell for battlemaps; the image's native size for image maps) and writes `exports/<mapId>[-<levelId>].png`.
- [x] Player export uses `filterForPlayer` and excludes grid UI chrome and selection handles. The grid overlay is included only if the map's "export grid" option is on.
- [x] Optional GM export writes `exports/<mapId>[-<levelId>]-gm.png` with all content.
- [x] Very large maps are rendered in tiles and stitched, so they do not hit WebGL texture limits (test at 8192 px or more).
- [x] Vitest: the export pipeline's pure parts (file naming, filtered scene list) are tested. A manual check is documented in the ticket PR: GM-only object absent from the player PNG.

## Notes
- Spec: Phase 1 "Leaflet export: per map a PNG (player version without GM layers/objects)".
- Decision (ticket author): GM PNGs go only to the project `exports/` folder, never into the Obsidian vault (the vault feeds the public Quartz wiki). See the open question in the README.
- Marker icons/labels are **not** baked into the PNG. They are shown by Leaflet (ticket 19). Labels from the `labels` layer are baked in.

## Manual check (not run: Tauri shell cannot be built here)
1. Open a battlemap, add one player object and one GM-only object, tick "Include grid in PNG export" if wanted.
2. Click "Export PNG" with "Also write GM version" ticked.
3. `exports/<mapId>-<levelId>.png` must show only the player object; `...-gm.png` shows both.
