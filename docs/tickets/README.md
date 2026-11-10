Source: D:\Projects\ai-help\map-creator-plan.md

# Map Creator: tickets

63 tickets, in order. Each ticket depends only on earlier ones, and the app runs after every ticket. Work them one at a time, top to bottom.

## Answered questions (decided by the human, 2026-11-05)

1. **quartz-leaflet target (tickets 19, 20, 59).** The player wiki uses the human's own plugin at `D:\Projects\quartz-leaflet` (a Quartz v5 plugin; test site at `D:\Projects\quartz-leaflet-testsite`). Read its README.md, EXAMPLES.md and docs/spec.md for the exact Obsidian Leaflet block syntax it accepts (image maps, markers, `[[links]]`, `secret: true` for GM-only content, `data.json` markers) and export only syntax it supports. Do not modify that project.
2. **GM images in the vault (tickets 18, 19).** Default kept: GM PNGs go only to `<project>/exports/`, never into the vault.
3. **Size-rule threshold (ticket 41).** Default kept: `hamlet` and `village` become battlemaps, `town` and above become settlement maps. Configurable per project, with a per-marker override.
4. **"Linked area" for the parent-changed badge (ticket 36).** Default kept: the lazy footprint, or the crop region for continents, or a 2-cell radius around the linking marker.
5. **Commercial-safe definition (ticket 25).** Default kept: CC0, CC BY and public domain are safe. Written-permission art is safe only with `commercialUse: true`. CC BY-NC and BYO `user-supplied` are never safe.
6. **Lazy interiors in View mode (ticket 35).** Default kept: auto-accept in View mode; preview with re-roll/accept in Edit mode.
7. **Performance targets (ticket 61).** **60 fps** pan/zoom on a 200×200 battlemap with 5 000 objects and on a 50 000-cell world; load ≤ 2 s.
8. **Donation link (ticket 62).** Default kept: a placeholder in `src/app/config.ts`.
9. **Ticket order.** Default kept: the linear order below (dungeons/caves before world/continent).
10. **Hex grids on battlemaps (tickets 29, 30).** Furnishing must **not** be square-only. The room is furnished independently of the grid (using the room's geometry: walls, doors, floor area), and then the square or hex grid overlay is applied according to the map's grid setting. Furnishing works the same on square, hex and gridless battlemaps.

## Human tasks (not implementable by the agent)

- Buy the 2-Minute Tabletop Furniture Map Assets Pack ($5) and supply the files before ticket 24. Decide the remaining $25 after ticket 27's gap report (§4.3).
- Supply the 2-Minute Tabletop pack (deferred from ticket 24), then run `npm run normalize-assets -- 2mt-core` on it (write its manifest first: CC-BY-NC-4.0, author "2-Minute Tabletop"; set each entry's `pxPerCell` to the source resolution).
- Email 2-Minute Tabletop to confirm that a free, tip-only app is fine under their NC terms (§4.1, §8). This is needed before release (ticket 62).
- Check the license of Azgaar's name lists and of Azgaar icons without a license note (§8). Tickets 23 and 54 exclude them until then.
- Verify the license and attribution text of each CC BY gap-filler source (§4.2, §8). Ticket 24 records what is supplied.
- Visual check of ticket 23 symbols in the running app (needs Rust/Tauri): ink tint on Kenney PNGs and Azgaar goods icons, the own-ink SVGs, and whether the `pd-map-decorations` scans (old-map raster images with parchment backgrounds) fit the ink style. Also decide whether unified stroke width is needed (deferred in docs/decisions.md).
- Optionally re-download the Kenney Cartography pack yourself from kenney.nl: the agent only got past an HTTP 403 by sending a browser user agent.
- Approve the ticket 45 land-fraction exception: five Azgaar heightmap templates (atoll, taklamakan, mediterranean, fractious, isthmus) get their own land ranges instead of 10–70 % (see docs/decisions.md, "Ticket 45").
- Approve the ticket 46 AC3 exception: rivers may end at the map edge, as in Azgaar's generator (up to ~17 % of rivers on taklamakan/mediterranean; see docs/decisions.md, "Map-edge river endings").
- Approve the ticket 51 AC3 exception: "major rivers" copied to a continent are chosen by stored river width (>= 0.08 cells), not by flux, because flux is not stored on world maps (see docs/decisions.md, ticket 51). The alternative is to store flux on generated rivers.
- Approve the ticket 53 AC2 exception: the marker's biome reaches the child generator for camps, clearings and village battlemaps only; cave, ruins (dungeon) and town (settlement-structure) generators have no biome input, so the biome is dropped (see docs/decisions.md, ticket 53). The alternative is to add a biome input to those generators.
- Approve the ticket 54 AC2 exception: the six shipped name lists (`content/names/*.json`) are hand-compiled by the implementing agent from general knowledge of historical and traditional names, not taken from named public-domain works, as the AC says. Decide whether that is acceptable or whether named public-domain sources must be used instead (see docs/decisions.md, ticket 54; docs/licenses/names.md).
- Decide on Windows code signing (optional, §8, ticket 62).

## Ticket author decisions (veto if wrong)

- Positions on all maps are stored in grid-cell units (ticket 02).
- Undo history is in memory only, capped at 200 entries. Autosave debounce is 2 s (ticket 04).
- Hex "size" is measured flat-to-flat (ticket 05).
- Base layers for non-battlemap scales are `background, symbols, labels, markers, gm-notes`, extended per scale later (ticket 07).
- Marker icons/labels are not baked into PNGs; Leaflet shows them (ticket 18).
- Test tooling: Vitest. Generator tests use fixture asset libraries, never purchased art.
- Azgaar MIT notice: `src/generators/world/LICENSE-AZGAAR.txt`, plus per-file headers, credits screen and About screen.

## Conventions for every ticket

- All UI strings go in `src/i18n/en.json` (lint-enforced from ticket 01).
- All map mutations go through undoable commands (ticket 04).
- Every placed item carries `visibility: gm | player`. All exports go through `filterForPlayer` (ticket 17).
- Generators never touch accepted data and never auto-change child maps (ticket 28).
- Town, village, building, dungeon and cave generators are written from scratch. No GPL code.

## Ordered ticket list

| # | Ticket | Spec phase |
|---|---|---|
| 01 | [App scaffold](01-scaffold.md) | 0 |
| 02 | [Project folder create/open/save](02-project-io.md) | 0 |
| 03 | [Map tree sidebar](03-map-tree.md) | 1 |
| 04 | [Undo/redo, autosave, snapshots](04-undo-autosave-snapshots.md) | 1 |
| 05 | [Viewport + grid overlay + snapping](05-viewport-grid.md) | 1 |
| 06 | [Image maps](06-image-maps.md) | 1 |
| 07 | [Layers](07-layers.md) | 1 |
| 08 | [Levels](08-levels.md) | 1 |
| 09 | [Floor painting](09-floor-painting.md) | 1 |
| 10 | [Walls, doors, windows](10-walls-doors-windows.md) | 1 |
| 11 | [Asset library v0](11-asset-library-v0.md) | 1 |
| 12 | [Bring-your-own import](12-byo-import.md) | 1 |
| 13 | [Objects](13-objects.md) | 1 |
| 14 | [Lights](14-lights.md) | 1 |
| 15 | [Markers + GM notes](15-markers-gm-notes.md) | 1 |
| 16 | [Licenses panel + credits](16-licenses-panel-credits.md) | 1 |
| 17 | [View mode](17-view-mode.md) | 1 |
| 18 | [PNG export](18-png-export.md) | 1 |
| 19 | [Leaflet/Obsidian note export](19-leaflet-note-export.md) | 1 |
| 20 | [Vertical slice E2E check](20-vertical-slice-e2e.md) | 1 |
| 21 | [Content structure + asset validation](21-manifest-validation.md) | 2 |
| 22 | [Ink & parchment theme](22-ink-parchment-theme.md) | 2 |
| 23 | [Ink symbol set](23-ink-symbol-set.md) | 2 |
| 24 | [Painterly battlemap set](24-painterly-battlemap-set.md) | 2 |
| 25 | [Asset browser + commercial-safe filter](25-asset-browser.md) | 2 |
| 26 | [Credits screen](26-credits-screen.md) | 2 |
| 27 | [Asset gap analysis](27-asset-gap-analysis.md) | 2 / §4.3–4.4 |
| 28 | [Generator framework](28-generator-framework.md) | 3 |
| 29 | [Room/area selection](29-room-areas.md) | 3 |
| 30 | [Furnish room](30-furnish-room.md) | 3 |
| 31 | [Outdoor scatter](31-outdoor-scatter.md) | 3 |
| 32 | [Building layout](32-building-layout.md) | 4 |
| 33 | [Building levels + stairs](33-building-levels-stairs.md) | 4 |
| 34 | [Village layout](34-village-layout.md) | 4 |
| 35 | [Lazy building interiors](35-lazy-building-interiors.md) | 4 |
| 36 | [Parent-changed badge](36-parent-changed-badge.md) | 4 |
| 37 | [Settlement model + render](37-settlement-model-render.md) | 5 |
| 38 | [Settlement editor tools](38-settlement-editor-tools.md) | 5 |
| 39 | [Settlement gen I: structure](39-settlement-gen-structure.md) | 5 |
| 40 | [Settlement gen II: streets, lots](40-settlement-gen-streets-lots.md) | 5 |
| 41 | [Size rule](41-size-rule.md) | 5 |
| 42 | [Lazy buildings from lots](42-settlement-lazy-buildings.md) | 5 |
| 43 | [Dungeon generator](43-dungeon-generator.md) | 9 |
| 44 | [Cave generator](44-cave-generator.md) | 9 |
| 45 | [World port I: grid + heightmap](45-world-port-grid-heightmap.md) | 6 |
| 46 | [World port II: climate, rivers, biomes](46-world-port-climate-rivers-biomes.md) | 6 |
| 47 | [World port III: cultures, states, burgs](47-world-port-cultures-states-burgs.md) | 6 |
| 48 | [World model + ink render](48-world-model-render.md) | 6 |
| 49 | [World edit I: terrain](49-world-edit-terrain.md) | 6 |
| 50 | [World edit II: rivers, borders, labels, settlements](50-world-edit-features.md) | 6 |
| 51 | [Continent crop + subdivide](51-continent-crop-subdivide.md) | 7 |
| 52 | [Continent noise refinement](52-continent-refine.md) | 7 |
| 53 | [Continent local features](53-continent-local-features.md) | 7 |
| 54 | [Name generator engine](54-names-engine.md) | 8 |
| 55 | [Custom culture name lists](55-culture-name-lists.md) | 8 |
| 56 | [Names in all generators](56-names-in-generators.md) | 8 |
| 57 | [Vault + note picker](57-vault-note-picker.md) | 10 |
| 58 | [Stub notes](58-stub-notes.md) | 10 |
| 59 | [Whole-project export](59-project-export.md) | 10 |
| 60 | [Search](60-search.md) | 11 |
| 61 | [Performance pass](61-performance.md) | 11 |
| 62 | [Installer, icon, about, donation](62-installer-about-donate.md) | 11 |
| 63 | [User docs + release walkthrough](63-user-docs.md) | 11 |

## Coverage table

| Spec requirement | Ticket(s) |
|---|---|
| §1 Distribution: free, tip-only, no perks, closed source | 62 |
| §1 Platform: Tauri, React + TS, PixiJS, Windows first | 01, 62 |
| §1 Scales World → Continent → Settlement → Battlemap | 02, 03, 48, 51, 37, 32 |
| §1 Small villages are battlemaps; size rule + per-marker override | 34, 41 |
| §1 Linking: any map links to child maps | 03, 15 |
| §1 Building floors are levels | 08, 33 |
| §1 Building battlemaps created on first click | 35, 42 |
| §1 Generate → re-roll → accept → plain data; never regenerate; children never auto-change; local generators as tools | 28, 36 |
| §1 World/continent from Azgaar (MIT, keep notice) | 45, 46, 47, 51 |
| §1 Town + battlemap generators from scratch (no GPL) | 32, 34, 39, 40, 43, 44 |
| §1 Style: ink & parchment for world/continent/settlement | 22, 23, 37, 48 |
| §1 Style: painterly battlemaps (2MT core) | 24 |
| §1 Assets: ≤ $30, allowed licenses only, BYO import | 12, 21, 24, 27 (+ human tasks) |
| §1 Grid: free + optional snap; square / hex flat / hex pointy; size + unit; every scale | 05, 13, 48 |
| §1 Layers: fixed base per scale + custom + marker/GM-note; GM/player per layer, marker, object | 07, 13, 15, 17 |
| §1 Viewer: View mode, GM/Player, breadcrumbs, back-to-parent | 17 |
| §1 Viewer: search | 60 |
| §1 Viewer: no fog of war / live sharing | out of scope (§5); nothing built |
| §1 Obsidian: note per map, image, leaflet block, inline markers | 19 |
| §1 Obsidian: vault-aware links + stub notes; no plugin | 57, 58 |
| §1 Storage: project.json, one JSON per map, assets/, exports/ (+ snapshots/) | 02, 04 |
| §1 UI language English, strings in translation files | 01 (enforced in all) |
| §2.1 Repository layout | 01 |
| §2.2 Project folder layout | 02 |
| §2.3 Core data model (project.json, map file, markers, grid, levels, seed, generator, parentChangedAt) | 02, 15, 28, 36 |
| §2.3 Rule: generators only write new data / fill empty areas | 28 |
| §2.3 Rule: every object has visibility + assetId with license | 13, 11 |
| §2.4 Asset manifest entry | 11, 21 |
| Phase 0: Tauri+Vite+React+TS, PixiJS canvas | 01 |
| Phase 0: i18n, lint/format, Git | 01 |
| Phase 0: project create/open/save | 02 |
| Phase 0: docs/RUNNING.md | 01, 62 |
| Phase 0 done-when (one command; reopen same map) | 01, 02 |
| Phase 1: map tree create/rename/delete, parent/child, sidebar | 03 |
| Phase 1: floor painting | 09 |
| Phase 1: walls (polyline) with doors/windows | 10 |
| Phase 1: objects from asset library | 13 |
| Phase 1: levels | 08 |
| Phase 1: base layers (floor, walls, objects, lights) + custom layers | 07, 14 |
| Phase 1: grid square/hex flat/hex pointy, size+unit, snapping | 05 |
| Phase 1: image maps for other scales | 06 |
| Phase 1: markers (label, child map link, note link, visibility) | 15 |
| Phase 1: asset library v0 (folder + manifest) | 11 |
| Phase 1: BYO import with auto-manifest | 12 |
| Phase 1: licenses-used panel + credits text | 16 |
| Phase 1: View mode (click marker, breadcrumbs, back, GM/Player) | 17 |
| Phase 1: undo/redo per map, autosave, snapshot | 04 |
| Phase 1: Leaflet export (player PNG, note, inline markers, credits) | 18, 19 |
| Phase 1 done-when (World → Settlement → two-level Tavern, Obsidian + quartz-leaflet, GM absent) | 20 |
| Phase 2: curate shipped core set with biome/culture tags + variants | 21, 23, 24 |
| Phase 2: ink symbol set (Kenney, Azgaar icons, own symbols, British Library); unified ink colour/stroke | 22, 23 |
| Phase 2: painterly set (2MT + CC BY), normalise px-per-cell | 24 |
| Phase 2: asset browser search, tag/biome/culture filters, commercial-safe filter | 25 |
| Phase 2: in-app credits screen | 26 |
| Phase 2 done-when (manifest for every file; credits list all; NC hidden; mixed-asset credits) | 21, 25, 26 |
| Phase 3: furnish room (select room/draw area, room types, tags/footprints, re-roll) | 29, 30 |
| Phase 3: outdoor scatter (biome, density, clearings) | 31 |
| Phase 3: generator framework (seed, params, preview, re-roll, accept) | 28 |
| Phase 3 done-when (6×8 tavern, plausible, < 1 s, plain objects, stable on reopen) | 30 |
| Phase 4: building layout (footprint + type → rooms, walls, doors, levels, furnishing) | 32, 33 |
| Phase 4: village layout (paths, plots, houses+roofs, fences, wells, fields, biome/culture) | 34 |
| Phase 4: parent-changed badge | 36 |
| Phase 4 done-when (inn with 3 levels + stairs; village houses generate on first click) | 33, 35 |
| Phase 5: settlement editor (walls, gates, streets, blocks, lots, landmarks, water, labels; ink) | 37, 38 |
| Phase 5: settlement generator (size/type, walls, river/coast, plaza, temple, citadel, wards) | 39 |
| Phase 5: street network + lot subdivision with building types | 40 |
| Phase 5: size rule | 41 |
| Phase 5: lazy buildings from lots | 42 |
| Phase 5 done-when (gates connect to centre; every lot typed; any building → interior) | 40, 42 |
| Phase 6: port Voronoi grid, heightmap templates | 45 |
| Phase 6: port lakes, temperature, precipitation, rivers, biomes | 46 |
| Phase 6: port cultures, states, burgs, routes, provinces, labels (no economy/military) | 47 |
| Phase 6: map to app model; ink render | 48 |
| Phase 6: edit heightmap brush, coastline | 49 |
| Phase 6: edit rivers, borders, labels, settlements/POIs | 50 |
| Phase 6: world-level hex overlay | 05, 48 |
| Phase 6 done-when (few seconds; ink look; raise mountains; redraw river; settlement markers linkable) | 47, 48, 49, 50 |
| Phase 7: select region → continent map | 51 |
| Phase 7: subdivide; noise-refine coastlines/rivers/biome borders; keep world facts fixed | 51, 52 |
| Phase 7: local features (villages, minor roads, forests, ruins, caves, camps) → settlement/battlemap (size rule) | 53 |
| Phase 7 done-when | 51, 52, 53 |
| Phase 8: culture-based name generators | 54 |
| Phase 8: custom name lists per culture, editable, saved in project | 55 |
| Phase 8: check Azgaar name list license / public-domain lists | 54 (+ human task) |
| Phase 8 done-when (every generator names; culture switch; import own list) | 55, 56 |
| Phase 9: dungeon generator (rooms, corridors, doors, GM secret doors, GM traps, furnishing) | 43 |
| Phase 9: cave generator (organic, water, chokepoints) | 44 |
| Phase 9 done-when (all rooms reachable; secrets hidden in Player + exports; caves GM/player) | 43, 44 |
| Phase 10: vault folder per project | 19, 57 |
| Phase 10: marker → note picker with autocomplete | 57 |
| Phase 10: stub notes (title, parent link, map embed) | 58 |
| Phase 10: whole-project export, stable names, no duplicates | 59 |
| Phase 10 done-when (no duplicates; every marker links to existing note; Quartz drill-down, GM hidden) | 59 |
| Phase 11: search across maps, markers, labels; jump to result | 60 |
| Phase 11: performance pass | 61 |
| Phase 11: Windows installer, icon, about/credits, donation link | 62 |
| Phase 11: user docs (getting started, generators, importing assets, licensing of exports) | 63 |
| Phase 11 done-when | 63 |
| §4.1 Ship only CC0 / CC BY / CC BY-NC / written permission | 21 |
| §4.1 Never ship FA, ProFantasy/CC3+, Inkarnate, no-redistribution packs (BYO only) | 12, 21 |
| §4.1 CC BY-NC exports non-commercial; app says so; credits auto-added | 16, 19, 26, 63 |
| §4.1 Donations perk-free; email 2MT before release | 62 (+ human task) |
| §4.2 Sources per scale (Kenney, Azgaar icons, British Library, textures, game-icons, 2MT, CC BY gap fillers) | 22, 23, 24 |
| §4.2 Schematic fallback tiles (later theme) | backlog (§6); not ticketed |
| §4.3 Budget + gap analysis | 27 (+ human task) |
| §4.4 Coverage checklist (biomes, settlements, buildings & sites) | 23, 24, 27 |
| §5 Out of scope (fog of war, plugin, painterly world, cultural architecture, macOS/Linux) | not built; noted in 14, 22, 34, 57 |
| §6 After-v1 backlog | not ticketed (post-v1) |
| §7 Risk mitigations: image placeholders, manifest license enforcement, ink crispness prototype | 06, 21, 22 |
| §8 Open checks (Azgaar lists/icons, 2MT, CC BY sources, code signing) | human tasks above; 23, 24, 54, 62 |
