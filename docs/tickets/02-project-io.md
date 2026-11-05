# 02: Project folder create / open / save

Status: done
Depends on: 01

## Goal
The user can create a project folder, close the app, reopen the project and see the same (empty) root map.

## Acceptance criteria
- [x] The "New project" command asks for a folder and a name, then writes `project.json`, `maps/world.json`, and empty `assets/`, `exports/` and `snapshots/` folders that match the §2.2 layout.
- [x] The "Open project" command loads `project.json` and the root map, then shows the root map in the canvas (empty, with the map name in the title bar).
- [x] The "Save" command (Ctrl+S) writes the project and every dirty map file. Formatted JSON, stable key order.
- [x] The app remembers the last opened project and offers it on start.
- [x] TypeScript types for `Project`, `MapRef`, `MapDoc`, `Grid`, `Level`, `Layer`, `Marker`, `Visibility` live in `src/model/` and follow §2.3.
- [x] Project/map I/O goes through a `ProjectStore` interface with a Tauri implementation and an in-memory implementation. A Vitest round-trip test (create → save → load) passes against the in-memory store and yields deep-equal data.
- [x] Loading a file with an unknown or higher `version` gives a clear error message (from i18n) instead of crashing.

## Notes
- Spec: §2.2 Project folder, §2.3 Core data model, Phase 0 "Done when".
- `project.json`: `version: 1`, `name`, `rootMap`, `maps[] {id, kind, parent?, file, name}`, `grid` (project default), `vault {path, notesFolder}` (optional; used from ticket 19).
- Map kinds: `world | continent | settlement | battlemap`.
- Map file fields: `id, kind, name, seed?, generator?, parentChangedAt: null, grid, levels[{id, name, layers[]}], markers[]`. Every object-like item carries `visibility: "gm" | "player"`.
- Decision (ticket author): positions on all maps are stored in **grid-cell units** (floats), as in the spec example `pos: [12, 8]`. Rendering converts with a per-map `pxPerCell`.
- Map file names follow `maps/<kind>-<id>.json` (see the §2.2 examples). The root map's file is `maps/world.json`.
