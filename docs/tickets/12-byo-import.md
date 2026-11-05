# 12: Bring-your-own asset import (folder of PNGs → auto-manifest)

Status: todo
Depends on: 11

## Goal
The user can import a folder of PNGs as a pack. The app generates a manifest whose tags, footprint, px-per-cell and license can be edited.

## Acceptance criteria
- [ ] The "Import asset folder" command copies the PNGs into `<project>/assets/<pack-name>/` and writes a `manifest.json` with one entry per file.
- [ ] Auto-filled fields: `id` (`user/<pack>/<file-stem>`), `file`, `category` (guessed from folder name, default `object`), `tags` (from file name tokens), `footprint` (from image size ÷ `pxPerCell`, rounded up, min 1×1), `pxPerCell` (pack-level input, default 70), `biomes: ["any"]`, `cultures: ["generic"]`.
- [ ] The import dialog requires a pack-level `license` and `author` (free text plus a dropdown of common SPDX ids, and `user-supplied` for personal-use art). The manifest editor lets the user change any field per entry and saves back to `manifest.json`.
- [ ] Imported assets appear in the library immediately.
- [ ] Vitest: auto-manifest generation for a list of file names and image sizes (footprint rounding, tag tokenisation).

## Notes
- Spec: Phase 1 "basic bring-your-own import", §1 Assets ("bring-your-own import"), §4.1 (Forgotten Adventures, CC3+, Inkarnate etc. are bring-your-own only).
- BYO assets are never copied into `content/` and are never treated as shipped.
- Decision (ticket author): `license: "user-supplied"` counts as **not** commercial-safe (ticket 25).
